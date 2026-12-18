import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import ssh2 from 'ssh2'
import { createSshSecretStore } from '../../server/ssh/secret-store.mjs'
import { createSshHostStore } from '../../server/ssh/host-store.mjs'
import { createSshConnectionManager } from '../../server/ssh/connection-manager.mjs'
import { createRemoteSshWorkspaceBackend } from '../../server/workspace-backend/remote-ssh-backend.mjs'
import { toolReadFile, toolGrepFiles } from '../../server/tools/file-search.mjs'
import { toolWriteFile, toolEditFile } from '../../server/tools/file-write.mjs'
import { toolRunCommand } from '../../server/tools/run-command.mjs'
import { getSessionTurnRollbackPreview, rollbackSessionTurn } from '../../server/session-file-backups.mjs'
import { runWithGitBackend, listGitStatus } from '../../server/routes/workspace-git-service.mjs'
import { listWorkspaceChildren, searchWorkspace } from '../../server/routes/workspace-browser-service.mjs'
import { readWorkspaceTextFile } from '../../server/routes/workspace-file-service.mjs'
import {
  listRemoteGitWorktrees,
  createRemoteGitWorktree,
  inspectRemoteWorktreeSafety,
  removeRemoteGitWorktree,
} from '../../server/ssh/remote-worktree.mjs'

function generateTestRsaKey() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey
}

