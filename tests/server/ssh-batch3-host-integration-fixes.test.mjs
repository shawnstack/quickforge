import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setRuntimeInfo, clearRuntimeInfo } from '../../server/runtime-info.mjs'
import { runRemoteSshCommand } from '../../server/tools/run-command-remote.mjs'
import { createRemoteSshWorkspaceBackend } from '../../server/workspace-backend/remote-ssh-backend.mjs'
import { deliverBackgroundCommandNotification } from '../../server/agent-background-commands.mjs'
import { handleSshApi } from '../../server/routes/ssh.mjs'
import { handleProjectApi } from '../../server/routes/project.mjs'
import { sshConnectionManager } from '../../server/ssh/connection-manager.mjs'
import { listGitStatus, invalidateGitStatusInFlight, runWithGitBackend } from '../../server/routes/workspace-git-service.mjs'
import { resolveWorkspaceContext } from '../../server/worktree-service.mjs'
import { resolveSessionWorktree, resolveSessionCreationContext } from '../../server/session-lifecycle/runtime-init.mjs'
import { createRemotePtyAdapter } from '../../server/terminal/remote-pty-adapter.mjs'
import { openDaemonStream } from '../../server/ssh/runtime-bootstrap.mjs'
import { sshHostStore } from '../../server/ssh/host-store.mjs'
import * as projectConfigModule from '../../server/project-config.mjs'

function makeJsonReq(method, body) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : [])
  req.method = method
  req.headers = { 'content-type': 'application/json' }
  return req
}

function makeMockRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      res.statusCode = status
      res.headers = headers
    },
    end(chunk = '') {
      res.body += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      res.writableEnded = true
    },
  }
  return res
}

function createFakeConnectionManager(rpcCallImpl) {
  const notifListeners = new Set()
  const eventListeners = new Map()
  return {
    async ensureConnected() {
      return { rpc: { call: rpcCallImpl }, systemInfo: { homedir: '/home/dev' } }
    },
    onNotification(_hostId, listener) {
      notifListeners.add(listener)
      return () => { notifListeners.delete(listener) }
    },
    on(event, listener) {
      if (!eventListeners.has(event)) eventListeners.set(event, new Set())
      eventListeners.get(event).add(listener)
      return () => { eventListeners.get(event)?.delete(listener) }
    },
    emitNotification(method, payload) {
      for (const listener of [...notifListeners]) listener(method, payload)
    },
    notifCount: () => notifListeners.size,
    eventCount: (event) => eventListeners.get(event)?.size || 0,
  }
}

