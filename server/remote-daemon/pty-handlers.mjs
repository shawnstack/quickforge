import { spawn, spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { RPC_ERROR_CODES, createRpcError } from './protocol.mjs'

const RING_BUFFER_MAX_BYTES = 256 * 1024
const RESIZE_PREFIX = '\x1b]9999;resize;'
const RESIZE_SUFFIX = '\x07'
const DEFAULT_MAX_ENDED_PTY_SESSIONS = 64
const DEFAULT_ENDED_PTY_TTL_MS = 30 * 60 * 1000

const PYTHON_PTY_BRIDGE = `
import os, pty, select, signal, struct, sys, termios, fcntl

shell = sys.argv[1]
cwd = sys.argv[2]
cols = int(sys.argv[3])
rows = int(sys.argv[4])

os.chdir(cwd)
pid, fd = pty.fork()
if pid == 0:
    os.environ.setdefault("TERM", "xterm-256color")
    os.execvp(shell, [shell, "-l"])

def set_winsize(r, c):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))

set_winsize(rows, cols)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
ctrl_buf = b""
PREFIX = b"\\x1b]9999;resize;"

def forward_input(data):
    global ctrl_buf
    buf = ctrl_buf + data
    ctrl_buf = b""
    while buf:
        idx = buf.find(PREFIX)
        if idx == -1:
            tail_keep = 0
            for k in range(1, min(len(PREFIX), len(buf) + 1)):
                if buf.endswith(PREFIX[:k]):
                    tail_keep = k
            if tail_keep:
                if len(buf) > tail_keep:
                    os.write(fd, buf[:-tail_keep])
                ctrl_buf = buf[-tail_keep:]
            else:
                os.write(fd, buf)
            break
        if idx > 0:
            os.write(fd, buf[:idx])
        end = buf.find(b"\\x07", idx + len(PREFIX))
        if end == -1:
            ctrl_buf = buf[idx:]
            break
        spec = buf[idx + len(PREFIX):end].decode("ascii", "ignore")
        parts = spec.split(";")
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            try:
                set_winsize(int(parts[1]), int(parts[0]))
            except Exception:
                pass
        buf = buf[end + 1:]

try:
    while True:
        rlist, _, _ = select.select([fd, stdin_fd], [], [], 0.2)
        if fd in rlist:
            try:
                out = os.read(fd, 16384)
            except OSError:
                break
            if not out:
                break
            os.write(stdout_fd, out)
        if stdin_fd in rlist:
            inp = os.read(stdin_fd, 16384)
            if not inp:
                break
            forward_input(inp)
        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            break
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except Exception:
        pass
`

function detectPython3() {
  if (process.platform === 'win32') return null
  for (const bin of ['python3', 'python']) {
    try {
      const check = spawnSync(bin, ['-c', 'import pty, termios, fcntl; print("ok")'], {
        encoding: 'utf8',
        timeout: 3000,
      })
      if (check.status === 0 && check.stdout.includes('ok')) return bin
    } catch {
      continue
    }
  }
  return null
}

function resolveRemoteShell(requested) {
  if (requested && typeof requested === 'string' && requested.trim()) return requested.trim()
  if (process.platform === 'win32') return process.env.ComSpec || 'cmd.exe'
  return process.env.SHELL || '/bin/bash'
}

/** Build interactive PTY handlers with reconnect ring-buffer replay for the remote daemon. */
export function createPtyHandlers(options = {}) {
  const pythonBin = options.pythonBin !== undefined ? options.pythonBin : detectPython3()
  const spawnFn = typeof options.spawnFn === 'function' ? options.spawnFn : spawn
  const onActivityChange = typeof options.onActivityChange === 'function' ? options.onActivityChange : null
  const maxEndedSessions = Number.isFinite(Number(options.maxEndedSessions)) && Number(options.maxEndedSessions) >= 0
    ? Number(options.maxEndedSessions)
    : DEFAULT_MAX_ENDED_PTY_SESSIONS
  const endedSessionTtlMs = Number.isFinite(Number(options.endedSessionTtlMs)) && Number(options.endedSessionTtlMs) >= 0
    ? Number(options.endedSessionTtlMs)
    : DEFAULT_ENDED_PTY_TTL_MS
  const sessions = new Map()

  const pruneEndedSessions = (now = Date.now()) => {
    const ended = []
    for (const [id, session] of sessions.entries()) {
      if (session.running) continue
      const finishedAt = session.finishedAt ?? session.createdAt
      if (endedSessionTtlMs >= 0 && now - finishedAt > endedSessionTtlMs) {
        sessions.delete(id)
        continue
      }
      ended.push({ id, finishedAt })
    }
    if (ended.length > maxEndedSessions) {
      ended.sort((a, b) => a.finishedAt - b.finishedAt)
      const excess = ended.length - maxEndedSessions
      for (let i = 0; i < excess; i += 1) {
        sessions.delete(ended[i].id)
      }
    }
  }

  const activeCount = () => {
    let count = 0
    for (const s of sessions.values()) {
      if (s.running) count += 1
    }
    return count
  }

  const pushChunk = (session, text) => {
    session.seq += 1
    const bytes = Buffer.byteLength(text, 'utf8')
    const item = { seq: session.seq, data: text, bytes }
    session.ring.push(item)
    session.ringBytes += bytes
    while (session.ringBytes > RING_BUFFER_MAX_BYTES && session.ring.length > 1) {
      const removed = session.ring.shift()
      session.ringBytes -= removed.bytes
    }
    for (const send of [...session.subscribers]) {
      const ok = send('pty.data', { ptyId: session.ptyId, seq: item.seq, data: text })
      if (!ok) session.subscribers.delete(send)
    }
  }

  const finalizeSession = (session, code, signal) => {
    if (!session.running) return
    session.running = false
    session.exitCode = code
    session.exitSignal = signal
    session.finishedAt = Date.now()
    for (const send of [...session.subscribers]) {
      send('pty.exit', { ptyId: session.ptyId, code, signal })
    }
    pruneEndedSessions(session.finishedAt)
    onActivityChange?.()
  }

  const handlers = {
    'pty.capabilities': async () => ({
      supported: Boolean(pythonBin),
      mode: pythonBin ? 'python-pty' : 'ssh-shell-fallback',
      defaultShell: resolveRemoteShell(),
    }),

    'pty.create': async (params, ctx) => {
      pruneEndedSessions()
      const ptyId = String(params?.ptyId || `rpty_${randomUUID().slice(0, 12)}`)
      const cwd = path.resolve(String(params?.cwd || os.homedir()))
      let cwdStat
      try {
        cwdStat = await fs.stat(cwd)
      } catch (error) {
        throw createRpcError(
          error?.code === 'ENOENT' ? RPC_ERROR_CODES.NOT_FOUND : RPC_ERROR_CODES.INVALID_PARAMS,
          `PTY working directory does not exist: ${cwd}`,
          { statusCode: error?.code === 'ENOENT' ? 404 : 400, code: error?.code },
        )
      }
      if (!cwdStat.isDirectory()) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `PTY working directory is not a directory: ${cwd}`, {
          statusCode: 400,
        })
      }

      const cols = Math.max(20, Math.min(400, Number(params?.cols) || 120))
      const rows = Math.max(5, Math.min(200, Number(params?.rows) || 30))
      const shell = resolveRemoteShell(params?.shell)

      if (!pythonBin) {
        return {
          ptyId,
          cwd,
          cols,
          rows,
          shell,
          fallbackToSshShell: true,
        }
      }

      const child = spawnFn(pythonBin, ['-u', '-c', PYTHON_PTY_BRIDGE, shell, cwd, String(cols), String(rows)], {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
        },
      })

      const session = {
        ptyId,
        cwd,
        shell,
        cols,
        rows,
        pid: child.pid ?? null,
        running: true,
        exitCode: null,
        exitSignal: null,
        createdAt: Date.now(),
        finishedAt: null,
        seq: 0,
        ring: [],
        ringBytes: 0,
        subscribers: new Set(),
        child,
      }
      if (typeof ctx.notify === 'function') {
        session.subscribers.add(ctx.notify)
      }
      sessions.set(ptyId, session)

      child.once('error', (error) => {
        pushChunk(session, `\r\n[pty error] ${error?.message || String(error)}\r\n`)
        finalizeSession(session, -1, null)
      })
      child.stdin?.on('error', () => {
        finalizeSession(session, session.exitCode ?? -1, session.exitSignal ?? null)
      })
      child.stdout?.on('error', () => {})
      child.stderr?.on('error', () => {})
      child.stdout?.on('data', (chunk) => pushChunk(session, chunk.toString('utf8')))
      child.stderr?.on('data', (chunk) => pushChunk(session, chunk.toString('utf8')))
      child.once('close', (code, signal) => {
        finalizeSession(session, code, signal)
      })

      return {
        ptyId,
        cwd,
        shell,
        cols,
        rows,
        pid: session.pid,
        running: true,
        fallbackToSshShell: false,
      }
    },

    'pty.write': async (params) => {
      const session = sessions.get(String(params?.ptyId || ''))
      if (!session || !session.running || !session.child.stdin || session.child.stdin.destroyed || !session.child.stdin.writable) {
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, 'PTY session is not running', { statusCode: 404 })
      }
      try {
        session.child.stdin.write(String(params?.data ?? ''))
      } catch {
        finalizeSession(session, session.exitCode ?? -1, session.exitSignal ?? null)
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, 'PTY session is not running', { statusCode: 404 })
      }
      return { ok: true }
    },

    'pty.resize': async (params) => {
      const session = sessions.get(String(params?.ptyId || ''))
      if (!session || !session.running || !session.child.stdin || session.child.stdin.destroyed || !session.child.stdin.writable) {
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, 'PTY session is not running', { statusCode: 404 })
      }
      const cols = Math.max(20, Math.min(400, Number(params?.cols) || session.cols))
      const rows = Math.max(5, Math.min(200, Number(params?.rows) || session.rows))
      session.cols = cols
      session.rows = rows
      try {
        session.child.stdin.write(`${RESIZE_PREFIX}${cols};${rows}${RESIZE_SUFFIX}`)
      } catch {
        finalizeSession(session, session.exitCode ?? -1, session.exitSignal ?? null)
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, 'PTY session is not running', { statusCode: 404 })
      }
      return { ok: true, cols, rows }
    },

    'pty.attach': async (params, ctx) => {
      const session = sessions.get(String(params?.ptyId || ''))
      if (!session) {
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, 'PTY session not found', { statusCode: 404 })
      }
      if (typeof ctx.notify === 'function') {
        session.subscribers.add(ctx.notify)
      }
      const fromSeq = Math.max(0, Number(params?.fromSeq) || 0)
      const replay = session.ring.filter((item) => item.seq > fromSeq).map((item) => item.data).join('')
      return {
        ptyId: session.ptyId,
        running: session.running,
        seq: session.seq,
        cols: session.cols,
        rows: session.rows,
        replay,
        exitCode: session.exitCode,
      }
    },

    'pty.kill': async (params) => {
      const ptyId = String(params?.ptyId || '')
      const session = sessions.get(ptyId)
      if (!session) return { killed: false }
      session.running = false
      session.finishedAt = Date.now()
      try {
        session.child.kill('SIGHUP')
      } catch {
        try {
          session.child.kill('SIGKILL')
        } catch {
          sessions.delete(ptyId)
          onActivityChange?.()
          return { killed: true }
        }
      }
      sessions.delete(ptyId)
      onActivityChange?.()
      return { killed: true }
    },

    'pty.list': async () => {
      pruneEndedSessions()
      return {
        sessions: [...sessions.values()].map((s) => ({
          ptyId: s.ptyId,
          cwd: s.cwd,
          shell: s.shell,
          cols: s.cols,
          rows: s.rows,
          running: s.running,
          createdAt: s.createdAt,
          seq: s.seq,
        })),
      }
    },
  }

  const detachClient = (notify) => {
    for (const session of sessions.values()) {
      session.subscribers.delete(notify)
    }
  }

  const shutdownAll = () => {
    for (const session of sessions.values()) {
      try {
        session.child.kill('SIGHUP')
      } catch {
        continue
      }
    }
    sessions.clear()
  }

  return { handlers, activeCount, detachClient, shutdownAll }
}