function createFakeSshTestServer({ hostKeyPem, remoteHomeDir, expectedPassword }) {
  const activeDaemons = []
  let connectionCount = 0
  let execProbeCount = 0
  let daemonState = null

  const server = new ssh2.Server({ hostKeys: [hostKeyPem] }, (client) => {
    connectionCount += 1
    client.on('error', () => {})
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === expectedPassword) {
        ctx.accept()
      } else {
        ctx.reject()
      }
    })

    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()

        session.on('sftp', (acceptSftp) => {
          const sftp = acceptSftp()
          const handles = new Map()
          let nextHandle = 1

          const toReal = (p) => {
            const cleaned = String(p || '').replace(/^\/+/, '')
            if (path.isAbsolute(p) && fsSyncExistsParent(p, remoteHomeDir)) return p
            return path.resolve(remoteHomeDir, cleaned)
          }

          sftp.on('OPEN', (reqid, filename, flags) => {
            const full = toReal(filename)
            const writing = Boolean(flags & ssh2.utils.sftp.OPEN_MODE.WRITE)
            void (async () => {
              try {
                if (writing) await fs.mkdir(path.dirname(full), { recursive: true })
                const id = Buffer.from(String(nextHandle++))
                const content = writing ? Buffer.alloc(0) : await fs.readFile(full)
                handles.set(id.toString('utf8'), { full, writing, chunks: [], content })
                sftp.handle(reqid, id)
              } catch {
                sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.NO_SUCH_FILE)
              }
            })()
          })

          sftp.on('WRITE', (reqid, handle, offset, data) => {
            const entry = handles.get(handle.toString('utf8'))
            if (!entry) {
              sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.FAILURE)
              return
            }
            entry.chunks.push({ offset, data: Buffer.from(data) })
            sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.OK)
          })

          sftp.on('FSTAT', (reqid, handle) => {
            const entry = handles.get(handle.toString('utf8'))
            if (!entry) {
              sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.FAILURE)
              return
            }
            sftp.attrs(reqid, {
              mode: 0o100600,
              uid: 0,
              gid: 0,
              size: entry.content.length,
              atime: Math.floor(Date.now() / 1000),
              mtime: Math.floor(Date.now() / 1000),
            })
          })

          sftp.on('READ', (reqid, handle, offset, length) => {
            const entry = handles.get(handle.toString('utf8'))
            if (!entry) {
              sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.FAILURE)
              return
            }
            if (offset >= entry.content.length) {
              sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.EOF)
              return
            }
            const slice = entry.content.subarray(offset, offset + length)
            sftp.data(reqid, slice)
          })

          sftp.on('CLOSE', (reqid, handle) => {
            const key = handle.toString('utf8')
            const entry = handles.get(key)
            handles.delete(key)
            void (async () => {
              if (entry?.writing) {
                entry.chunks.sort((a, b) => a.offset - b.offset)
                const merged = Buffer.concat(entry.chunks.map((c) => c.data))
                await fs.writeFile(entry.full, merged)
              }
              sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.OK)
            })()
          })

          sftp.on('RENAME', (reqid, oldPath, newPath) => {
            void fs.rename(toReal(oldPath), toReal(newPath))
              .then(() => sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.OK))
              .catch(() => sftp.status(reqid, ssh2.utils.sftp.STATUS_CODE.FAILURE))
          })
        })

        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          const cmd = info.command || ''

          void (async () => {
            if (cmd.includes('UNAME_S=') && cmd.includes('NODE_BIN=')) {
              execProbeCount += 1
              const hashMatch = cmd.match(/HASH='([^']+)'/)
              const hash = hashMatch ? hashMatch[1] : 'dev'
              const bundlePath = path.join(remoteHomeDir, '.quickforge-server', 'bin', hash, 'qf-remote.mjs')
              const hasBundle = await fs.stat(bundlePath).then(() => '1').catch(() => '0')
              const running = daemonState && daemonState.hash === hash && daemonState.alive ? '1' : '0'
              const out = [
                `HOME=${remoteHomeDir.replace(/\\/g, '/')}`,
                'UNAME_S=Linux',
                'UNAME_M=x86_64',
                `NODE_BIN=${process.execPath.replace(/\\/g, '/')}`,
                `NODE_VER=${process.version}`,
                `RUNNING=${running}`,
                `PID=${running === '1' ? daemonState.pid : ''}`,
                `PORT=${running === '1' ? daemonState.port : ''}`,
                'HAS_SOCK=0',
                `HAS_TOKEN=${running}`,
                `HAS_BUNDLE=${hasBundle}`,
              ].join('\n')
              stream.write(`${out}\n`)
              stream.exit(0)
              stream.end()
              return
            }

            if (cmd.startsWith('mkdir -p')) {
              await fs.mkdir(path.join(remoteHomeDir, '.quickforge-server', 'run'), { recursive: true })
              await fs.mkdir(path.join(remoteHomeDir, '.quickforge-server', 'logs'), { recursive: true })
              stream.exit(0)
              stream.end()
              return
            }

            if (cmd.includes('qf-remote.mjs') && cmd.includes('--hash')) {
              const hashMatch = cmd.match(/--hash\s+'([^']+)'/)
              const hash = hashMatch ? hashMatch[1] : 'dev'
              const baseDir = path.join(remoteHomeDir, '.quickforge-server')
              const bundlePath = path.join(baseDir, 'bin', hash, 'qf-remote.mjs')
              const tokenFile = path.join(baseDir, 'run', `qf-remote-${hash}.token`)
              const pidFile = path.join(baseDir, 'run', `qf-remote-${hash}.pid`)
              const portFile = path.join(baseDir, 'run', `qf-remote-${hash}.port`)

              const child = spawn(process.execPath, [
                bundlePath,
                '--base-dir', baseDir,
                '--hash', hash,
                '--transport', 'tcp',
                '--token-file', tokenFile,
                '--pid-file', pidFile,
                '--port-file', portFile,
              ], { stdio: ['ignore', 'pipe', 'pipe'] })

              activeDaemons.push(child)
              const readyInfo = await new Promise((resolve, reject) => {
                let buf = ''
                const timer = setTimeout(() => reject(new Error('qf-remote startup timeout')), 15_000)
                child.stdout.on('data', (chunk) => {
                  buf += chunk.toString('utf8')
                  const match = buf.match(/QF_REMOTE_READY:(\{[^\n]+\})/)
                  if (match) {
                    clearTimeout(timer)
                    resolve(JSON.parse(match[1]))
                  }
                })
                child.once('exit', (code) => {
                  clearTimeout(timer)
                  reject(new Error(`qf-remote exited early (${code})`))
                })
              })
              const token = (await fs.readFile(tokenFile, 'utf8')).trim()
              daemonState = {
                hash,
                pid: readyInfo.pid,
                port: readyInfo.port,
                token,
                alive: true,
              }
              child.once('exit', () => {
                if (daemonState?.pid === readyInfo.pid) daemonState.alive = false
              })

              stream.write(`TOKEN=${token}\nPID=${readyInfo.pid}\nPORT=${readyInfo.port}\nHAS_SOCK=0\n`)
              stream.exit(0)
              stream.end()
              return
            }

            stream.exit(0)
            stream.end()
          })().catch((err) => {
            stream.stderr.write(`${err?.message || err}\n`)
            stream.exit(1)
            stream.end()
          })
        })
      })

      client.on('tcpip', (accept, reject, info) => {
        const upstream = net.connect(info.destPort, info.destIP, () => {
          const channel = accept()
          channel.pipe(upstream)
          upstream.pipe(channel)
          channel.on('close', () => upstream.destroy())
          upstream.on('close', () => channel.destroy())
        })
        upstream.on('error', () => reject())
      })
    })
  })

  return {
    server,
    getStats: () => ({ connectionCount, execProbeCount }),
    async listen() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      return server.address().port
    },
    async close() {
      for (const child of activeDaemons) {
        try { child.kill('SIGTERM') } catch { continue }
      }
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

function fsSyncExistsParent(targetPath, rootDir) {
  const normalizedTarget = path.resolve(targetPath).toLowerCase()
  const normalizedRoot = path.resolve(rootDir).toLowerCase()
  return normalizedTarget.startsWith(normalizedRoot)
}

describe('SSH Remote Daemon End-to-End Integration (real ssh2 + qf-remote)', () => {
  let tmpDir
  let remoteHome
  let remoteRepo
  let sshServer
  let sshPort
  let manager
  let hostStore

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ssh-e2e-'))
    remoteHome = path.join(tmpDir, 'remote-home')
    remoteRepo = path.join(remoteHome, 'workspace', 'demo-app')
    await fs.mkdir(remoteRepo, { recursive: true })
    await fs.writeFile(path.join(remoteRepo, 'AGENTS.md'), '# Remote Project Instructions\nAlways run tests.', 'utf8')
    await fs.writeFile(path.join(remoteRepo, '.env'), 'SECRET_TOKEN=do-not-read', 'utf8')
    await fs.writeFile(path.join(remoteRepo, 'hello.txt'), 'line1\nhello remote world\nline3\n', 'utf8')

    spawnSync('git', ['init'], { cwd: remoteRepo })
    spawnSync('git', ['config', 'user.email', 'test@quickforge.dev'], { cwd: remoteRepo })
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: remoteRepo })
    spawnSync('git', ['add', 'hello.txt', 'AGENTS.md'], { cwd: remoteRepo })
    spawnSync('git', ['commit', '-m', 'init'], { cwd: remoteRepo })

    sshServer = createFakeSshTestServer({
      hostKeyPem: generateTestRsaKey(),
      remoteHomeDir: remoteHome,
      expectedPassword: 'test-ssh-password',
    })
    sshPort = await sshServer.listen()

    const secretStore = createSshSecretStore({
      masterKey: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      filePath: path.join(tmpDir, 'secrets.enc'),
      memoryMap: new Map(),
    })
    hostStore = createSshHostStore({
      filePath: path.join(tmpDir, 'ssh-hosts.json'),
      secretStore,
    })
    manager = createSshConnectionManager({
      hostStore,
      knownHostsPath: path.join(tmpDir, 'known_hosts'),
      preferredTransport: 'tcp',
      disableAutoReconnect: true,
    })
  })

  afterEach(async () => {
    await manager?.shutdownAll()
    await sshServer?.close()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('enforces TOFU host key confirmation, blocks mismatch, merges single-flight connects, and reuses persistent daemon', async () => {
    const host = await hostStore.createHost({
      name: 'e2e-box',
      host: '127.0.0.1',
      port: sshPort,
      username: 'dev',
      authType: 'password',
      password: 'test-ssh-password',
      defaultRemotePath: remoteRepo.replace(/\\/g, '/'),
    })

    const challenges = []
    manager.on('host_key_challenge', (c) => {
      challenges.push(c)
      void manager.resolveHostKeyChallenge(c.challengeId, true)
    })

    const [c1, c2, c3] = await Promise.all([
      manager.ensureConnected(host.id),
      manager.ensureConnected(host.id),
      manager.ensureConnected(host.id),
    ])
    expect(challenges).toHaveLength(1)
    expect(sshServer.getStats().connectionCount).toBe(1)
    expect(c1.daemonInfo.pid).toBe(c2.daemonInfo.pid)
    expect(c2.daemonInfo.pid).toBe(c3.daemonInfo.pid)
    expect(c1.daemonInfo.reused).toBe(false)

    await manager.disconnect(host.id)
    const reconnected = await manager.ensureConnected(host.id)
    expect(reconnected.daemonInfo.reused).toBe(true)
    expect(reconnected.daemonInfo.pid).toBe(c1.daemonInfo.pid)

    await manager.disconnect(host.id)
    await sshServer.close()
    sshServer = createFakeSshTestServer({
      hostKeyPem: generateTestRsaKey(),
      remoteHomeDir: remoteHome,
      expectedPassword: 'test-ssh-password',
    })
    const newPort = await sshServer.listen()
    await hostStore.updateHost(host.id, { port: sshPort })
    const mismatchedHost = await hostStore.createHost({
      name: 'mismatch-box',
      host: '127.0.0.1',
      port: newPort,
      username: 'dev',
      authType: 'password',
      password: 'test-ssh-password',
    })
    const knownHostsContent = await fs.readFile(path.join(tmpDir, 'known_hosts'), 'utf8')
    const rewritten = knownHostsContent.replace(`[127.0.0.1]:${sshPort}`, `[127.0.0.1]:${newPort}`)
    await fs.writeFile(path.join(tmpDir, 'known_hosts'), rewritten, 'utf8')

    await expect(manager.ensureConnected(mismatchedHost.id)).rejects.toThrow(/Host key mismatch/i)
  }, 30_000)

  it('executes full Agent tools, turn rollback, workspace browser, git, discovery, and readOnly guard over qf-remote', async () => {
    const remoteRepoPosix = remoteRepo.replace(/\\/g, '/')
    const host = await hostStore.createHost({
      name: 'worker-box',
      host: '127.0.0.1',
      port: sshPort,
      username: 'dev',
      authType: 'password',
      password: 'test-ssh-password',
      defaultRemotePath: remoteRepoPosix,
    })

    manager.on('host_key_challenge', (c) => {
      void manager.resolveHostKeyChallenge(c.challengeId, true)
    })

    const backend = createRemoteSshWorkspaceBackend({
      hostId: host.id,
      remotePath: remoteRepoPosix,
      hostProfile: host,
      connectionManager: manager,
    })
    const sessionId = `ssh-test-${Date.now()}`
    const turnId = 'turn-1'
    const context = {
      sessionId,
      turnId,
      project: { id: 'p-ssh', name: 'demo-app', path: remoteRepoPosix, remote: { type: 'ssh', hostId: host.id, remotePath: remoteRepoPosix } },
      workspaceRoot: remoteRepoPosix,
      isRemote: true,
      pathStyle: 'posix',
      remote: { type: 'ssh', hostId: host.id, hostName: host.name, host: host.host, port: host.port, username: host.username, remotePath: remoteRepoPosix },
      executionTarget: { type: 'ssh', hostId: host.id, remotePath: remoteRepoPosix },
      backend,
    }

    const readRes = await toolReadFile({ path: 'hello.txt' }, context)
    expect(readRes.content).toContain('hello remote world')

    await expect(toolReadFile({ path: '.env' }, context)).rejects.toThrow(/sensitive/i)
    await expect(toolReadFile({ path: '../../outside.txt' }, context)).rejects.toThrow(/outside/i)

    await toolWriteFile({ path: 'notes/new-file.txt', content: 'created remotely\n' }, context)
    const editRes = await toolEditFile({ path: 'hello.txt', oldText: 'hello remote world', newText: 'edited over ssh' }, context)
    expect(editRes.content).toContain('Edited')
    expect(await fs.readFile(path.join(remoteRepo, 'hello.txt'), 'utf8')).toContain('edited over ssh')

    const grepRes = await toolGrepFiles({ query: 'edited over ssh' }, context)
    expect(grepRes.content).toContain('hello.txt')

    const cmdRes = await toolRunCommand({ command: 'node -e "console.log(40 + 2)"' }, context)
    expect(cmdRes.content).toContain('42')

    const discovered = await backend.discoverWorkspace()
    expect(discovered.instructions.some((item) => item.source === 'AGENTS.md')).toBe(true)

    const children = await listWorkspaceChildren(context, '.')
    expect(children.entries.some((e) => e.name === 'hello.txt')).toBe(true)

    const searched = await searchWorkspace(context, 'hello')
    expect(searched.entries.some((e) => e.path === 'hello.txt')).toBe(true)

    const textFile = await readWorkspaceTextFile(context, 'hello.txt')
    expect(textFile.content).toContain('edited over ssh')

    const gitStatus = await runWithGitBackend(backend, () => listGitStatus(context))
    expect(gitStatus.isGitRepository).toBe(true)
    expect(gitStatus.files.some((f) => f.path === 'hello.txt')).toBe(true)

    const preview = await getSessionTurnRollbackPreview(sessionId, { turnIds: [turnId], backend })
    expect(preview.canRollback).toBe(true)
    expect(preview.files).toHaveLength(2)

    const rb = await rollbackSessionTurn(sessionId, { turnIds: [turnId], revision: preview.revision, backend })
    expect(rb.status).toBe('completed')
    expect(await fs.readFile(path.join(remoteRepo, 'hello.txt'), 'utf8')).toContain('hello remote world')
    await expect(fs.stat(path.join(remoteRepo, 'notes', 'new-file.txt'))).rejects.toThrow()

    // onBackgroundExit 合约先发 phase 'start'（任务已登记）再发 phase 'exit'（带退出码与输出），这里只认 exit
    const bgNotices = []
    const bgExited = new Promise((resolve) => {
      void toolRunCommand(
        { command: 'node -e "setTimeout(() => console.log(\'bg-done-ssh\'), 80)"', run_in_background: true },
        context,
        {
          toolCallId: 'tc-bg-1',
          onBackgroundExit: (payload) => {
            bgNotices.push(payload)
            if (payload.phase === 'exit') resolve(payload)
          },
        },
      ).then((bgStart) => {
        expect(bgStart.details.background).toBe(true)
        expect(bgStart.content).toContain('running in background on remote daemon')
      })
    })
    const bgExitInfo = await bgExited
    expect(bgNotices[0]?.phase).toBe('start')
    expect(bgExitInfo.phase).toBe('exit')
    expect(bgExitInfo.code).toBe(0)
    expect(bgExitInfo.stdout).toContain('bg-done-ssh')

    const wtCustomPath = path.join(tmpDir, 'remote-wt-branch').replace(/\\/g, '/')
    const createdWt = await createRemoteGitWorktree(context, {
      branch: 'ssh-wt-e2e',
      customPath: wtCustomPath,
    })
    expect(createdWt.branch).toBe('ssh-wt-e2e')
    const listedWt = await listRemoteGitWorktrees(context)
    expect(listedWt.isGitRepository).toBe(true)
    expect(listedWt.worktrees.some((w) => w.branch === 'ssh-wt-e2e')).toBe(true)
    const wtSafety = await inspectRemoteWorktreeSafety(context, createdWt.path)
    expect(wtSafety.safeToDelete).toBe(true)
    const removedWt = await removeRemoteGitWorktree(context, createdWt.path, { deleteBranch: true })
    expect(removedWt.ok).toBe(true)
    expect(removedWt.deletedBranch).toBe(true)

    const readOnlyBackend = createRemoteSshWorkspaceBackend({
      hostId: host.id,
      remotePath: remoteRepoPosix,
      hostProfile: { ...host, readOnly: true },
      connectionManager: manager,
    })
    await expect(readOnlyBackend.writeFile('hello.txt', 'blocked')).rejects.toThrow(/read-only/i)
    await expect(readOnlyBackend.execGit(['commit', '-m', 'blocked'])).rejects.toThrow(/read-only/i)
  }, 30_000)
})
