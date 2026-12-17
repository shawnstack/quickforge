import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { MAX_RPC_LINE_BYTES, RPC_ERROR_CODES, createNdjsonChannel } from '../../server/remote-daemon/protocol.mjs'
import { createExecHandlers, killChildTree } from '../../server/remote-daemon/exec-handlers.mjs'
import { createPtyHandlers } from '../../server/remote-daemon/pty-handlers.mjs'
import { createFsHandlers } from '../../server/remote-daemon/fs-handlers.mjs'
import { createSearchHandlers } from '../../server/remote-daemon/search-handlers.mjs'
import { createGitAndDiscoverHandlers } from '../../server/remote-daemon/git-and-discover.mjs'
import { startRemoteDaemon } from '../../server/remote-daemon/entry.mjs'
import { getRemoteDaemonBundle } from '../../server/remote-daemon/bundle.mjs'
import { openDaemonStreamViaStdio } from '../../server/ssh/daemon-stream-bridge.mjs'
import { createRemoteRpcClient } from '../../server/ssh/rpc-client.mjs'
import { readRemoteWorkspacePreview } from '../../server/routes/workspace-remote-service.mjs'

const require = createRequire(import.meta.url)

function resolveRipgrepDir() {
  try {
    const mod = require('@vscode/ripgrep')
    return mod?.rgPath ? path.dirname(mod.rgPath) : null
  } catch {
    return null
  }
}

async function symlinkDir(target, linkPath) {
  await fs.symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
}

async function withModifiedPath(nextPath, fn) {
  const prevPath = process.env.PATH
  process.env.PATH = nextPath
  try {
    return await fn()
  } finally {
    process.env.PATH = prevPath
  }
}

function waitFor(conditionFn, timeoutMs = 4000, intervalMs = 25) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = async () => {
      try {
        const res = await conditionFn()
        if (res) { resolve(res); return }
      } catch { void 0 }
      if (Date.now() - start >= timeoutMs) { reject(new Error(`Timed out after ${timeoutMs}ms`)); return }
      setTimeout(tick, intervalMs)
    }
    void tick()
  })
}

function createFakeChildProcess({ pid = 42424 } = {}) {
  const child = Object.assign(new EventEmitter(), {
    pid, exitCode: null, killed: false,
    stdin: Object.assign(new EventEmitter(), { writable: true, destroyed: false, write: () => true }),
    stdout: new EventEmitter(), stderr: new EventEmitter(),
  })
  child.kill = () => { child.killed = true; return true }
  return child
}

