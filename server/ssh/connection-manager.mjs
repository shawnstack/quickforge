import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { REMOTE_PROTOCOL_VERSION } from '../remote-daemon/protocol.mjs'
import { sshHostStore } from './host-store.mjs'
import { appendKnownHostKey, defaultKnownHostsPath } from './known-hosts.mjs'
import { createRemoteRpcClient } from './rpc-client.mjs'
import { deployAndStartRemoteDaemon, openDaemonStream } from './runtime-bootstrap.mjs'
import { dialSshClient } from './dialer.mjs'

const HEARTBEAT_INTERVAL_MS = 20_000
const HOST_KEY_CHALLENGE_TIMEOUT_MS = 120_000
const MAX_PROGRESS_LOG_LINES = 80
const MAX_RECONNECT_ATTEMPTS = 5
const BASE_RECONNECT_DELAY_MS = 1500

const GUARDED_EMITTERS = new WeakSet()

function createHostState(hostId) {
  return {
    hostId,
    status: 'disconnected',
    phase: '',
    error: null,
    errorCode: null,
    daemonInfo: null,
    systemInfo: null,
    connectedAt: null,
    lastPingAt: null,
    reconnectAttempt: 0,
    logs: [],
    conn: null,
    jumpConn: null,
    jumpConns: [],
    rpc: null,
    heartbeatTimer: null,
    reconnectTimer: null,
    pendingConnect: null,
    intentionalDisconnect: false,
    connectEpoch: 0,
  }
}

function createCodedError(message, code, statusCode) {
  return Object.assign(new Error(message), { code, statusCode })
}

function projectChallenge(c) {
  return {
    challengeId: c.challengeId,
    hostId: c.hostId,
    hostName: c.hostName,
    host: c.host,
    port: c.port,
    keyType: c.keyType,
    fingerprint: c.fingerprint,
    createdAt: c.createdAt,
  }
}

function attachPersistentErrorGuard(emitter) {
  if (!emitter || typeof emitter.on !== 'function' || GUARDED_EMITTERS.has(emitter)) return
  GUARDED_EMITTERS.add(emitter)
  emitter.on('error', () => {})
}

function safeClose(target, method) {
  if (!target || typeof target[method] !== 'function') return
  attachPersistentErrorGuard(target)
  try { target[method]() } catch { return }
}

function closeLocalResources({ rpc, stream, conn, jumpConns }) {
  safeClose(rpc, 'close')
  safeClose(stream, 'close')
  safeClose(stream, 'destroy')
  safeClose(conn, 'end')
  for (const jump of jumpConns || []) safeClose(jump, 'end')
}

