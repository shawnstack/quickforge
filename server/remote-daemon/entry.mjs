import net from 'node:net'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  MAX_RPC_LINE_BYTES,
  REMOTE_PROTOCOL_VERSION,
  RPC_ERROR_CODES,
  createNdjsonChannel,
  createRpcError,
  encodeRpcMessage,
} from './protocol.mjs'
import { createFsHandlers } from './fs-handlers.mjs'
import { createSearchHandlers } from './search-handlers.mjs'
import { createExecHandlers } from './exec-handlers.mjs'
import { createPtyHandlers } from './pty-handlers.mjs'
import { createGitAndDiscoverHandlers } from './git-and-discover.mjs'

function parseCliArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      out[key] = next
      i += 1
    } else {
      out[key] = '1'
    }
  }
  return out
}

function safeTokenEquals(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(provided, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** Start the qf-remote daemon server on a UDS path or loopback TCP port. */
export async function startRemoteDaemon(options = {}) {
  const baseDir = options.baseDir || path.join(os.homedir(), '.quickforge-server')
  const runDir = path.join(baseDir, 'run')
  const logsDir = path.join(baseDir, 'logs', 'tasks')
  const hash = String(options.hash || 'dev')
  const minIdleTimeoutMs = options.allowShortIdleTimeout === true ? 20 : 5_000
  const idleTimeoutMs = Math.max(minIdleTimeoutMs, Number(options.idleTimeoutMs) || DEFAULT_IDLE_TIMEOUT_MS)
  const transport = options.transport || (process.platform === 'win32' ? 'tcp' : 'uds')
  const socketPath = options.socketPath || path.join(runDir, `qf-remote-${hash}.sock`)
  const tokenFile = options.tokenFile || path.join(runDir, `qf-remote-${hash}.token`)
  const pidFile = options.pidFile || path.join(runDir, `qf-remote-${hash}.pid`)
  const portFile = options.portFile || path.join(runDir, `qf-remote-${hash}.port`)
  const token = options.token || randomBytes(32).toString('hex')

  await fs.mkdir(runDir, { recursive: true })
  await fs.mkdir(logsDir, { recursive: true })

  let scheduleIdleShutdownIfEmpty = () => {}
  const onRuntimeActivityChange = () => {
    scheduleIdleShutdownIfEmpty()
  }

  const fsHandlers = createFsHandlers()
  const searchHandlers = createSearchHandlers()
  const execRuntime = createExecHandlers({ logsDir, onActivityChange: onRuntimeActivityChange })
  const ptyRuntime = createPtyHandlers({ onActivityChange: onRuntimeActivityChange })
  const gitAndDiscoverHandlers = createGitAndDiscoverHandlers()

  const clients = new Set()
  let idleTimer = null
  let shuttingDown = false
  let server = null
  let boundPort = null
  let boundSocket = null
  let signalCleanup = null

  const clearIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  scheduleIdleShutdownIfEmpty = () => {
    clearIdleTimer()
    if (shuttingDown) return
    if (clients.size > 0 || execRuntime.activeCount() > 0 || ptyRuntime.activeCount() > 0) return
    idleTimer = setTimeout(() => {
      if (clients.size === 0 && execRuntime.activeCount() === 0 && ptyRuntime.activeCount() === 0) {
        void shutdown()
      }
    }, idleTimeoutMs)
    idleTimer.unref?.()
  }

  const cleanupFiles = async () => {
    const targets = [pidFile, portFile]
    if (boundSocket) targets.push(boundSocket)
    await Promise.all(targets.map((file) => fs.rm(file, { force: true }).catch(() => {})))
  }

  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    clearIdleTimer()
    signalCleanup?.()
    signalCleanup = null
    execRuntime.shutdownAll()
    ptyRuntime.shutdownAll()
    for (const client of [...clients]) {
      client.close()
    }
    clients.clear()
    await new Promise((resolve) => {
      if (!server) {
        resolve()
        return
      }
      server.close(() => resolve())
      setTimeout(resolve, 1000).unref?.()
    })
    await cleanupFiles()
    if (options.exitOnShutdown) {
      process.exit(0)
    }
  }

  const allHandlers = {
    ...fsHandlers,
    ...searchHandlers,
    ...execRuntime.handlers,
    ...ptyRuntime.handlers,
    ...gitAndDiscoverHandlers,
    'system.ping': async () => ({
      ok: true,
      ts: Date.now(),
      hash,
      pid: process.pid,
      protocolVersion: REMOTE_PROTOCOL_VERSION,
      activeBackgroundTasks: execRuntime.activeCount(),
      activePtys: ptyRuntime.activeCount(),
    }),
    'system.shutdown': async () => {
      setTimeout(() => {
        void shutdown()
      }, 20).unref?.()
      return { ok: true }
    },
  }

  const handleConnection = (socket) => {
    let authenticated = false
    const inFlight = new Map()
    let channel = null

    const notify = (method, params) => {
      if (!channel || channel.isClosed()) return false
      return channel.send({ jsonrpc: '2.0', method, params })
    }

    const sendError = (id, error) => {
      if (id === undefined || id === null) return
      channel?.send({
        jsonrpc: '2.0',
        id,
        error: {
          code: error?.rpcCode ?? RPC_ERROR_CODES.INTERNAL_ERROR,
          message: error?.message || 'Internal error',
          ...(error?.rpcData !== undefined ? { data: error.rpcData } : {}),
        },
      })
    }

    const sendResult = (id, result) => {
      if (id === undefined || id === null) return
      const payload = { jsonrpc: '2.0', id, result }
      if (Buffer.byteLength(encodeRpcMessage(payload), 'utf8') > MAX_RPC_LINE_BYTES) {
        sendError(id, createRpcError(RPC_ERROR_CODES.INVALID_REQUEST, `RPC response frame exceeded ${MAX_RPC_LINE_BYTES} bytes`, {
          statusCode: 413,
          errorCode: 'RPC_FRAME_TOO_LARGE',
        }))
        return
      }
      channel?.send(payload)
    }

    const onMessage = async (msg) => {
      if (!msg || typeof msg !== 'object') return
      if (msg.method === '$/cancelRequest') {
        const controller = inFlight.get(msg.params?.id)
        controller?.abort()
        return
      }
      const { id, method, params } = msg
      if (typeof method !== 'string') {
        sendError(id, createRpcError(RPC_ERROR_CODES.INVALID_REQUEST, 'method must be a string'))
        return
      }
      if (!authenticated) {
        if (method !== 'system.handshake') {
          sendError(id, createRpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'Handshake required'))
          channel?.close()
          return
        }
        if (!safeTokenEquals(token, params?.token)) {
          sendError(id, createRpcError(RPC_ERROR_CODES.UNAUTHORIZED, 'Invalid authentication token'))
          channel?.close()
          return
        }
        if (params?.protocolVersion && Number(params.protocolVersion) !== REMOTE_PROTOCOL_VERSION) {
          sendError(id, createRpcError(RPC_ERROR_CODES.PROTOCOL_MISMATCH, `Unsupported protocol version: ${params.protocolVersion}`))
          channel?.close()
          return
        }
        authenticated = true
        sendResult(id, {
          ok: true,
          protocolVersion: REMOTE_PROTOCOL_VERSION,
          hash,
          pid: process.pid,
        })
        return
      }

      const handler = allHandlers[method]
      if (!handler) {
        sendError(id, createRpcError(RPC_ERROR_CODES.METHOD_NOT_FOUND, `Unknown method: ${method}`))
        return
      }

      const controller = new AbortController()
      if (id !== undefined && id !== null) {
        inFlight.set(id, controller)
      }
      try {
        const result = await handler(params || {}, {
          signal: controller.signal,
          notify,
          requestId: id,
        })
        sendResult(id, result)
      } catch (error) {
        sendError(id, error)
      } finally {
        if (id !== undefined && id !== null) {
          inFlight.delete(id)
        }
      }
    }

    channel = createNdjsonChannel(socket, {
      onMessage: (msg) => {
        void onMessage(msg)
      },
      onError: () => {},
      onClose: () => {
        for (const controller of inFlight.values()) {
          controller.abort()
        }
        inFlight.clear()
        execRuntime.detachClient(notify)
        ptyRuntime.detachClient(notify)
        clients.delete(channel)
        scheduleIdleShutdownIfEmpty()
      },
    })

    clients.add(channel)
    clearIdleTimer()
  }

  server = net.createServer(handleConnection)

  if (transport === 'uds') {
    await fs.rm(socketPath, { force: true }).catch(() => {})
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(socketPath, () => {
        server.removeListener('error', reject)
        boundSocket = socketPath
        resolve()
      })
    })
    await fs.chmod(socketPath, 0o600).catch(() => {})
  } else {
    const requestedPort = Number(options.port) || 0
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(requestedPort, '127.0.0.1', () => {
        server.removeListener('error', reject)
        const addr = server.address()
        boundPort = typeof addr === 'object' && addr ? addr.port : requestedPort
        resolve()
      })
    })
  }

  await fs.writeFile(pidFile, String(process.pid), { mode: 0o600 })
  await fs.chmod(pidFile, 0o600).catch(() => {})
  if (boundPort) {
    await fs.writeFile(portFile, String(boundPort), { mode: 0o600 })
    await fs.chmod(portFile, 0o600).catch(() => {})
  }
  const tmpTokenFile = `${tokenFile}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
  await fs.writeFile(tmpTokenFile, token, { mode: 0o600 })
  await fs.chmod(tmpTokenFile, 0o600).catch(() => {})
  await fs.rename(tmpTokenFile, tokenFile)

  if (options.exitOnShutdown === true || options.handleSignals === true) {
    const onSignal = () => {
      void shutdown()
    }
    process.on('SIGTERM', onSignal)
    process.on('SIGINT', onSignal)
    signalCleanup = () => {
      process.off('SIGTERM', onSignal)
      process.off('SIGINT', onSignal)
    }
  }

  scheduleIdleShutdownIfEmpty()

  return {
    hash,
    pid: process.pid,
    token,
    transport,
    socketPath: boundSocket,
    port: boundPort,
    tokenFile,
    pidFile,
    portFile,
    shutdown,
  }
}

const isCliEntry = process.argv[1] && (
  process.argv[1].endsWith('qf-remote.mjs')
  || process.argv[1].endsWith('entry.mjs')
)

if (isCliEntry) {
  const args = parseCliArgs(process.argv.slice(2))
  startRemoteDaemon({
    baseDir: args['base-dir'],
    hash: args.hash || 'dev',
    transport: args.transport || (process.platform === 'win32' ? 'tcp' : 'uds'),
    socketPath: args.socket,
    port: args.port ? Number(args.port) : 0,
    token: args.token,
    tokenFile: args['token-file'],
    pidFile: args['pid-file'],
    portFile: args['port-file'],
    idleTimeoutMs: args['idle-ms'] ? Number(args['idle-ms']) : undefined,
    exitOnShutdown: true,
  }).then((info) => {
    const readyPayload = {
      ok: true,
      hash: info.hash,
      pid: info.pid,
      transport: info.transport,
      socketPath: info.socketPath,
      port: info.port,
      protocolVersion: REMOTE_PROTOCOL_VERSION,
    }
    process.stdout.write(`QF_REMOTE_READY:${JSON.stringify(readyPayload)}\n`)
  }).catch((error) => {
    process.stderr.write(`QF_REMOTE_ERROR:${error?.message || String(error)}\n`)
    process.exit(1)
  })
}
