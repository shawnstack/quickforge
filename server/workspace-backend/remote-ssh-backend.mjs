import { randomUUID } from 'node:crypto'
import { sshConnectionManager } from '../ssh/connection-manager.mjs'
import { MANAGED_NODE_VERSION } from '../ssh/runtime-bootstrap.mjs'
import { getPathOps, normalizePosixPath } from './path-ops.mjs'

const GIT_READONLY_SUBCOMMANDS = new Set([
  'status',
  'diff',
  'log',
  'show',
  'rev-parse',
  'rev-list',
  'branch',
  'show-ref',
  'ls-files',
  'symbolic-ref',
  'for-each-ref',
  'cat-file',
  'check-ignore',
  'merge-base',
  'remote',
  'config',
])

function createReadOnlyError(action) {
  const err = new Error(`Remote SSH host is configured as read-only; "${action}" is blocked.`)
  err.statusCode = 403
  err.errorCode = 'SSH_HOST_READ_ONLY'
  return err
}

/** Ask the remote daemon to prepend the QuickForge-managed Node runtime to PATH, so `node` works even when not installed system-wide. */
function buildRemotePathEnv() {
  return {
    QUICKFORGE_REMOTE_PATH_PREPEND: `$HOME/.quickforge-server/runtime/node-${MANAGED_NODE_VERSION}/bin`,
  }
}

function isGitWriteCommand(args) {
  const list = Array.isArray(args) ? args.map(String) : []
  const sub = list.find((token) => !token.startsWith('-'))
  if (!sub) return false
  if (sub === 'worktree') {
    const action = list[list.indexOf(sub) + 1]
    return action !== 'list'
  }
  if (sub === 'branch') {
    return list.some((t) => ['-d', '-D', '-m', '-M', '-c', '-C', '--delete', '--move', '--copy'].includes(t))
      || (list.length > 1 && !list.some((t) => t.startsWith('-')))
  }
  if (sub === 'config') {
    return !list.some((t) => ['--get', '--get-all', '--list', '-l'].includes(t))
  }
  if (sub === 'remote') {
    return list.some((t) => ['add', 'remove', 'rm', 'rename', 'set-url'].includes(t))
  }
  return !GIT_READONLY_SUBCOMMANDS.has(sub)
}

