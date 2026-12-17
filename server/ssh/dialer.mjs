import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { verifyKnownHostKey, appendKnownHostKey } from './known-hosts.mjs'

let cachedSsh2 = null

/** Lazily load the ssh2 module so environments without active SSH usage stay lightweight. */
export async function loadSsh2() {
  if (!cachedSsh2) {
    const mod = await import('ssh2')
    cachedSsh2 = mod.default || mod
  }
  return cachedSsh2
}

function resolveAgentSocket() {
  if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK
  if (process.platform === 'win32') return 'pageant'
  return undefined
}

function expandLocalPath(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') return inputPath
  if (inputPath === '~') return os.homedir()
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2))
  }
  return inputPath
}

async function buildConnectConfig(hostProfile, state, deps, sock = null, connectOptions = {}) {
  const { hostStore, knownHostsPath, readyTimeoutMs, autoAcceptUnknownHostKey, pushLog, requestHostKeyConfirmation } = deps
  const secret = await hostStore.getSecret(hostProfile.id)
  const password = connectOptions.password ?? secret?.password
  const passphrase = connectOptions.passphrase ?? secret?.passphrase

  const cfg = {
    host: hostProfile.host,
    port: hostProfile.port || 22,
    username: hostProfile.username,
    readyTimeout: Number(readyTimeoutMs) || 20_000,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 3,
    ...(sock ? { sock } : {}),
  }

  if (hostProfile.authType === 'password') {
    if (!password) {
      const err = new Error(`Password is required for SSH host "${hostProfile.name}"`)
      err.code = 'SSH_AUTH_REQUIRED'
      err.statusCode = 401
      throw err
    }
    cfg.password = password
  } else if (hostProfile.authType === 'key') {
    const keyPath = expandLocalPath(hostProfile.privateKeyPath)
    cfg.privateKey = await fs.readFile(keyPath)
    if (passphrase) cfg.passphrase = passphrase
  } else {
    const agent = resolveAgentSocket()
    if (agent) cfg.agent = agent
    if (hostProfile.privateKeyPath) {
      try {
        cfg.privateKey = await fs.readFile(expandLocalPath(hostProfile.privateKeyPath))
        if (passphrase) cfg.passphrase = passphrase
      } catch {
        pushLog(state, 'Fallback private key unreadable, relying on ssh-agent')
      }
    }
  }

  cfg.hostVerifier = (hashedKey, verifyCallback) => {
    const keyBuffer = Buffer.isBuffer(hashedKey) ? hashedKey : Buffer.from(hashedKey, 'hex')
    void (async () => {
      try {
        const check = await verifyKnownHostKey(hostProfile.host, hostProfile.port, keyBuffer, knownHostsPath)
        if (check.status === 'match') {
          verifyCallback(true)
          return
        }
        if (check.status === 'mismatch') {
          const err = new Error(
            `Host key mismatch for ${hostProfile.host}:${hostProfile.port}. `
            + `Received ${check.fingerprint}, expected ${check.expectedFingerprints.join(', ') || 'different key'}.`,
          )
          err.code = 'SSH_HOST_KEY_MISMATCH'
          err.statusCode = 409
          state.error = err.message
          state.errorCode = err.code
          verifyCallback(false)
          return
        }
        if (autoAcceptUnknownHostKey === true || connectOptions.trustUnknownHostKey === true) {
          await appendKnownHostKey(hostProfile.host, hostProfile.port, keyBuffer, knownHostsPath)
          verifyCallback(true)
          return
        }
        await requestHostKeyConfirmation(state, hostProfile, check, keyBuffer)
        verifyCallback(true)
      } catch (err) {
        state.error = err?.message || String(err)
        state.errorCode = err?.code || 'SSH_HOST_KEY_ERROR'
        verifyCallback(false)
      }
    })()
  }

  return cfg
}

/** Establish an ssh2 Client connection, recursively dialing ProxyJump hosts when configured. */
export async function dialSshClient(hostProfile, state, deps, connectOptions = {}) {
  const ssh2 = await loadSsh2()
  let jumpConn = null
  let sock = null

  if (hostProfile.jumpHostId) {
    const jumpProfile = await deps.hostStore.getHost(hostProfile.jumpHostId)
    if (!jumpProfile) {
      throw Object.assign(new Error(`Jump host not found: ${hostProfile.jumpHostId}`), { statusCode: 404 })
    }
    deps.pushLog(state, `Connecting via jump host ${jumpProfile.name}...`)
    const jumpDial = await dialSshClient(jumpProfile, state, deps, {})
    jumpConn = jumpDial.conn
    sock = await new Promise((resolve, reject) => {
      jumpConn.forwardOut('127.0.0.1', 0, hostProfile.host, hostProfile.port || 22, (err, stream) => {
        if (err) reject(err)
        else resolve(stream)
      })
    })
  }

  const cfg = await buildConnectConfig(hostProfile, state, deps, sock, connectOptions)
  const conn = new ssh2.Client()
  await new Promise((resolve, reject) => {
    const onReady = () => {
      conn.removeListener('error', onError)
      conn.removeListener('close', onPrematureClose)
      resolve()
    }
    const onError = (err) => {
      conn.removeListener('ready', onReady)
      conn.removeListener('close', onPrematureClose)
      if (state.errorCode === 'SSH_HOST_KEY_MISMATCH' || state.errorCode === 'SSH_HOST_KEY_REJECTED') {
        const mapped = new Error(state.error || err.message)
        mapped.code = state.errorCode
        mapped.statusCode = state.errorCode === 'SSH_HOST_KEY_MISMATCH' ? 409 : 403
        reject(mapped)
        return
      }
      reject(err)
    }
    const onPrematureClose = () => {
      conn.removeListener('ready', onReady)
      conn.removeListener('error', onError)
      reject(new Error(state.error || 'SSH connection closed before ready'))
    }
    conn.once('ready', onReady)
    conn.once('error', onError)
    conn.once('close', onPrematureClose)
    conn.connect(cfg)
  })

  return { conn, jumpConn }
}
