import { EventEmitter } from 'node:events'

/** Create a node-pty-compatible adapter backed by qf-remote PTY (with reconnect replay) or SSH raw shell fallback. */
export async function createRemotePtyAdapter(backend, options = {}) {
  const emitter = new EventEmitter()
  const cols = options.cols || 120
  const rows = options.rows || 30
  const cwd = options.cwd || backend.workspaceRoot || '/'
  let exited = false
  let lastSeq = 0
  let ptyId = null
  let rawStream = null
  let offNotif = null
  let offReconn = null

  const emitExit = (exitCode = 0, signal = null) => {
    if (exited) return
    exited = true
    offNotif?.()
    offReconn?.()
    emitter.emit('exit', { exitCode, signal })
  }

  const created = await backend.createPty({ cwd, cols, rows, shell: options.shell })

  if (created.fallbackToSshShell) {
    rawStream = await backend.openRawShell({ cols, rows, term: 'xterm-256color' })
    rawStream.on('data', (chunk) => {
      emitter.emit('data', Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
    })
    rawStream.stderr?.on('data', (chunk) => {
      emitter.emit('data', Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
    })
    rawStream.once('close', (code, signal) => emitExit(code ?? 0, signal ?? null))
    if (cwd && cwd !== '/') {
      const escaped = cwd.replace(/'/g, "'\\''")
      rawStream.write(`cd '${escaped}' && clear\n`)
    }
    return {
      shell: created.shell || 'ssh-shell',
      onData(cb) {
        emitter.on('data', cb)
      },
      onExit(cb) {
        emitter.on('exit', cb)
      },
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

  ptyId = created.ptyId

  offNotif = backend.onNotification((method, payload) => {
    if (payload?.ptyId !== ptyId) return
    if (method === 'pty.data') {
      if (typeof payload.seq === 'number' && payload.seq <= lastSeq) return
      if (typeof payload.seq === 'number') lastSeq = payload.seq
      emitter.emit('data', payload.data || '')
    } else if (method === 'pty.exit') {
      emitExit(payload.code ?? 0, payload.signal ?? null)
    }
  })

  offReconn = backend.onConnectionEvent('reconnected', ({ hostId }) => {
    if (hostId !== backend.hostId || exited) return
    void backend.attachPty(ptyId, lastSeq).then((snap) => {
      if (snap.replay) {
        emitter.emit('data', snap.replay)
      }
      if (typeof snap.seq === 'number') lastSeq = snap.seq
      if (!snap.running) {
        emitExit(snap.exitCode ?? 0, null)
      }
    }).catch(() => {})
  })

  return {
    ptyId,
    shell: created.shell || '/bin/bash',
    onData(cb) {
      emitter.on('data', cb)
    },
    onExit(cb) {
      emitter.on('exit', cb)
    },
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
