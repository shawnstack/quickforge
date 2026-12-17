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
    rpc: null,
    heartbeatTimer: null,
    reconnectTimer: null,
    pendingConnect: null,
    intentionalDisconnect: false,
  }
}

function safeClose(target, method) {
  if (!target || typeof target[method] !== 'function') return
  try {
    target[method]()
  } catch {
    return
  }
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
    safeClose(state.rpc, 'close')
    state.rpc = null
    safeClose(state.conn, 'end')
    state.conn = null
    safeClose(state.jumpConn, 'end')
    state.jumpConn = null
  }

  const requestHostKeyConfirmation = (state, hostProfile, verification, keyBuffer) => {
    const challengeId = `hk_${randomUUID().slice(0, 12)}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingChallenges.delete(challengeId)
        emitter.emit('challenge_resolved', { challengeId, accepted: false, timedOut: true })
        const err = new Error('Host key verification timed out')
        err.code = 'SSH_HOST_KEY_TIMEOUT'
        err.statusCode = 408
        reject(err)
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
        resolve: async (accept) => {
          clearTimeout(timer)
          pendingChallenges.delete(challengeId)
          emitter.emit('challenge_resolved', { challengeId, accepted: Boolean(accept) })
          if (!accept) {
            const err = new Error('SSH host key rejected by user')
            err.code = 'SSH_HOST_KEY_REJECTED'
            err.statusCode = 403
            reject(err)
            return
          }
          try {
            await appendKnownHostKey(hostProfile.host, hostProfile.port, keyBuffer, knownHostsPath)
            resolve(true)
          } catch (writeErr) {
            reject(writeErr)
          }
        },
      }

      pendingChallenges.set(challengeId, challenge)
      updateState(state, { status: 'verifying_host_key', phase: `Waiting for host key confirmation (${verification.fingerprint})` })
      emitter.emit('host_key_challenge', {
        challengeId: challenge.challengeId,
        hostId: challenge.hostId,
        hostName: challenge.hostName,
        host: challenge.host,
        port: challenge.port,
        keyType: challenge.keyType,
        fingerprint: challenge.fingerprint,
        createdAt: challenge.createdAt,
      })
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

  const dialDeps = {
    hostStore,
    knownHostsPath,
    readyTimeoutMs: options.readyTimeoutMs,
    autoAcceptUnknownHostKey: options.autoAcceptUnknownHostKey,
    pushLog,
    requestHostKeyConfirmation,
  }

  const performConnect = async (hostId, connectOptions = {}) => {
    const hostProfile = await hostStore.getHost(hostId)
    if (!hostProfile) {
      const err = new Error(`SSH host not found: ${hostId}`)
      err.statusCode = 404
      throw err
    }

    const state = getOrCreateState(hostId)
    state.intentionalDisconnect = false
    cleanupTransport(state)
    updateState(state, {
      status: 'connecting',
      error: null,
      errorCode: null,
      phase: `Connecting to ${hostProfile.username}@${hostProfile.host}:${hostProfile.port}...`,
    })
    pushLog(state, `Dialing SSH ${hostProfile.username}@${hostProfile.host}:${hostProfile.port}`)

    try {
      const { conn, jumpConn } = await dialSshClient(hostProfile, state, dialDeps, connectOptions)
      state.conn = conn
      state.jumpConn = jumpConn

      updateState(state, { status: 'bootstrapping', phase: 'Bootstrapping remote qf-remote daemon...' })
      const daemonInfo = await deployAndStartRemoteDaemon(conn, hostProfile, {
        transport: options.preferredTransport,
        onProgress: (msg) => pushLog(state, msg),
      })
      state.daemonInfo = daemonInfo

      pushLog(state, `Opening tunnel to daemon (${daemonInfo.transport})...`)
      const stream = await openDaemonStream(conn, daemonInfo)
      const rpc = createRemoteRpcClient(stream, {
        onError: (err) => pushLog(state, `RPC warning: ${err?.message || err}`),
      })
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

      const systemInfo = await rpc.call('system.inspect', {}, { timeoutMs: 15_000 })
      state.systemInfo = systemInfo
      state.connectedAt = Date.now()
      state.lastPingAt = Date.now()
      state.reconnectAttempt = 0

      const handleUnexpectedDrop = (reason) => {
        if (state.conn !== conn) return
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

      conn.once('close', () => handleUnexpectedDrop('SSH transport closed'))
      conn.once('error', (err) => handleUnexpectedDrop(err?.message || 'SSH transport error'))
      rpc.onClose((err) => handleUnexpectedDrop(err?.message || 'Daemon RPC stream closed'))

      state.heartbeatTimer = setInterval(() => {
        if (!state.rpc || state.rpc.isClosed()) return
        state.rpc.call('system.ping', {}, { timeoutMs: 10_000 })
          .then(() => {
            state.lastPingAt = Date.now()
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
      return { host: hostProfile, rpc, conn, daemonInfo, systemInfo }
    } catch (error) {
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
    const state = states.get(hostId)
    if (!state) return { disconnected: true }
    state.intentionalDisconnect = true
    cleanupTransport(state)
    updateState(state, { status: 'disconnected', error: null, errorCode: null, phase: 'Disconnected' })
    return { disconnected: true }
  }

  const shutdownAll = async () => {
    for (const challenge of pendingChallenges.values()) {
      void challenge.resolve(false)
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
      return [...pendingChallenges.values()].map((c) => ({
        challengeId: c.challengeId,
        hostId: c.hostId,
        hostName: c.hostName,
        host: c.host,
        port: c.port,
        keyType: c.keyType,
        fingerprint: c.fingerprint,
        createdAt: c.createdAt,
      }))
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
