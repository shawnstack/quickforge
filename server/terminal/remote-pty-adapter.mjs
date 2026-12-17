import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'

/** Create a node-pty-compatible adapter backed by qf-remote PTY (with reconnect replay) or SSH raw shell fallback. */
export async function createRemotePtyAdapter(backend, options = {}) {
  const emitter = new EventEmitter()
  const cols = options.cols || 120
  const rows = options.rows || 30
  const cwd = options.cwd || backend.workspaceRoot || '/'
  const requestedPtyId = options.ptyId || `rpty_${randomUUID().slice(0, 12)}`
  let exited = false
  let exitPayload = null
  let lastSeq = 0
  let ptyId = requestedPtyId
  let rawStream = null
  let offNotif = null
  let offReconn = null
  const bufferedData = []

  const pushData = (chunk) => {
    if (!chunk) return
    if (emitter.listenerCount('data') === 0) {
      bufferedData.push(chunk)
      return
    }
    emitter.emit('data', chunk)
  }

  const emitExit = (exitCode = 0, signal = null) => {
    if (exited) return
    exited = true
    exitPayload = { exitCode, signal }
    offNotif?.()
    offNotif = null
    offReconn?.()
    offReconn = null
    emitter.emit('exit', exitPayload)
  }

  const attachDataListener = (cb) => {
    emitter.on('data', cb)
    while (bufferedData.length > 0) {
      cb(bufferedData.shift())
    }
  }

  const attachExitListener = (cb) => {
    emitter.on('exit', cb)
    if (exited && exitPayload) {
      const snapshot = exitPayload
      queueMicrotask(() => cb(snapshot))
    }
  }

  offNotif = backend.onNotification((method, payload) => {
    if (payload?.ptyId !== ptyId) return
    if (method === 'pty.data') {
      if (typeof payload.seq === 'number' && payload.seq <= lastSeq) return
      if (typeof payload.seq === 'number') lastSeq = payload.seq
      pushData(payload.data || '')
    } else if (method === 'pty.exit') {
      emitExit(payload.code ?? 0, payload.signal ?? null)
    }
  })

  let created
  try {
    created = await backend.createPty({
      ptyId: requestedPtyId,
      cwd,
      cols,
      rows,
      shell: options.shell,
    })
  } catch (error) {
    offNotif?.()
    offNotif = null
    throw error
  }

  if (created.fallbackToSshShell) {
    offNotif?.()
    offNotif = null
    bufferedData.length = 0
    exited = false
    exitPayload = null
    rawStream = await backend.openRawShell({ cols, rows, term: 'xterm-256color' })
    rawStream.on('error', () => {
      emitExit(1, null)
    })
    rawStream.stderr?.on('error', () => {})
    rawStream.on('data', (chunk) => {
      pushData(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
    })
    rawStream.stderr?.on('data', (chunk) => {
      pushData(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
    })
    rawStream.once('close', (code, signal) => emitExit(code ?? 0, signal ?? null))
    if (cwd && cwd !== '/') {
      const escaped = cwd.replace(/'/g, "'\\''")
      rawStream.write(`cd '${escaped}' && clear\n`)
    }
    return {
      shell: created.shell || 'ssh-shell',
      onData: attachDataListener,
      onExit: attachExitListener,
      write(data) {
        if (!exited && rawStream && !rawStream.destroyed) {
          rawStream.write(data)
        }
      },
      resize(nextCols, nextRows) {
        if (!exited && rawStream && typeof rawStream.setWindow === 'function') {
          rawStream.setWindow(nextRows, nextCols, 0, 0)
        }
      },
      kill() {
        if (exited) return
        try {
          rawStream?.end?.()
          rawStream?.close?.()
        } catch {
          return
        }
        emitExit(0, 'SIGHUP')
      },
    }
  }

  if (created.ptyId) {
    ptyId = created.ptyId
  }

  if (!exited) {
    offReconn = backend.onConnectionEvent('reconnected', ({ hostId }) => {
      if (hostId !== backend.hostId || exited) return
      void backend.attachPty(ptyId, lastSeq).then((snap) => {
        if (snap.replay) {
          pushData(snap.replay)
        }
        if (typeof snap.seq === 'number') lastSeq = snap.seq
        if (!snap.running) {
          emitExit(snap.exitCode ?? 0, null)
        }
      }).catch(() => {})
    })
  }

  return {
    ptyId,
    shell: created.shell || '/bin/bash',
    onData: attachDataListener,
    onExit: attachExitListener,
    write(data) {
      if (!exited) {
        void backend.writePty(ptyId, data).catch(() => {})
      }
    },
    resize(nextCols, nextRows) {
      if (!exited) {
        void backend.resizePty(ptyId, nextCols, nextRows).catch(() => {})
      }
    },
    kill() {
      if (exited) return
      void backend.killPty(ptyId).catch(() => {})
      emitExit(0, 'SIGHUP')
    },
  }
}