/** Create the SSH connection manager handling pooling, single-flight bootstrap, TOFU, and reconnects. */
export function createSshConnectionManager(options = {}) {
  const hostStore = options.hostStore || sshHostStore
  const knownHostsPath = options.knownHostsPath || defaultKnownHostsPath()
  const emitter = new EventEmitter()
  const states = new Map()
  const pendingChallenges = new Map()
  const notificationListeners = new Map()

  const getOrCreateState = (hostId) => {
    let state = states.get(hostId)
    if (!state) {
      state = createHostState(hostId)
      states.set(hostId, state)
    }
    return state
  }

  const snapshotState = (state) => ({
    hostId: state.hostId,
    status: state.status,
    phase: state.phase,
    error: state.error,
    errorCode: state.errorCode,
    connectedAt: state.connectedAt,
    lastPingAt: state.lastPingAt,
    reconnectAttempt: state.reconnectAttempt,
    daemon: state.daemonInfo
      ? {
          hash: state.daemonInfo.hash,
          pid: state.daemonInfo.pid,
          transport: state.daemonInfo.transport,
          reused: state.daemonInfo.reused,
        }
      : null,
    systemInfo: state.systemInfo,
    logs: state.logs.slice(-30),
  })

  const pushLog = (state, message) => {
    state.logs.push({ ts: Date.now(), message: String(message) })
    while (state.logs.length > MAX_PROGRESS_LOG_LINES) state.logs.shift()
    state.phase = String(message)
    emitter.emit('status', snapshotState(state))
  }

  const updateState = (state, patch) => {
    Object.assign(state, patch)
    emitter.emit('status', snapshotState(state))
  }

  const clearTimers = (state) => {
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer)
      state.heartbeatTimer = null
    }
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer)
      state.reconnectTimer = null
    }
  }

  const cleanupTransport = (state) => {
    clearTimers(state)
    const jumps = new Set(state.jumpConns || [])
    if (state.jumpConn) jumps.add(state.jumpConn)
    closeLocalResources({ rpc: state.rpc, conn: state.conn, jumpConns: jumps })
    state.rpc = null
    state.conn = null
    state.jumpConns = []
    state.jumpConn = null
  }

  const rejectPendingChallengesForHost = (hostId, reason = 'SSH connection disconnected') => {
    for (const challenge of [...pendingChallenges.values()]) {
      if (challenge.hostId === hostId) challenge.abort(reason)
    }
  }

  const requestHostKeyConfirmation = (state, hostProfile, verification, keyBuffer, epoch) => {
    if (epoch !== undefined && (state.connectEpoch !== epoch || state.intentionalDisconnect)) {
      return Promise.reject(createCodedError('SSH connection aborted before host key verification', 'SSH_DISCONNECTED', 499))
    }
    const challengeId = `hk_${randomUUID().slice(0, 12)}`
    return new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        pendingChallenges.delete(challengeId)
        emitter.emit('challenge_resolved', { challengeId, accepted: false, timedOut: true })
        reject(createCodedError('Host key verification timed out', 'SSH_HOST_KEY_TIMEOUT', 408))
      }, HOST_KEY_CHALLENGE_TIMEOUT_MS)
      timer.unref?.()

      const challenge = {
        challengeId,
        hostId: hostProfile.id,
        hostName: hostProfile.name,
        host: hostProfile.host,
        port: hostProfile.port,
        keyType: verification.keyType,
        fingerprint: verification.fingerprint,
        createdAt: Date.now(),
        abort: (reason = 'SSH connection disconnected') => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          pendingChallenges.delete(challengeId)
          emitter.emit('challenge_resolved', { challengeId, accepted: false, cancelled: true })
          reject(createCodedError(reason, 'SSH_DISCONNECTED', 499))
        },
        resolve: async (accept) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          pendingChallenges.delete(challengeId)
          emitter.emit('challenge_resolved', { challengeId, accepted: Boolean(accept) })
          if (!accept) {
            reject(createCodedError('SSH host key rejected by user', 'SSH_HOST_KEY_REJECTED', 403))
            return
          }
          try {
            await appendKnownHostKey(hostProfile.host, hostProfile.port, keyBuffer, knownHostsPath)
            if (epoch !== undefined && (state.connectEpoch !== epoch || state.intentionalDisconnect)) {
              reject(createCodedError('SSH connection aborted during host key confirmation', 'SSH_DISCONNECTED', 499))
              return
            }
            resolve(true)
          } catch (writeErr) {
            reject(writeErr)
          }
        },
      }

      pendingChallenges.set(challengeId, challenge)
      updateState(state, { status: 'verifying_host_key', phase: `Waiting for host key confirmation (${verification.fingerprint})` })
      emitter.emit('host_key_challenge', projectChallenge(challenge))
    })
  }

  const scheduleReconnect = (hostId) => {
    const state = states.get(hostId)
    if (!state || state.intentionalDisconnect || options.disableAutoReconnect) return
    if (state.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      updateState(state, { status: 'error', phase: 'Max reconnect attempts reached' })
      return
    }
    state.reconnectAttempt += 1
    const delay = Math.min(30_000, BASE_RECONNECT_DELAY_MS * (2 ** (state.reconnectAttempt - 1)))
    updateState(state, {
      status: 'reconnecting',
      phase: `Reconnecting in ${Math.round(delay / 1000)}s (attempt ${state.reconnectAttempt}/${MAX_RECONNECT_ATTEMPTS})...`,
    })
    state.reconnectTimer = setTimeout(() => {
      state.reconnectTimer = null
      void ensureConnected(hostId, { isReconnect: true }).catch(() => {})
    }, delay)
    state.reconnectTimer.unref?.()
  }

  const performConnect = async (hostId, connectOptions = {}) => {
    const state = getOrCreateState(hostId)
    const epoch = state.connectEpoch + 1
    state.connectEpoch = epoch
    state.intentionalDisconnect = false

    const isAborted = () => state.connectEpoch !== epoch || state.intentionalDisconnect
    const assertActive = () => {
      if (isAborted()) throw createCodedError('SSH connection aborted', 'SSH_DISCONNECTED', 499)
    }

    const hostProfile = await hostStore.getHost(hostId)
    assertActive()
    if (!hostProfile) throw createCodedError(`SSH host not found: ${hostId}`, 'SSH_HOST_NOT_FOUND', 404)

    cleanupTransport(state)
    updateState(state, {
      status: 'connecting',
      error: null,
      errorCode: null,
      phase: `Connecting to ${hostProfile.username}@${hostProfile.host}:${hostProfile.port}...`,
    })
    pushLog(state, `Dialing SSH ${hostProfile.username}@${hostProfile.host}:${hostProfile.port}`)

    const attemptDialDeps = {
      hostStore,
      knownHostsPath,
      readyTimeoutMs: options.readyTimeoutMs,
      autoAcceptUnknownHostKey: options.autoAcceptUnknownHostKey,
      pushLog: (targetState, message) => {
        if (!isAborted()) pushLog(targetState, message)
      },
      requestHostKeyConfirmation: (targetState, profile, verification, keyBuffer) =>
        requestHostKeyConfirmation(targetState, profile, verification, keyBuffer, epoch),
    }

    let localConn = null
    let localJumpConns = []
    let localStream = null
    let localRpc = null
    let detachBootstrapErrorListeners = null

    try {
      const dialResult = await dialSshClient(hostProfile, state, attemptDialDeps, connectOptions)
      localConn = dialResult.conn
      localJumpConns = Array.isArray(dialResult.jumpConns)
        ? [...dialResult.jumpConns]
        : (dialResult.jumpConn ? [dialResult.jumpConn] : [])

      attachPersistentErrorGuard(localConn)
      for (const jump of localJumpConns) {
        attachPersistentErrorGuard(jump)
      }
      assertActive()

      state.conn = localConn
      state.jumpConn = localJumpConns[0] || null
      state.jumpConns = localJumpConns

      const onBootstrapTransportError = (err) => {
        if (isAborted() || state.conn !== localConn) return
        if (!state.error) {
          state.error = err?.message || 'SSH transport error'
          state.errorCode = err?.code || 'SSH_DISCONNECTED'
        }
        pushLog(state, `SSH transport error during bootstrap: ${err?.message || err}`)
      }
      localConn.on?.('error', onBootstrapTransportError)
      for (const jump of localJumpConns) {
        jump.on?.('error', onBootstrapTransportError)
      }

      detachBootstrapErrorListeners = () => {
        localConn.removeListener?.('error', onBootstrapTransportError)
        for (const jump of localJumpConns) {
          jump.removeListener?.('error', onBootstrapTransportError)
        }
      }

      updateState(state, { status: 'bootstrapping', phase: 'Bootstrapping remote qf-remote daemon...' })
      const daemonInfo = await deployAndStartRemoteDaemon(localConn, hostProfile, {
        transport: options.preferredTransport,
        onProgress: (msg) => {
          if (!isAborted()) pushLog(state, msg)
        },
      })
      assertActive()
      state.daemonInfo = daemonInfo

      pushLog(state, `Opening tunnel to daemon (${daemonInfo.transport})...`)
      const stream = await openDaemonStream(localConn, daemonInfo)
      localStream = stream
      assertActive()

      const rpc = createRemoteRpcClient(stream, {
        onError: (err) => {
          if (!isAborted()) pushLog(state, `RPC warning: ${err?.message || err}`)
        },
      })
      localRpc = rpc
      state.rpc = rpc

      rpc.onNotification((method, params) => {
        const listeners = notificationListeners.get(hostId)
        if (!listeners) return
        for (const listener of [...listeners]) {
          try {
            listener(method, params)
          } catch {
            continue
          }
        }
      })

      await rpc.call('system.handshake', {
        token: daemonInfo.token,
        protocolVersion: REMOTE_PROTOCOL_VERSION,
      }, { timeoutMs: 15_000 })
      assertActive()

      const systemInfo = await rpc.call('system.inspect', {}, { timeoutMs: 15_000 })
      assertActive()

      detachBootstrapErrorListeners()
      state.systemInfo = systemInfo
      state.connectedAt = Date.now()
      state.lastPingAt = Date.now()
      state.reconnectAttempt = 0

      const handleUnexpectedDrop = (reason) => {
        if (state.conn !== localConn || state.connectEpoch !== epoch) return
        cleanupTransport(state)
        if (state.intentionalDisconnect) {
          updateState(state, { status: 'disconnected', phase: 'Disconnected' })
          return
        }
        state.error = reason || 'SSH connection lost'
        state.errorCode = 'SSH_DISCONNECTED'
        pushLog(state, `Connection dropped: ${state.error}`)
        emitter.emit('disconnected', { hostId, reason: state.error })
        scheduleReconnect(hostId)
      }

      localConn.once('close', () => handleUnexpectedDrop('SSH transport closed'))
      localConn.once('error', (err) => handleUnexpectedDrop(err?.message || 'SSH transport error'))
      for (const jump of localJumpConns) {
        jump.once?.('close', () => handleUnexpectedDrop('SSH jump host transport closed'))
        jump.once?.('error', (err) => handleUnexpectedDrop(err?.message || 'SSH jump host transport error'))
      }
      rpc.onClose((err) => handleUnexpectedDrop(err?.message || 'Daemon RPC stream closed'))

      state.heartbeatTimer = setInterval(() => {
        if (state.connectEpoch !== epoch || state.conn !== localConn || !state.rpc || state.rpc.isClosed()) return
        state.rpc.call('system.ping', {}, { timeoutMs: 10_000 })
          .then(() => {
            if (state.connectEpoch === epoch && state.conn === localConn) {
              state.lastPingAt = Date.now()
            }
          })
          .catch((err) => {
            handleUnexpectedDrop(`Heartbeat failed: ${err?.message || err}`)
          })
      }, Number(options.heartbeatIntervalMs) || HEARTBEAT_INTERVAL_MS)
      state.heartbeatTimer.unref?.()

      updateState(state, { status: 'ready', error: null, errorCode: null, phase: 'Connected' })
      pushLog(state, `Remote daemon ready (${systemInfo.platform}/${systemInfo.arch}, node ${systemInfo.nodeVersion})`)

      if (connectOptions.isReconnect) {
        emitter.emit('reconnected', { hostId, rpc, systemInfo })
      }
      return { host: hostProfile, rpc, conn: localConn, daemonInfo, systemInfo }
    } catch (error) {
      detachBootstrapErrorListeners?.()
      closeLocalResources({ rpc: localRpc, stream: localStream, conn: localConn, jumpConns: localJumpConns })
      if (isAborted()) {
        if (state.conn === localConn && localConn !== null) {
          cleanupTransport(state)
        }
        throw error
      }
      cleanupTransport(state)
      updateState(state, {
        status: 'error',
        error: error?.message || String(error),
        errorCode: error?.code || error?.errorCode || 'SSH_CONNECT_FAILED',
        phase: `Error: ${error?.message || String(error)}`,
      })
      throw error
    }
  }

  const ensureConnected = (hostId, connectOptions = {}) => {
    const state = getOrCreateState(hostId)
    if (state.status === 'ready' && state.rpc && !state.rpc.isClosed() && !connectOptions.forceReconnect) {
      return hostStore.getHost(hostId).then((host) => ({
        host,
        rpc: state.rpc,
        conn: state.conn,
        daemonInfo: state.daemonInfo,
        systemInfo: state.systemInfo,
      }))
    }
    if (state.pendingConnect) return state.pendingConnect
    const promise = performConnect(hostId, connectOptions).finally(() => {
      if (state.pendingConnect === promise) state.pendingConnect = null
    })
    state.pendingConnect = promise
    return promise
  }

  const disconnect = async (hostId) => {
    rejectPendingChallengesForHost(hostId)
    const state = states.get(hostId)
    if (!state) return { disconnected: true }
    state.connectEpoch += 1
    state.intentionalDisconnect = true
    state.pendingConnect = null
    cleanupTransport(state)
    updateState(state, { status: 'disconnected', error: null, errorCode: null, phase: 'Disconnected' })
    return { disconnected: true }
  }

  const shutdownAll = async () => {
    for (const challenge of [...pendingChallenges.values()]) {
      challenge.abort('SSH connection manager shutting down')
    }
    pendingChallenges.clear()
    for (const hostId of [...states.keys()]) {
      await disconnect(hostId)
    }
  }

  return {
    ensureConnected,
    disconnect,
    shutdownAll,
    getStatus(hostId) {
      const state = states.get(hostId)
      return state ? snapshotState(state) : snapshotState(createHostState(hostId))
    },
    listStatuses() {
      return [...states.values()].map(snapshotState)
    },
    listPendingChallenges() {
      return [...pendingChallenges.values()].map(projectChallenge)
    },
    async resolveHostKeyChallenge(challengeId, accept) {
      const challenge = pendingChallenges.get(challengeId)
      if (!challenge) {
        const err = new Error(`Host key challenge not found or expired: ${challengeId}`)
        err.statusCode = 404
        throw err
      }
      await challenge.resolve(Boolean(accept))
      return { ok: true, challengeId, accepted: Boolean(accept) }
    },
    onNotification(hostId, listener) {
      if (!notificationListeners.has(hostId)) {
        notificationListeners.set(hostId, new Set())
      }
      notificationListeners.get(hostId).add(listener)
      return () => {
        notificationListeners.get(hostId)?.delete(listener)
      }
    },
    on(event, listener) {
      emitter.on(event, listener)
      return () => emitter.off(event, listener)
    },
    async openRawShell(hostId, ptyOptions = {}) {
      const { conn } = await ensureConnected(hostId)
      return new Promise((resolve, reject) => {
        conn.shell({
          term: ptyOptions.term || 'xterm-256color',
          cols: ptyOptions.cols || 120,
          rows: ptyOptions.rows || 30,
        }, (err, stream) => {
          if (err) reject(err)
          else resolve(stream)
        })
      })
    },
  }
}

export const sshConnectionManager = createSshConnectionManager()