function createFakeRemoteWorktreeBackend(options = {}) {
  const hostId = options.hostId || 'host-wt'
  const workspaceRoot = options.workspaceRoot || '/srv/repo'
  const worktreesPorcelain = options.porcelain ?? [
    'worktree /srv/repo',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree /home/dev/.quickforge-server/worktrees/proj/wt-1',
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/feat/wt-1',
    '',
  ].join('\n')
  const existingPaths = new Set(options.existingPaths || ['/srv/repo', '/home/dev/.quickforge-server/worktrees/proj/wt-1'])

  const makeBackend = (root) => ({
    kind: 'ssh',
    isRemote: true,
    hostId,
    hostName: 'Remote WT Host',
    workspaceRoot: root,
    remotePath: root,
    pathStyle: 'posix',
    readOnly: false,
    disallowYolo: false,
    inspect: async () => ({ homedir: '/home/dev' }),
    async stat(targetPath) {
      if (!existingPaths.has(targetPath)) {
        const err = new Error(`ENOENT: ${targetPath}`)
        err.code = 'ENOENT'
        throw err
      }
      return { isFile: false, isDirectory: true, size: 0 }
    },
    async execGit(args) {
      if (args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return { code: 0, stdout: Buffer.from('true\n'), stderr: Buffer.alloc(0) }
      if (args[0] === 'worktree' && args[1] === 'list') return { code: 0, stdout: Buffer.from(worktreesPorcelain), stderr: Buffer.alloc(0) }
      if (args[0] === 'symbolic-ref') return { code: 0, stdout: Buffer.from('main\n'), stderr: Buffer.alloc(0) }
      if (args[0] === 'rev-list') return { code: 0, stdout: Buffer.from('0\t0\n'), stderr: Buffer.alloc(0) }
      return { code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
    },
    withWorkspaceRoot: (nextRoot) => makeBackend(nextRoot),
  })
  return makeBackend(workspaceRoot)
}

describe('Remote-SSH batch 3 host integration fixes', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    clearRuntimeInfo()
    delete process.env.QF_HOST_SECRET_TEST_LEAK
  })

  it('P0-1: forwardLocalApi=true uses whitelisted env without leaking host process.env or PATH', async () => {
    process.env.QF_HOST_SECRET_TEST_LEAK = 'host-top-secret-token'
    setRuntimeInfo({ host: '127.0.0.1', port: 4321 })
    let capturedEnv = null
    const context = {
      sessionId: 'sess-p0-1',
      project: { id: 'proj-p0-1', name: 'remote-proj' },
      workspaceRoot: '/srv/remote-app',
      isRemote: true,
      remote: { type: 'ssh', hostId: 'host-1', hostName: 'prod-box', forwardLocalApi: true },
      backend: {
        isRemote: true,
        async execCommand(params) {
          capturedEnv = params.env
          return { pid: 100, code: 0, signal: null, stdout: 'ok\n', stderr: '', durationMs: 5 }
        },
      },
    }

    await runRemoteSshCommand({ command: 'echo ok', description: 'env check', runInBackground: false, timeoutMs: 5000, idleTimeoutMs: 5000, context })

    expect(capturedEnv).toBeTruthy()
    expect(capturedEnv.QF_HOST_SECRET_TEST_LEAK).toBeUndefined()
    expect(capturedEnv.PATH).toBeUndefined()
    expect(capturedEnv.Path).toBeUndefined()
    expect(capturedEnv.QUICKFORGE_API_BASE).toBe('http://127.0.0.1:4321')
    expect(capturedEnv.QUICKFORGE_SESSION_ID).toBe('sess-p0-1')
    expect(capturedEnv.QUICKFORGE_PROJECT_ID).toBe('proj-p0-1')
    expect(capturedEnv.QUICKFORGE_WORKSPACE_ROOT).toBe('/srv/remote-app')
    expect(capturedEnv.QUICKFORGE_REMOTE_HOST).toBe('prod-box')
  })

  it('P0-6a: remote-ssh-backend pre-generates taskId, captures short-lived exec.exit before RPC resolves, and cleans up on RPC failure', async () => {
    let seenTaskId = null
    const manager = createFakeConnectionManager(async (method, params) => {
      if (method === 'exec.run') {
        seenTaskId = params.taskId
        manager.emitNotification('exec.output', { taskId: params.taskId, stream: 'stdout', data: 'fast-output\n', offset: 12 })
        manager.emitNotification('exec.exit', { taskId: params.taskId, code: 0, signal: null, aborted: false, durationMs: 3 })
        return { taskId: params.taskId, pid: 777, running: true }
      }
      return {}
    })
    const backend = createRemoteSshWorkspaceBackend({ hostId: 'host-bg-1', remotePath: '/srv/app', connectionManager: manager })
    const outputs = []
    const exits = []

    await backend.execCommand({ command: 'echo fast', cwd: '/srv/app', runInBackground: true }, {
      onOutput: (stream, text) => outputs.push({ stream, text }),
      onExit: (info) => exits.push(info),
    })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(typeof seenTaskId).toBe('string')
    expect(seenTaskId.length).toBeGreaterThan(0)
    expect(outputs).toEqual([{ stream: 'stdout', text: 'fast-output\n' }])
    expect(exits).toHaveLength(1)
    expect(exits[0].code).toBe(0)
    expect(manager.notifCount()).toBe(0)
    expect(manager.eventCount('reconnected')).toBe(0)

    const failingManager = createFakeConnectionManager(async () => { throw new Error('RPC_DISCONNECTED') })
    const failingBackend = createRemoteSshWorkspaceBackend({ hostId: 'host-bg-2', remotePath: '/srv/app', connectionManager: failingManager })
    await expect(failingBackend.execCommand({ command: 'echo fail', cwd: '/srv/app', runInBackground: true }, {})).rejects.toThrow('RPC_DISCONNECTED')
    expect(failingManager.notifCount()).toBe(0)
    expect(failingManager.eventCount('reconnected')).toBe(0)
  })

  it('P0-6b: runRemoteSshCommand emits start/exit contract compatible with deliverBackgroundCommandNotification and aborted status', async () => {
    const notifications = []
    let capturedCallbacks = null
    const baseContext = {
      sessionId: 'sess-bg-contract',
      project: { id: 'proj-bg', name: 'bg-proj' },
      workspaceRoot: '/srv/bg',
      isRemote: true,
      remote: { type: 'ssh', hostId: 'host-bg', hostName: 'bg-host', forwardLocalApi: false },
    }
    const startRes = await runRemoteSshCommand({
      command: 'sleep 1 && echo done',
      description: 'bg contract test',
      runInBackground: true,
      timeoutMs: null,
      idleTimeoutMs: null,
      context: {
        ...baseContext,
        backend: {
          isRemote: true,
          async execCommand(params, callbacks) {
            capturedCallbacks = callbacks
            return { taskId: params.taskId, pid: 9090, running: true, stop: async () => ({ stopped: true }), detach: () => {} }
          },
        },
      },
      runtime: { toolCallId: 'call-bg-1', onBackgroundExit: (payload) => notifications.push(payload) },
    })

    expect(startRes.details.running).toBe(true)
    expect(notifications).toHaveLength(1)
    expect(notifications[0].phase).toBe('start')
    expect(Array.isArray(notifications[0].tasks)).toBe(true)

    capturedCallbacks.onOutput('stdout', 'hello from remote\n')
    capturedCallbacks.onExit({ code: 0, signal: null, aborted: false, durationMs: 55 })
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(notifications).toHaveLength(2)
    const exitNotice = notifications[1]
    expect(exitNotice.phase).toBe('exit')
    expect(exitNotice.text).toMatch(/^<task-notification>/)
    expect(exitNotice.result.content).toContain('hello from remote')
    expect(exitNotice.result.details.running).toBe(false)
    expect(exitNotice.result.details.background).toBe(false)
    expect(exitNotice.details.status).toBe('completed')

    const prompted = []
    const emittedEvents = []
    const eventBus = new EventEmitter()
    eventBus.on('agent_event', (evt) => emittedEvents.push(evt))
    const fakeSession = {
      sessionId: 'sess-bg-contract',
      eventBus,
      subscribers: new Set(),
      agent: {
        state: {
          isStreaming: false,
          messages: [{ role: 'toolResult', toolCallId: 'call-bg-1', content: [{ type: 'text', text: 'running' }], details: { running: true, background: true, toolCallId: 'call-bg-1' } }],
        },
        followUp: () => {},
        prompt: (msg) => { prompted.push(msg); return Promise.resolve() },
      },
    }

    deliverBackgroundCommandNotification(fakeSession, exitNotice)
    expect(fakeSession.agent.state.messages[0].details.running).toBe(false)
    expect(fakeSession.agent.state.messages[0].details.background).toBe(false)
    expect(emittedEvents.some((evt) => evt.type === 'background_commands')).toBe(true)
    expect(emittedEvents.some((evt) => evt.type === 'task-notification' && evt.status === 'completed')).toBe(true)
    expect(prompted).toHaveLength(1)
    expect(prompted[0].content).toMatch(/^<task-notification>/)

    const abortedNotices = []
    let abortCallbacks = null
    await runRemoteSshCommand({
      command: 'sleep 99',
      description: 'bg abort test',
      runInBackground: true,
      timeoutMs: null,
      idleTimeoutMs: null,
      context: {
        ...baseContext,
        backend: {
          isRemote: true,
          async execCommand(params, callbacks) {
            abortCallbacks = callbacks
            return { taskId: params.taskId, pid: 9091, running: true, stop: async () => ({ stopped: true }) }
          },
        },
      },
      runtime: { toolCallId: 'call-bg-abort', onBackgroundExit: (payload) => abortedNotices.push(payload) },
    })
    abortCallbacks.onExit({ code: null, signal: 'SIGTERM', aborted: true, durationMs: 10 })
    await new Promise((resolve) => setTimeout(resolve, 40))
    const abortedExit = abortedNotices.find((item) => item.phase === 'exit')
    expect(abortedExit?.details.status).toBe('aborted')
    expect(abortedExit?.text).toContain('Status: aborted')
  })

  it('P0-8: POST /api/ssh/hosts/:id/connect honors forceReconnect=true', async () => {
    const spy = vi.spyOn(sshConnectionManager, 'ensureConnected').mockResolvedValue({
      systemInfo: { hostname: 'remote-1', homedir: '/home/dev' },
      daemonInfo: { hash: 'h', pid: 1, transport: 'uds', reused: false },
    })
    vi.spyOn(sshConnectionManager, 'getStatus').mockReturnValue({ state: 'connected' })

    const res = makeMockRes()
    await handleSshApi(makeJsonReq('POST', { forceReconnect: true }), res, new URL('http://127.0.0.1/api/ssh/hosts/host-1/connect'), { isLocalRequest: true })
    expect(res.statusCode).toBe(200)
    expect(spy).toHaveBeenCalledWith('host-1', expect.objectContaining({ forceReconnect: true }))
  })

  it('P1-1: rejects non-local LAN requests with 403 SSH_LOCAL_ONLY on SSH connect/test/disconnect/directories and project/ssh', async () => {
    const connectSpy = vi.spyOn(sshConnectionManager, 'ensureConnected').mockResolvedValue({})
    const disconnectSpy = vi.spyOn(sshConnectionManager, 'disconnect').mockResolvedValue()
    const sshEndpoints = [
      { method: 'POST', url: 'http://127.0.0.1/api/ssh/hosts/h1/connect', body: {} },
      { method: 'POST', url: 'http://127.0.0.1/api/ssh/hosts/h1/test', body: {} },
      { method: 'POST', url: 'http://127.0.0.1/api/ssh/hosts/h1/disconnect', body: {} },
      { method: 'GET', url: 'http://127.0.0.1/api/ssh/hosts/h1/directories', body: undefined },
    ]
    for (const ep of sshEndpoints) {
      await expect(
        handleSshApi(makeJsonReq(ep.method, ep.body), makeMockRes(), new URL(ep.url), { isLocalRequest: false }),
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'SSH_LOCAL_ONLY' })
    }
    await expect(
      handleProjectApi(makeJsonReq('POST', { hostId: 'h1', remotePath: '/srv/app' }), makeMockRes(), new URL('http://127.0.0.1/api/project/ssh'), { isLocalRequest: false }),
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'SSH_LOCAL_ONLY' })
    expect(connectSpy).not.toHaveBeenCalled()
    expect(disconnectSpy).not.toHaveBeenCalled()
  })

  it('P1-3: scopes inFlightGitStatus by remote hostId and counts remote untracked lines via backend without touching local fs', async () => {
    let releaseA
    let releaseB
    const gateA = new Promise((resolve) => { releaseA = resolve })
    const gateB = new Promise((resolve) => { releaseB = resolve })
    const makeGitBackend = (hostId, gate, statusOut) => ({
      isRemote: true,
      hostId,
      async execGit(args) {
        if (args[0] === 'status') {
          await gate
          return { code: 0, stdout: Buffer.from(statusOut, 'utf8'), stderr: Buffer.alloc(0) }
        }
        return { code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
      },
    })
    const backendA = makeGitBackend('host-a', gateA, '## main\0?? only-on-a.txt\0')
    const backendB = makeGitBackend('host-b', gateB, '## dev\0?? only-on-b.txt\0')
    const ctxA = { workspaceRoot: '/srv/app', isRemote: true, remote: { hostId: 'host-a' }, backend: backendA }
    const ctxB = { workspaceRoot: '/srv/app', isRemote: true, remote: { hostId: 'host-b' }, backend: backendB }

    const promiseA = runWithGitBackend(backendA, () => listGitStatus(ctxA, { includeFileStats: false }))
    const promiseB = runWithGitBackend(backendB, () => listGitStatus(ctxB, { includeFileStats: false }))
    invalidateGitStatusInFlight(ctxA)
    const promiseBJoined = runWithGitBackend(backendB, () => listGitStatus(ctxB, { includeFileStats: false }))
    releaseA()
    releaseB()

    const [resA, resB, resBJoined] = await Promise.all([promiseA, promiseB, promiseBJoined])
    expect(resA.branch).toBe('main')
    expect(resA.files.map((f) => f.path)).toEqual(['only-on-a.txt'])
    expect(resB.branch).toBe('dev')
    expect(resB.files.map((f) => f.path)).toEqual(['only-on-b.txt'])
    expect(resBJoined.files.map((f) => f.path)).toEqual(['only-on-b.txt'])

    const fsStatSpy = vi.spyOn(fs, 'stat')
    const fsOpenSpy = vi.spyOn(fs, 'open')
    const remoteStatCalls = []
    const remoteReadCalls = []
    const remoteBackendWithFs = {
      isRemote: true,
      hostId: 'host-line-count',
      async execGit(args) {
        if (args[0] === 'status') return { code: 0, stdout: Buffer.from('## main\0?? new-remote.txt\0', 'utf8'), stderr: Buffer.alloc(0) }
        return { code: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
      },
      assertSafePath: async (target) => ({ realPath: target }),
      stat: async (target) => { remoteStatCalls.push(target); return { isFile: true, size: 15 } },
      readFile: async (target) => { remoteReadCalls.push(target); return { content: 'line1\nline2\nline3\n' } },
    }
    const ctxWithStats = { workspaceRoot: '/srv/line-count', isRemote: true, pathStyle: 'posix', remote: { hostId: 'host-line-count' }, backend: remoteBackendWithFs }
    const statsResult = await runWithGitBackend(remoteBackendWithFs, () => listGitStatus(ctxWithStats, { includeFileStats: true }))

    expect(fsStatSpy).not.toHaveBeenCalled()
    expect(fsOpenSpy).not.toHaveBeenCalled()
    expect(remoteStatCalls).toEqual(['/srv/line-count/new-remote.txt'])
    expect(remoteReadCalls).toEqual(['/srv/line-count/new-remote.txt'])
    expect(statsResult.files[0].additions).toBe(3)
    expect(statsResult.files[0].deletions).toBe(0)
  })

  it('P1-4: resolves and validates remote SSH Git worktrees in resolveWorkspaceContext and session creation', async () => {
    const wtPath = '/home/dev/.quickforge-server/worktrees/proj/wt-1'
    const remoteBaseContext = {
      project: { id: 'proj-remote-wt', name: 'remote-repo', path: '/srv/repo', remote: { type: 'ssh', hostId: 'host-wt', remotePath: '/srv/repo' } },
      workspaceRoot: '/srv/repo',
      mainWorkspaceRoot: '/srv/repo',
      isRemote: true,
      pathStyle: 'posix',
      remote: { type: 'ssh', hostId: 'host-wt', hostName: 'Remote WT Host', remotePath: '/srv/repo' },
      executionTarget: { type: 'ssh', hostId: 'host-wt', remotePath: '/srv/repo' },
      backend: createFakeRemoteWorktreeBackend(),
    }

    vi.spyOn(projectConfigModule, 'projectContextFromId').mockResolvedValue(remoteBaseContext)
    const validResolved = await resolveWorkspaceContext('proj-remote-wt', wtPath)
    expect(validResolved.workspaceRoot).toBe(wtPath)
    expect(validResolved.mainWorkspaceRoot).toBe('/srv/repo')
    expect(validResolved.isWorktree).toBe(true)
    expect(validResolved.worktreeBranch).toBe('feat/wt-1')
    expect(validResolved.backend.workspaceRoot).toBe(wtPath)

    await expect(resolveWorkspaceContext('proj-remote-wt', '/etc/passwd')).rejects.toMatchObject({ statusCode: 403, errorCode: 'INVALID_WORKTREE_PATH' })

    vi.spyOn(projectConfigModule, 'projectContextFromId').mockResolvedValue({ ...remoteBaseContext, backend: createFakeRemoteWorktreeBackend({ existingPaths: ['/srv/repo'] }) })
    await expect(resolveWorkspaceContext('proj-remote-wt', wtPath)).rejects.toMatchObject({ statusCode: 404, errorCode: 'WORKTREE_MISSING' })

    const attached = await resolveSessionWorktree(remoteBaseContext, { mode: 'attach', path: wtPath })
    expect(attached.worktree?.path).toBe(wtPath)
    expect(attached.worktree?.status).toBe('active')
    expect(attached.projectContext.workspaceRoot).toBe(wtPath)
    expect(attached.projectContext.backend.workspaceRoot).toBe(wtPath)

    await expect(resolveSessionWorktree(remoteBaseContext, { mode: 'attach', path: '/tmp/outside-worktree' })).rejects.toMatchObject({ statusCode: 403, errorCode: 'INVALID_WORKTREE_PATH' })

    vi.spyOn(projectConfigModule, 'projectContextFromId').mockResolvedValue(remoteBaseContext)
    vi.spyOn(projectConfigModule, 'readProjectConfig').mockResolvedValue({ projects: [], globalSkills: [] })
    vi.spyOn(sshHostStore, 'getHost').mockResolvedValue({ id: 'host-wt', name: 'Remote WT Host', host: '10.0.0.10', port: 22, username: 'dev' })

    const createdCtx = await resolveSessionCreationContext({
      sessionId: 'sess-remote-wt',
      scope: 'project',
      projectId: 'proj-remote-wt',
      worktree: { mode: 'attach', path: wtPath },
      systemPrompt: 'test-prompt',
      model: { id: 'test-model', provider: 'test' },
    })
    expect(createdCtx.resolvedWorktree?.path).toBe(wtPath)
    expect(createdCtx.projectContext.workspaceRoot).toBe(wtPath)
    expect(createdCtx.projectContext.backend.workspaceRoot).toBe(wtPath)
  })

  it('P2-5: remote-pty-adapter pre-subscribes before createPty to preserve initial banner, cleans up on error, and handles rawStream error', async () => {
    const notifListeners = new Set()
    let receivedPtyId = null
    const adapter = await createRemotePtyAdapter({
      hostId: 'host-pty',
      workspaceRoot: '/srv/app',
      onNotification: (fn) => { notifListeners.add(fn); return () => notifListeners.delete(fn) },
      onConnectionEvent: () => () => {},
      async createPty(opts) {
        receivedPtyId = opts.ptyId
        for (const fn of [...notifListeners]) fn('pty.data', { ptyId: opts.ptyId, seq: 1, data: 'INITIAL BANNER\r\n' })
        return { ptyId: opts.ptyId, shell: '/bin/bash' }
      },
      writePty: async () => {},
      resizePty: async () => {},
      killPty: async () => {},
    }, { cwd: '/srv/app' })

    const chunks = []
    adapter.onData((data) => chunks.push(data))
    expect(typeof receivedPtyId).toBe('string')
    expect(receivedPtyId.length).toBeGreaterThan(0)
    expect(chunks).toEqual(['INITIAL BANNER\r\n'])
    adapter.kill()
    expect(notifListeners.size).toBe(0)

    const failingListeners = new Set()
    await expect(createRemotePtyAdapter({
      hostId: 'host-pty-fail',
      workspaceRoot: '/srv/app',
      onNotification: (fn) => { failingListeners.add(fn); return () => failingListeners.delete(fn) },
      onConnectionEvent: () => () => {},
      createPty: async () => { throw new Error('PTY_SPAWN_FAILED') },
    }, { cwd: '/srv/app' })).rejects.toThrow('PTY_SPAWN_FAILED')
    expect(failingListeners.size).toBe(0)

    const rawStream = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), write: () => {}, end: () => {}, close: () => {} })
    const fallbackAdapter = await createRemotePtyAdapter({
      hostId: 'host-pty-raw',
      workspaceRoot: '/srv/app',
      onNotification: () => () => {},
      onConnectionEvent: () => () => {},
      createPty: async () => ({ fallbackToSshShell: true, shell: '/bin/sh' }),
      openRawShell: async () => rawStream,
    }, { cwd: '/srv/app' })

    const exitEvents = []
    fallbackAdapter.onExit((evt) => exitEvents.push(evt))
    expect(() => rawStream.emit('error', new Error('SSH stream reset'))).not.toThrow()
    expect(exitEvents).toHaveLength(1)
  })

  it('Batch-2 synergy: openDaemonStream falls back to stdio TCP bridge when forwardOut fails on TCP-only daemon', async () => {
    let executedCmd = null
    const fakeBridgeStream = Object.assign(new EventEmitter(), { stderr: new EventEmitter() })
    const conn = {
      forwardOut: (_sIp, _sPort, _dIp, _dPort, cb) => cb(new Error('Administratively prohibited')),
      exec: (command, cb) => { executedCmd = command; cb(null, fakeBridgeStream) },
    }
    const stream = await openDaemonStream(conn, { transport: 'tcp', socketPath: null, port: 45123, nodeBin: '/usr/local/bin/node' })
    expect(stream).toBe(fakeBridgeStream)
    expect(executedCmd).toContain('net.connect(Number(process.argv[1]),"127.0.0.1")')
    expect(executedCmd).toContain('45123')
  })
})