/** Create a RemoteSshWorkspaceBackend forwarding all workspace operations to qf-remote over SSH. */
export function createRemoteSshWorkspaceBackend(options = {}) {
  const hostId = String(options.hostId || '')
  const workspaceRoot = normalizePosixPath(options.remotePath || '/')
  const connectionManager = options.connectionManager || sshConnectionManager
  const hostProfile = options.hostProfile || null
  const readOnly = Boolean(hostProfile?.readOnly ?? options.readOnly)
  const disallowYolo = Boolean(hostProfile?.disallowYolo ?? options.disallowYolo)
  const pathOps = getPathOps('posix')

  const getRpc = async () => {
    const connected = await connectionManager.ensureConnected(hostId)
    return connected
  }

  const assertWritable = (action) => {
    if (readOnly) throw createReadOnlyError(action)
  }

  return {
    kind: 'ssh',
    isRemote: true,
    hostId,
    hostName: hostProfile?.name || hostId,
    workspaceRoot,
    remotePath: workspaceRoot,
    pathStyle: 'posix',
    pathOps,
    readOnly,
    disallowYolo,

    async ensureConnected() {
      return getRpc()
    },

    async inspect() {
      const { systemInfo, rpc } = await getRpc()
      if (systemInfo) return systemInfo
      return rpc.call('system.inspect', {})
    },

    async assertSafePath(inputPath, opts = {}) {
      const { rpc } = await getRpc()
      return rpc.call('fs.assertSafePath', {
        workspaceRoot,
        path: inputPath ?? '.',
        forWrite: opts.forWrite === true,
        allowSensitive: opts.allowSensitive === true,
        ignoreMissing: opts.ignoreMissing === true,
      }, { signal: opts.signal })
    },

    async stat(inputPath, opts = {}) {
      const { rpc } = await getRpc()
      return rpc.call('fs.stat', {
        workspaceRoot: opts.unscoped ? undefined : workspaceRoot,
        path: inputPath ?? '.',
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async lstat(inputPath, opts = {}) {
      const { rpc } = await getRpc()
      return rpc.call('fs.lstat', {
        workspaceRoot,
        path: inputPath ?? '.',
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async realpath(inputPath, opts = {}) {
      const { rpc } = await getRpc()
      const res = await rpc.call('fs.realpath', {
        workspaceRoot: opts.unscoped ? undefined : workspaceRoot,
        path: inputPath ?? '.',
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
      return res.path
    },

    async readdir(inputPath, opts = {}) {
      const { rpc } = await getRpc()
      return rpc.call('fs.readdir', {
        workspaceRoot: opts.unscoped ? undefined : workspaceRoot,
        path: inputPath ?? '.',
        allowSensitive: opts.allowSensitive === true,
        withStats: opts.withStats === true,
        limit: opts.limit,
        offset: opts.offset,
      }, { signal: opts.signal })
    },

    async readFile(inputPath, opts = {}) {
      const { rpc } = await getRpc()
      const encoding = opts.encoding === 'base64' ? 'base64' : 'utf8'
      const res = await rpc.call('fs.readFile', {
        workspaceRoot,
        path: inputPath,
        encoding,
        maxBytes: opts.maxBytes,
        allowSensitive: opts.allowSensitive === true,
        strictUtf8: opts.strictUtf8 === true,
      }, { signal: opts.signal })
      return {
        ...res,
        buffer: Buffer.from(res.content, encoding),
      }
    },

    async writeFile(inputPath, content, opts = {}) {
      assertWritable('write_file')
      const { rpc } = await getRpc()
      const isBuf = Buffer.isBuffer(content)
      const encoding = isBuf ? 'base64' : (opts.encoding === 'base64' ? 'base64' : 'utf8')
      const encoded = isBuf ? content.toString('base64') : String(content ?? '')
      return rpc.call('fs.writeFile', {
        workspaceRoot,
        path: inputPath,
        content: encoded,
        encoding,
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async editFile(inputPath, oldText, newText, opts = {}) {
      assertWritable('edit_file')
      const { rpc } = await getRpc()
      return rpc.call('fs.editFile', {
        workspaceRoot,
        path: inputPath,
        oldText,
        newText,
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async mkdir(inputPath, opts = {}) {
      assertWritable('mkdir')
      const { rpc } = await getRpc()
      return rpc.call('fs.mkdir', {
        workspaceRoot: opts.unscoped ? undefined : workspaceRoot,
        path: inputPath,
        recursive: opts.recursive !== false,
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async rm(inputPath, opts = {}) {
      assertWritable('rm')
      const { rpc } = await getRpc()
      return rpc.call('fs.rm', {
        workspaceRoot,
        path: inputPath,
        recursive: opts.recursive === true,
        force: opts.force === true,
        allowSensitive: opts.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async grep(params, opts = {}) {
      const { rpc } = await getRpc()
      return rpc.call('search.grep', {
        workspaceRoot,
        query: params.query,
        path: params.path || '.',
        regex: params.regex === true,
        caseSensitive: params.caseSensitive === true,
        limit: params.limit,
        glob: params.glob,
        context: params.context,
        beforeContext: params.beforeContext,
        afterContext: params.afterContext,
        filesWithMatches: params.filesWithMatches === true,
        respectGitIgnore: params.respectGitIgnore === true,
      }, { signal: opts.signal, timeoutMs: 90_000 })
    },

    async searchFiles(params, opts = {}) {
      const { rpc } = await getRpc()
      return rpc.call('search.files', {
        workspaceRoot,
        query: params.query || '',
        limit: params.limit,
        allowSensitive: params.allowSensitive === true,
      }, { signal: opts.signal })
    },

    async execCommand(params, callbacks = {}) {
      const { rpc } = await getRpc()
      const cwd = params.cwd || workspaceRoot
      const env = { ...buildRemotePathEnv(), ...(params.env || {}) }
      if (params.runInBackground === true) {
        const requestedTaskId = params.taskId || `rtask_${randomUUID().slice(0, 12)}`
        let activeTaskId = requestedTaskId
        let lastOffset = 0
        let rpcResolved = false
        let exited = false
        let detached = false
        let cleanedUp = false
        const bufferedOutputs = []
        let bufferedExit = null
        let offNotif = () => {}
        let offReconn = () => {}

        const cleanup = () => {
          if (cleanedUp) return
          cleanedUp = true
          offNotif()
          offReconn()
        }

        const deliverExit = (payload) => {
          if (exited) return
          exited = true
          cleanup()
          callbacks.onExit?.(payload)
        }

        offNotif = connectionManager.onNotification(hostId, (method, payload) => {
          if (payload?.taskId !== activeTaskId) return
          if (method === 'exec.output') {
            if (typeof payload.offset === 'number') lastOffset = payload.offset
            if (!rpcResolved) {
              bufferedOutputs.push({ stream: payload.stream, data: payload.data })
              return
            }
            callbacks.onOutput?.(payload.stream, payload.data)
          } else if (method === 'exec.exit') {
            if (!rpcResolved) {
              bufferedExit = payload
              cleanup()
              return
            }
            deliverExit(payload)
          }
        })

        offReconn = connectionManager.on('reconnected', ({ hostId: reconnectedId, rpc: nextRpc }) => {
          if (reconnectedId !== hostId || !rpcResolved || exited || detached) return
          void nextRpc.call('exec.attachBackground', { taskId: activeTaskId, fromOffset: lastOffset }).then((snap) => {
            if (exited || detached) return
            if (snap.missedOutput) {
              callbacks.onOutput?.('stdout', snap.missedOutput)
            }
            if (typeof snap.offset === 'number') lastOffset = snap.offset
            if (!snap.running) {
              deliverExit({
                taskId: activeTaskId,
                code: snap.code,
                signal: snap.signal,
                aborted: Boolean(snap.aborted),
                durationMs: 0,
              })
            }
          }).catch(() => {})
        })

        let started
        try {
          started = await rpc.call('exec.run', {
            command: params.command,
            cwd,
            description: params.description,
            sessionId: params.sessionId,
            taskId: requestedTaskId,
            env,
            runInBackground: true,
          })
        } catch (error) {
          cleanup()
          throw error
        }

        if (started?.taskId) {
          activeTaskId = started.taskId
        }
        rpcResolved = true

        while (bufferedOutputs.length > 0) {
          const item = bufferedOutputs.shift()
          callbacks.onOutput?.(item.stream, item.data)
        }
        if (bufferedExit) {
          const pendingExit = bufferedExit
          queueMicrotask(() => {
            if (!detached) deliverExit(pendingExit)
          })
        }

        return {
          ...started,
          taskId: activeTaskId,
          stop: () => this.stopBackgroundTask(activeTaskId),
          detach: () => {
            detached = true
            cleanup()
          },
        }
      }

      const runId = params.runId || `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const offNotif = connectionManager.onNotification(hostId, (method, payload) => {
        if (method === 'exec.output' && payload?.runId === runId) {
          callbacks.onOutput?.(payload.stream, payload.data)
        }
      })
      try {
        const timeoutMs = params.timeoutMs ? params.timeoutMs + 15_000 : 0
        return await rpc.call('exec.run', {
          runId,
          command: params.command,
          cwd,
          description: params.description,
          timeoutMs: params.timeoutMs,
          idleTimeoutMs: params.idleTimeoutMs,
          env,
          runInBackground: false,
        }, { signal: callbacks.signal, timeoutMs })
      } finally {
        offNotif()
      }
    },

    async listBackgroundTasks(sessionId) {
      const { rpc } = await getRpc()
      const res = await rpc.call('exec.listBackground', { sessionId, runningOnly: true })
      return res.tasks || []
    },

    async stopBackgroundTask(taskId) {
      const { rpc } = await getRpc()
      return rpc.call('exec.stopBackground', { taskId })
    },

    async execGit(args, opts = {}) {
      if (readOnly && isGitWriteCommand(args)) {
        throw createReadOnlyError(`git ${args[0] || ''}`)
      }
      const { rpc } = await getRpc()
      const res = await rpc.call('git.exec', {
        args,
        cwd: opts.cwd || workspaceRoot,
        allowFailure: opts.allowFailure === true,
        timeoutMs: opts.timeoutMs,
        maxOutputBytes: opts.maxOutputBytes,
      }, { signal: opts.signal, timeoutMs: (opts.timeoutMs || 120_000) + 10_000 })
      return {
        code: res.code,
        stdout: Buffer.from(res.stdoutBase64 || '', 'base64'),
        stderr: Buffer.from(res.stderr || '', 'utf8'),
        errorCode: res.errorCode,
      }
    },

    async discoverWorkspace() {
      const { rpc } = await getRpc()
      return rpc.call('workspace.discover', { workspaceRoot })
    },

    async createPty(ptyOptions = {}) {
      const { rpc } = await getRpc()
      return rpc.call('pty.create', {
        ptyId: ptyOptions.ptyId,
        cwd: ptyOptions.cwd || workspaceRoot,
        cols: ptyOptions.cols || 120,
        rows: ptyOptions.rows || 30,
        shell: ptyOptions.shell,
      })
    },

    async writePty(ptyId, data) {
      const { rpc } = await getRpc()
      return rpc.call('pty.write', { ptyId, data })
    },

    async resizePty(ptyId, cols, rows) {
      const { rpc } = await getRpc()
      return rpc.call('pty.resize', { ptyId, cols, rows })
    },

    async attachPty(ptyId, fromSeq = 0) {
      const { rpc } = await getRpc()
      return rpc.call('pty.attach', { ptyId, fromSeq })
    },

    async killPty(ptyId) {
      const { rpc } = await getRpc()
      return rpc.call('pty.kill', { ptyId })
    },

    async openRawShell(ptyOptions = {}) {
      return connectionManager.openRawShell(hostId, ptyOptions)
    },

    onNotification(listener) {
      return connectionManager.onNotification(hostId, listener)
    },

    onConnectionEvent(event, listener) {
      return connectionManager.on(event, listener)
    },

    withWorkspaceRoot(nextRemotePath) {
      return createRemoteSshWorkspaceBackend({
        hostId,
        remotePath: nextRemotePath,
        connectionManager,
        hostProfile,
        readOnly,
        disallowYolo,
      })
    },
  }
}