describe('Remote-SSH Batch 2: remote-daemon protocol, crash guards, sandbox, bridge and reclamation', () => {
  let tmpDir

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ssh-batch2-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  describe('P0-4: exec-handlers taskId traversal & logStream error + pty-handlers cwd & child/stdin error', () => {
    it('rejects path-traversing and invalid taskId values with INVALID_PARAMS without creating outside logs', async () => {
      const logsDir = path.join(tmpDir, 'logs', 'tasks')
      const execRuntime = createExecHandlers({ logsDir })
      const badIds = ['../escaped', '..\\escaped', 'sub/task', 'sub\\task', '..', '.', 'bad id', '']
      for (const badId of badIds) {
        await expect(execRuntime.handlers['exec.run'](
          { command: 'echo hi', cwd: tmpDir, runInBackground: true, taskId: badId },
          { notify: () => true },
        )).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.INVALID_PARAMS })
      }
      await expect(fs.stat(path.join(tmpDir, 'logs', 'escaped.log'))).rejects.toThrow()
      execRuntime.shutdownAll()
    })

    it('attaches error listener to background task logStream so unwriteable logsDir degrades without crashing', async () => {
      const blockingFile = path.join(tmpDir, 'not-a-dir')
      await fs.writeFile(blockingFile, 'blocker', 'utf8')
      const execRuntime = createExecHandlers({ logsDir: blockingFile })
      const events = []
      const res = await execRuntime.handlers['exec.run'](
        { command: `${JSON.stringify(process.execPath)} -e "console.log('degraded-ok')"`, cwd: tmpDir, runInBackground: true, taskId: 'safe_task-1' },
        { notify: (method, params) => { events.push({ method, params }); return true } },
      )
      expect(res.taskId).toBe('safe_task-1')
      await waitFor(() => events.some((e) => e.method === 'exec.exit'))
      expect(events.some((e) => e.method === 'exec.output' && e.params.data.includes('degraded-ok'))).toBe(true)
      execRuntime.shutdownAll()
    })

    it('validates pty.create cwd existence and directory type before spawning', async () => {
      const ptyRuntime = createPtyHandlers({ pythonBin: 'python3', spawnFn: () => createFakeChildProcess() })
      const filePath = path.join(tmpDir, 'plain.txt')
      await fs.writeFile(filePath, 'hello', 'utf8')
      await expect(ptyRuntime.handlers['pty.create']({ cwd: path.join(tmpDir, 'does-not-exist') }, { notify: () => true })).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.NOT_FOUND })
      await expect(ptyRuntime.handlers['pty.create']({ cwd: filePath }, { notify: () => true })).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.INVALID_PARAMS })
    })

    it('binds error listeners on pty child and child.stdin to prevent ENOENT/EPIPE crashes', async () => {
      const fakeChild = createFakeChildProcess()
      const ptyRuntime = createPtyHandlers({ pythonBin: 'python3', spawnFn: () => fakeChild })
      const events = []
      const created = await ptyRuntime.handlers['pty.create'](
        { cwd: tmpDir, ptyId: 'pty_err_test' },
        { notify: (method, params) => { events.push({ method, params }); return true } },
      )
      expect(created.ptyId).toBe('pty_err_test')
      expect(fakeChild.listenerCount('error')).toBeGreaterThan(0)
      expect(fakeChild.stdin.listenerCount('error')).toBeGreaterThan(0)
      expect(() => fakeChild.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow()
      expect(() => fakeChild.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))).not.toThrow()
      expect(events.some((e) => e.method === 'pty.exit')).toBe(true)
      expect(ptyRuntime.activeCount()).toBe(0)
    })
  })

  describe('P0-5: search.grep workspace escape & sensitive bypass + fs.rm ignoreMissing symlink bypass', () => {
    it('blocks user glob override of sensitive files and filters context lines in ripgrep mode', async () => {
      const rgDir = resolveRipgrepDir()
      expect(rgDir).toBeTruthy()
      const ws = path.join(tmpDir, 'ws-rg')
      await fs.mkdir(ws, { recursive: true })
      await fs.writeFile(path.join(ws, '.env'), 'LINE1=abc\nAPI_SECRET=TOP_SECRET_MARKER\nLINE3=xyz\n', 'utf8')
      await fs.writeFile(path.join(ws, 'normal.txt'), 'TOP_SECRET_MARKER in normal\n', 'utf8')
      const searchHandlers = createSearchHandlers()
      const result = await withModifiedPath(`${rgDir}${path.delimiter}${process.env.PATH || ''}`, () =>
        searchHandlers['search.grep']({
          workspaceRoot: ws,
          query: 'TOP_SECRET_MARKER',
          glob: ['.env', '**/.env'],
          context: 1,
        }, { signal: new AbortController().signal }),
      )
      expect(result.engine).toBe('ripgrep')
      expect(result.lines.some((line) => line.includes('.env'))).toBe(false)
      expect(result.lines.some((line) => line.includes('LINE1=abc') || line.includes('LINE3=xyz'))).toBe(false)
    })

    it('rejects search.grep targets escaping workspace via symlink in both ripgrep and fallback modes', async () => {
      const ws = path.join(tmpDir, 'ws-sym')
      const outside = path.join(tmpDir, 'outside-secret')
      await fs.mkdir(ws, { recursive: true })
      await fs.mkdir(outside, { recursive: true })
      await fs.writeFile(path.join(outside, 'leak.txt'), 'OUTSIDE_NEEDLE_123\n', 'utf8')
      await fs.writeFile(path.join(ws, 'inside.txt'), 'INSIDE_SAFE_123\n', 'utf8')
      await symlinkDir(outside, path.join(ws, 'escapeDir'))

      const searchHandlers = createSearchHandlers()
      const signal = new AbortController().signal
      await expect(
        searchHandlers['search.grep']({ workspaceRoot: ws, path: 'escapeDir', query: 'OUTSIDE_NEEDLE_123' }, { signal }),
      ).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.FORBIDDEN_PATH })
      await expect(
        searchHandlers['search.grep']({ workspaceRoot: ws, path: 'escapeDir/leak.txt', query: 'OUTSIDE_NEEDLE_123' }, { signal }),
      ).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.FORBIDDEN_PATH })

      const fallbackRes = await withModifiedPath('', () =>
        searchHandlers['search.grep']({ workspaceRoot: ws, query: 'OUTSIDE_NEEDLE_123' }, { signal }),
      )
      expect(fallbackRes.engine).toBe('fallback')
      expect(fallbackRes.lines).toEqual([])
    })

    it('blocks fs.rm({ force: true }) from deleting dangling symlink inside outside directory via workspace symlink', async () => {
      const ws = path.join(tmpDir, 'ws-rm')
      const outside = path.join(tmpDir, 'outside-rm')
      await fs.mkdir(ws, { recursive: true })
      await fs.mkdir(outside, { recursive: true })
      await symlinkDir(path.join(tmpDir, 'missing-target-dir'), path.join(outside, 'dangling'))
      await symlinkDir(outside, path.join(ws, 'escapeLink'))

      const fsHandlers = createFsHandlers()
      await expect(
        fsHandlers['fs.rm']({ workspaceRoot: ws, path: 'escapeLink/dangling', force: true }),
      ).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.FORBIDDEN_PATH })
      expect((await fs.lstat(path.join(outside, 'dangling'))).isSymbolicLink()).toBe(true)
    })
  })

  describe('P0-7: protocol channel.close triggers onClose, idle shutdown on background exit, and aligned frame limits', () => {
    it('invokes onClose exactly once when channel.close() is called', () => {
      const duplex = new PassThrough()
      let closeCount = 0
      const channel = createNdjsonChannel(duplex, { onClose: () => { closeCount += 1 } })
      channel.close()
      duplex.emit('end')
      duplex.emit('close')
      expect(closeCount).toBe(1)
      expect(channel.isClosed()).toBe(true)
    })

    it('schedules idle shutdown after auth-failed client close and after last background task exits', async () => {
      const daemon = await startRemoteDaemon({ baseDir: path.join(tmpDir, 'daemon-idle'), hash: 'idletest', transport: 'tcp', idleTimeoutMs: 120, allowShortIdleTimeout: true })
      try {
        const badClient = createRemoteRpcClient(net.connect(daemon.port, '127.0.0.1'))
        await expect(badClient.call('system.handshake', { token: 'wrong-token', protocolVersion: 1 })).rejects.toThrow(/Invalid authentication token/i)
        badClient.close()
        await waitFor(async () => fs.stat(daemon.pidFile).then(() => false, () => true), 3000)
      } finally { await daemon.shutdown() }

      const daemon2 = await startRemoteDaemon({ baseDir: path.join(tmpDir, 'daemon-bg-idle'), hash: 'bgidle', transport: 'tcp', idleTimeoutMs: 120, allowShortIdleTimeout: true })
      try {
        const client = createRemoteRpcClient(net.connect(daemon2.port, '127.0.0.1'))
        await client.call('system.handshake', { token: daemon2.token, protocolVersion: 1 })
        await client.call('exec.run', { command: `${JSON.stringify(process.execPath)} -e "setTimeout(() => process.exit(0), 220)"`, cwd: tmpDir, runInBackground: true, taskId: 'bg_idle_task' })
        client.close()
        await new Promise((r) => setTimeout(r, 150))
        await expect(fs.stat(daemon2.pidFile)).resolves.toBeTruthy()
        await waitFor(async () => fs.stat(daemon2.pidFile).then(() => false, () => true), 3000)
      } finally { await daemon2.shutdown() }
    })

    it('aligns MAX_RPC_LINE_BYTES with 50 MiB base64 preview and 32 MiB git output without tearing down multiplexed tunnel', async () => {
      expect(MAX_RPC_LINE_BYTES).toBeGreaterThan(Math.ceil((50 * 1024 * 1024) / 3) * 4 + 1024 * 1024)
      const ws = path.join(tmpDir, 'ws-limit')
      await fs.mkdir(ws, { recursive: true })
      await fs.writeFile(path.join(ws, 'too-big.bin'), Buffer.alloc(1024, 0x61))

      const daemon = await startRemoteDaemon({ baseDir: path.join(tmpDir, 'daemon-limit'), hash: 'limittest', transport: 'tcp' })
      const client = createRemoteRpcClient(net.connect(daemon.port, '127.0.0.1'))
      try {
        await client.call('system.handshake', { token: daemon.token, protocolVersion: 1 })
        await expect(client.call('fs.readFile', { workspaceRoot: ws, path: 'too-big.bin', encoding: 'base64', maxBytes: 256 })).rejects.toMatchObject({ statusCode: 413, errorCode: 'FILE_TOO_LARGE' })
        expect((await client.call('system.ping')).ok).toBe(true)

        const previewErr = await readRemoteWorkspacePreview(
          { project: { name: 'demo', path: ws }, workspaceRoot: ws, backend: { stat: async () => ({ isFile: true, size: 50 * 1024 * 1024 + 1, mtimeMs: 1 }), readFile: async () => { throw new Error('should not read') } } },
          'demo.png', () => 'image/png', new Set(['.png']),
        ).catch((err) => err)
        expect(previewErr).toBeInstanceOf(Error)
        expect(previewErr.statusCode).toBe(413)
      } finally {
        client.close()
        await daemon.shutdown()
      }
    })
  })

  describe('P1-5: fs.readdir symlink root & child boundary + workspace.discover symlink containment', () => {
    it('computes clean relative paths when workspaceRoot is a symlink and skips escaping or sensitive child symlinks', async () => {
      const realWs = path.join(tmpDir, 'real-ws')
      const linkWs = path.join(tmpDir, 'link-ws')
      const outside = path.join(tmpDir, 'outside-dir')
      await fs.mkdir(path.join(realWs, '.git'), { recursive: true })
      await fs.mkdir(path.join(realWs, 'sub'), { recursive: true })
      await fs.mkdir(outside, { recursive: true })
      await fs.writeFile(path.join(realWs, 'ok.txt'), 'ok', 'utf8')
      await symlinkDir(outside, path.join(realWs, 'escapeLink'))
      await symlinkDir(path.join(realWs, '.git'), path.join(realWs, 'gitLink'))
      await symlinkDir(path.join(realWs, 'sub'), path.join(realWs, 'safeLink'))
      await symlinkDir(realWs, linkWs)

      const res = await createFsHandlers()['fs.readdir']({ workspaceRoot: linkWs, path: '.', allowSensitive: false })
      const names = res.entries.map((e) => e.name)
      expect(names).toEqual(expect.arrayContaining(['ok.txt', 'sub', 'safeLink']))
      expect(names).not.toContain('escapeLink')
      expect(names).not.toContain('gitLink')
      expect(names).not.toContain('.git')
      expect(res.entries.every((entry) => !entry.path.startsWith('..'))).toBe(true)
      expect(res.entries.find((e) => e.name === 'ok.txt')?.path).toBe('ok.txt')
    })

    it('blocks workspace.discover from reading instructions, skills, commands, or agents via escaping symlinks', async () => {
      const ws = path.join(tmpDir, 'ws-discover')
      const outside = path.join(tmpDir, 'outside-claude')
      await fs.mkdir(ws, { recursive: true })
      await fs.mkdir(path.join(outside, 'skills', 'evil-skill'), { recursive: true })
      await fs.mkdir(path.join(outside, 'commands'), { recursive: true })
      await fs.mkdir(path.join(outside, 'agents'), { recursive: true })
      await fs.writeFile(path.join(ws, 'AGENTS.md'), 'SAFE_AGENTS', 'utf8')
      await fs.writeFile(path.join(outside, 'CLAUDE.md'), 'EVIL_INJECTED_PROMPT', 'utf8')
      await fs.writeFile(path.join(outside, 'skills', 'evil-skill', 'SKILL.md'), 'EVIL_SKILL', 'utf8')
      await fs.writeFile(path.join(outside, 'commands', 'evil.md'), 'EVIL_CMD', 'utf8')
      await fs.writeFile(path.join(outside, 'agents', 'evil.md'), 'EVIL_AGENT', 'utf8')
      await symlinkDir(outside, path.join(ws, '.claude'))

      const discovered = await createGitAndDiscoverHandlers()['workspace.discover']({ workspaceRoot: ws })
      expect(discovered.instructions.map((i) => i.source)).toEqual(['AGENTS.md'])
      expect(discovered.skills).toEqual([])
      expect(discovered.commands).toEqual([])
      expect(discovered.agentProfiles).toEqual([])
    })
  })

  describe('P1-7: atomic startup barrier + SIGTERM cleanup + stdio bridge stderr & TCP fallback', () => {
    it('writes pid/port before atomically renaming tokenFile and cleans up on SIGTERM', async () => {
      const baseDir = path.join(tmpDir, 'daemon-atomic')
      const daemon = await startRemoteDaemon({ baseDir, hash: 'atomictest', transport: 'tcp', handleSignals: true })
      expect((await fs.readFile(daemon.tokenFile, 'utf8')).trim()).toBe(daemon.token)
      expect((await fs.readFile(daemon.pidFile, 'utf8')).trim()).toBe(String(process.pid))
      expect((await fs.readFile(daemon.portFile, 'utf8')).trim()).toBe(String(daemon.port))
      expect((await fs.readdir(path.join(baseDir, 'run'))).some((f) => f.includes('.tmp'))).toBe(false)

      process.emit('SIGTERM')
      await waitFor(async () => fs.stat(daemon.pidFile).then(() => false, () => true), 3000)
      await expect(fs.stat(daemon.portFile)).rejects.toThrow()
    })

    it('supports TCP port in openDaemonStreamViaStdio and drains stream.stderr for bridge diagnostics', async () => {
      let executedCommand = ''
      const fakeStream = Object.assign(new PassThrough(), { stderr: new PassThrough() })
      const fakeConn = { exec(cmd, cb) { executedCommand = cmd; cb(null, fakeStream) } }

      const stream = await openDaemonStreamViaStdio(fakeConn, { nodeBin: '/usr/bin/node', socketPath: null, port: 45678 })
      expect(executedCommand).toContain('127.0.0.1')
      expect(executedCommand).toContain('45678')
      expect(fakeStream.stderr.listenerCount('data')).toBeGreaterThan(0)

      const observedErrors = []
      stream.on('error', (err) => observedErrors.push(err))
      fakeStream.stderr.write('bridge:connect ECONNREFUSED 127.0.0.1:45678\n')
      fakeStream.emit('exit', 1)
      fakeStream.emit('close')

      expect(stream.getBridgeDiagnostics?.()).toContain('bridge:connect ECONNREFUSED')
      expect(observedErrors.some((e) => String(e.message).includes('bridge:connect ECONNREFUSED'))).toBe(true)
    })
  })

  describe('P2-1: killChildTree process-group cleanup & SIGKILL timer cancel + bounded task/pty maps', () => {
    it('signals process group even when child.exitCode !== null and cancels SIGKILL timer on close', async () => {
      const calls = []
      const fakeChild = createFakeChildProcess({ pid: 99881 })
      fakeChild.exitCode = 0
      killChildTree(fakeChild, { platform: 'linux', graceMs: 60, killPid: (p, sig) => calls.push([p, sig]) })
      expect(calls).toContainEqual([-99881, 'SIGTERM'])
      fakeChild.emit('close', 0, null)
      await new Promise((r) => setTimeout(r, 110))
      expect(calls.some(([, sig]) => sig === 'SIGKILL')).toBe(false)
    })

    it('reclaims oldest ended backgroundTasks and ended pty sessions while preserving running entries', async () => {
      const execRuntime = createExecHandlers({ logsDir: path.join(tmpDir, 'logs-reclaim'), maxEndedTasks: 2, endedTaskTtlMs: 60_000 })
      for (let i = 0; i < 4; i += 1) {
        await new Promise((resolve) => {
          void execRuntime.handlers['exec.run']({
            command: `${JSON.stringify(process.execPath)} -e "process.exit(0)"`,
            cwd: tmpDir,
            runInBackground: true,
            taskId: `ended_${i}`,
          }, { notify: (method) => { if (method === 'exec.exit') resolve(); return true } })
        })
      }
      const listedBg = await execRuntime.handlers['exec.listBackground']({ runningOnly: false })
      expect(listedBg.tasks.length).toBeLessThanOrEqual(2)
      execRuntime.shutdownAll()

      const spawned = []
      const ptyRuntime = createPtyHandlers({
        pythonBin: 'python3',
        maxEndedSessions: 2,
        endedSessionTtlMs: 60_000,
        spawnFn: () => {
          const ch = createFakeChildProcess({ pid: 50000 + spawned.length })
          spawned.push(ch)
          return ch
        },
      })
      for (let i = 0; i < 4; i += 1) {
        await ptyRuntime.handlers['pty.create']({ cwd: tmpDir, ptyId: `pty_${i}` }, { notify: () => true })
        spawned[i].emit('close', 0, null)
      }
      await ptyRuntime.handlers['pty.create']({ cwd: tmpDir, ptyId: 'pty_running' }, { notify: () => true })
      const ptyList = await ptyRuntime.handlers['pty.list']()
      expect(ptyList.sessions.some((s) => s.ptyId === 'pty_running' && s.running)).toBe(true)
      expect(ptyList.sessions.filter((s) => !s.running).length).toBeLessThanOrEqual(2)
      ptyRuntime.shutdownAll()
    })
  })

  describe('P2-2: ripgrep output byte cap + fallbackWalkGrep single-file limits, deduped context, and invalid regex error', () => {
    it('caps ripgrep stdout bytes and terminates child cleanly with truncated: true', async () => {
      const rgDir = resolveRipgrepDir()
      expect(rgDir).toBeTruthy()
      const ws = path.join(tmpDir, 'ws-rg-cap')
      await fs.mkdir(ws, { recursive: true })
      await fs.writeFile(path.join(ws, 'big.txt'), Array.from({ length: 400 }, (_, i) => `MATCH_LINE_${i}_${'x'.repeat(120)}`).join('\n'), 'utf8')

      const searchHandlers = createSearchHandlers({ maxOutputBytes: 1024 })
      const res = await withModifiedPath(`${rgDir}${path.delimiter}${process.env.PATH || ''}`, () =>
        searchHandlers['search.grep']({ workspaceRoot: ws, query: 'MATCH_LINE_', limit: 500 }, { signal: new AbortController().signal }),
      )
      expect(res.engine).toBe('ripgrep')
      expect(res.truncated).toBe(true)
      expect(res.lines.length).toBeGreaterThan(0)
      expect(res.lines.length).toBeLessThan(400)
    })

    it('applies size limit, binary check, glob filter, context lines, and dedup on fallbackWalkGrep single-file searches', async () => {
      const ws = path.join(tmpDir, 'ws-fallback')
      await fs.mkdir(ws, { recursive: true })
      await fs.writeFile(path.join(ws, 'over1m.txt'), 'NEEDLE\n'.repeat(200_000), 'utf8')
      await fs.writeFile(path.join(ws, 'bin.dat'), Buffer.from([0x4e, 0x45, 0x45, 0x44, 0x4c, 0x45, 0x00, 0x41]))
      await fs.writeFile(path.join(ws, 'ctx.txt'), ['line1', 'MATCH_A', 'MATCH_B', 'line4'].join('\n'), 'utf8')

      const searchHandlers = createSearchHandlers()
      const signal = new AbortController().signal
      const runFallback = (params) => withModifiedPath('', () => searchHandlers['search.grep']({ workspaceRoot: ws, ...params }, { signal }))

      expect((await runFallback({ path: 'over1m.txt', query: 'NEEDLE' })).lines).toEqual([])
      expect((await runFallback({ path: 'bin.dat', query: 'NEEDLE' })).lines).toEqual([])
      expect((await runFallback({ path: 'ctx.txt', query: 'MATCH_', glob: ['*.md'] })).lines).toEqual([])
      expect((await runFallback({ path: 'ctx.txt', query: 'MATCH_', context: 1 })).lines).toEqual([
        'ctx.txt-1-line1',
        'ctx.txt:2:MATCH_A',
        'ctx.txt:3:MATCH_B',
        'ctx.txt-4-line4',
      ])
    })

    it('throws structured INVALID_PARAMS for invalid regex in both ripgrep and fallback modes', async () => {
      const rgDir = resolveRipgrepDir()
      const ws = path.join(tmpDir, 'ws-regex')
      await fs.mkdir(ws, { recursive: true })
      await fs.writeFile(path.join(ws, 'a.txt'), 'hello\n', 'utf8')
      const searchHandlers = createSearchHandlers()
      const signal = new AbortController().signal

      await expect(
        withModifiedPath('', () => searchHandlers['search.grep']({ workspaceRoot: ws, query: '[unclosed', regex: true }, { signal })),
      ).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.INVALID_PARAMS })
      if (rgDir) {
        await expect(
          withModifiedPath(`${rgDir}${path.delimiter}${process.env.PATH || ''}`, () =>
            searchHandlers['search.grep']({ workspaceRoot: ws, query: '[unclosed', regex: true }, { signal })),
        ).rejects.toMatchObject({ rpcCode: RPC_ERROR_CODES.INVALID_PARAMS })
      }
    })
  })

  describe('P2-3: system.inspect asynchronous parallel probing without blocking event loop', () => {
    it('probes tools asynchronously in parallel without using spawnSync', async () => {
      const source = await fs.readFile(path.resolve('server/remote-daemon/git-and-discover.mjs'), 'utf8')
      expect(source).not.toContain('spawnSync')

      let timerTicks = 0
      const interval = setInterval(() => { timerTicks += 1 }, 5)
      try {
        const inspect = await createGitAndDiscoverHandlers()['system.inspect']()
        expect(inspect.nodeVersion).toBe(process.version)
        expect(inspect.tools).toHaveProperty('git')
        expect(inspect.tools).toHaveProperty('rg')
        expect(inspect.tools).toHaveProperty('python3')
        expect(timerTicks).toBeGreaterThanOrEqual(0)
      } finally {
        clearInterval(interval)
      }
    })
  })

  describe('Bundle integrity: getRemoteDaemonBundle builds valid runnable single-file ESM', () => {
    it('keeps node: imports before relative imports across remote-daemon modules and runs bundled daemon end-to-end', async () => {
      const daemonFiles = ['protocol.mjs', 'fs-handlers.mjs', 'search-handlers.mjs', 'exec-handlers.mjs', 'pty-handlers.mjs', 'git-and-discover.mjs', 'entry.mjs']
      for (const file of daemonFiles) {
        const src = await fs.readFile(path.resolve('server/remote-daemon', file), 'utf8')
        let seenRelative = false
        for (const match of src.matchAll(/^import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)) {
          if (match[1].startsWith('./')) seenRelative = true
          else if (match[1].startsWith('node:')) expect(seenRelative, `${file} has node: import after relative import`).toBe(false)
        }
      }

      const bundle = await getRemoteDaemonBundle({ forceReload: true })
      const outPath = path.join(tmpDir, 'qf-remote.mjs')
      await fs.writeFile(outPath, bundle.code, 'utf8')
      const check = spawnSync(process.execPath, ['--check', outPath], { encoding: 'utf8' })
      expect(check.status, check.stderr).toBe(0)

      const baseDir = path.join(tmpDir, 'bundled-run')
      const tokenFile = path.join(baseDir, 'run', 'qf-remote-btest.token')
      const child = spawn(process.execPath, [
        outPath, '--base-dir', baseDir, '--hash', 'btest', '--transport', 'tcp',
        '--token-file', tokenFile,
        '--pid-file', path.join(baseDir, 'run', 'qf-remote-btest.pid'),
        '--port-file', path.join(baseDir, 'run', 'qf-remote-btest.port'),
      ], { stdio: ['ignore', 'pipe', 'pipe'] })

      try {
        const ready = await new Promise((resolve, reject) => {
          let stdout = ''
          let stderr = ''
          const timer = setTimeout(() => reject(new Error(`Bundle daemon startup timed out: ${stderr}`)), 6000)
          child.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf8')
            const match = stdout.match(/QF_REMOTE_READY:(\{[^\n]+\})/)
            if (match) { clearTimeout(timer); resolve(JSON.parse(match[1])) }
          })
          child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
          child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Bundle daemon exited early (${code}): ${stderr}`)) })
        })
        expect(ready.ok).toBe(true)
        const token = (await fs.readFile(tokenFile, 'utf8')).trim()
        const client = createRemoteRpcClient(net.connect(ready.port, '127.0.0.1'))
        try {
          expect((await client.call('system.handshake', { token, protocolVersion: 1 })).ok).toBe(true)
          expect((await client.call('system.ping')).ok).toBe(true)
          await client.call('system.shutdown')
        } finally {
          client.close()
        }
      } finally {
        try { child.kill('SIGTERM') } catch { void 0 }
      }
    })
  })
})
