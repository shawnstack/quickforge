import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { commitAndPushGitChanges, handleGitApi, listGitStatus } from '../../../server/routes/workspace.mjs'
import { stageGitPath } from '../../../server/routes/workspace-git-service.mjs'
import { getDefaultWorkspaceRoot, setDefaultWorkspaceRoot } from '../../../server/project-config.mjs'

const spawnControl = vi.hoisted(() => ({ impl: null }))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    spawn: (command, args, options) => (spawnControl.impl
      ? spawnControl.impl(command, args, options, actual.spawn)
      : actual.spawn(command, args, options)),
  }
})

const execFileAsync = promisify(execFile)
const tempDirs = []
const originalDefaultWorkspaceRoot = getDefaultWorkspaceRoot()
const originalGitCeiling = process.env.GIT_CEILING_DIRECTORIES

async function git(cwd, ...args) {
  return execFileAsync('git', args, { cwd, windowsHide: true })
}

function fakeChild(pid = 1234) {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kill = vi.fn()
  return child
}

function mockRes() {
  const res = {
    headersSent: false,
    writableEnded: false,
    status: undefined,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status
      this.headers = headers
      this.headersSent = true
    },
    end(body = '') {
      this.body = body
      this.writableEnded = true
    },
  }
  Object.setPrototypeOf(res, EventEmitter.prototype)
  return res
}

function mockReq(method = 'GET') {
  const req = new EventEmitter()
  req.method = method
  return req
}

function mockJsonReq(body, method = 'POST') {
  const req = Readable.from([Buffer.from(JSON.stringify(body))])
  req.method = method
  return req
}

async function initRepoWithCommit(workspaceRoot) {
  await git(workspaceRoot, 'init')
  await git(workspaceRoot, 'config', 'user.name', 'QuickForge Test')
  await git(workspaceRoot, 'config', 'user.email', 'quickforge@example.test')
  await writeFile(path.join(workspaceRoot, 'tracked.txt'), 'one\n')
  await git(workspaceRoot, 'add', '-A')
  await git(workspaceRoot, 'commit', '-m', 'init')
}

afterEach(async () => {
  spawnControl.impl = null
  if (originalGitCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES
  else process.env.GIT_CEILING_DIRECTORIES = originalGitCeiling
  setDefaultWorkspaceRoot(originalDefaultWorkspaceRoot)
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('workspace git status', () => {
  it('expands untracked directories into individual files', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await git(workspaceRoot, 'init')
    await mkdir(path.join(workspaceRoot, 'untracked-dir', 'nested'), { recursive: true })
    await writeFile(path.join(workspaceRoot, 'untracked-dir', 'a.txt'), 'first\n')
    await writeFile(path.join(workspaceRoot, 'untracked-dir', 'nested', 'b.txt'), 'second\n')

    const result = await listGitStatus({ workspaceRoot })

    expect(result.files.map((file) => file.path)).toEqual([
      'untracked-dir/a.txt',
      'untracked-dir/nested/b.txt',
    ])
    expect(result.files).toMatchObject([
      { path: 'untracked-dir/a.txt', additions: 1, deletions: 0 },
      { path: 'untracked-dir/nested/b.txt', additions: 1, deletions: 0 },
    ])
    expect(result.files.every((file) => !file.path.endsWith('/'))).toBe(true)
    expect(result.counts?.untracked).toBe(2)
    expect(result.counts?.total).toBe(2)
  })

  it('keeps oversized untracked files while omitting line counts', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await git(workspaceRoot, 'init')
    await writeFile(path.join(workspaceRoot, 'small.txt'), 'first\nsecond\n')
    await writeFile(path.join(workspaceRoot, 'large.txt'), 'x'.repeat(1024 * 1024 + 1))

    const result = await listGitStatus({ workspaceRoot })
    const small = result.files.find((file) => file.path === 'small.txt')
    const large = result.files.find((file) => file.path === 'large.txt')

    expect(small).toMatchObject({ additions: 2, deletions: 0 })
    expect(large).toBeTruthy()
    expect(large).not.toHaveProperty('additions')
    expect(large).not.toHaveProperty('deletions')
    expect(result.counts?.total).toBe(2)
  })

  it('counts at most 100 untracked files without truncating the status list', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await git(workspaceRoot, 'init')
    await Promise.all(Array.from({ length: 101 }, (_, index) => {
      return writeFile(path.join(workspaceRoot, `file-${String(index).padStart(3, '0')}.txt`), `${index}\n`)
    }))

    const result = await listGitStatus({ workspaceRoot })
    const counted = result.files.filter((file) => typeof file.additions === 'number')
    const last = result.files.find((file) => file.path === 'file-100.txt')

    expect(result.files).toHaveLength(101)
    expect(result.counts?.total).toBe(101)
    expect(counted).toHaveLength(100)
    expect(last).toBeTruthy()
    expect(last).not.toHaveProperty('additions')
  })

  it('limits total untracked line-count reads to 10MB', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await git(workspaceRoot, 'init')
    const oneMegabyteText = `${'x'.repeat(1024 * 1024 - 1)}\n`
    await Promise.all(Array.from({ length: 11 }, (_, index) => {
      return writeFile(path.join(workspaceRoot, `large-${String(index).padStart(2, '0')}.txt`), oneMegabyteText)
    }))

    const result = await listGitStatus({ workspaceRoot })
    const counted = result.files.filter((file) => typeof file.additions === 'number')
    const last = result.files.find((file) => file.path === 'large-10.txt')

    expect(result.files).toHaveLength(11)
    expect(counted).toHaveLength(10)
    expect(last).toBeTruthy()
    expect(last).not.toHaveProperty('additions')
  })
})

describe('workspace git status branch header and light mode', () => {
  it('reads the branch from the --branch header without treating it as a file', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    const remoteRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-remote-'))
    tempDirs.push(workspaceRoot, remoteRoot)
    await git(remoteRoot, 'init', '--bare')
    await initRepoWithCommit(workspaceRoot)
    await git(workspaceRoot, 'branch', '-M', 'dev')
    await git(workspaceRoot, 'remote', 'add', 'origin', remoteRoot.replace(/\\/g, '/'))
    await git(workspaceRoot, 'push', '-u', 'origin', 'dev')
    await writeFile(path.join(workspaceRoot, 'tracked.txt'), 'one\ntwo\n')

    const result = await listGitStatus({ workspaceRoot })

    expect(result.branch).toBe('dev')
    expect(result.detached).toBe(false)
    expect(result.files.map((file) => file.path)).toEqual(['tracked.txt'])
    expect(result.files.some((file) => file.path.startsWith('## '))).toBe(false)
  })

  it('reads an unborn branch from the --branch header', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await git(workspaceRoot, 'init')
    await writeFile(path.join(workspaceRoot, 'new.txt'), 'one\n')

    const result = await listGitStatus({ workspaceRoot })

    expect(result.branch).toMatch(/^\S+$/)
    expect(result.detached).toBe(false)
    expect(result.files.map((file) => file.path)).toEqual(['new.txt'])
  })

  it('reports a detached HEAD from the --branch header without treating it as a file', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await initRepoWithCommit(workspaceRoot)
    await git(workspaceRoot, 'checkout', '--detach')
    await writeFile(path.join(workspaceRoot, 'tracked.txt'), 'one\ntwo\n')

    const result = await listGitStatus({ workspaceRoot })

    expect(result.detached).toBe(true)
    expect(result.branch).toMatch(/^HEAD [0-9a-f]+$/)
    expect(result.files.map((file) => file.path)).toEqual(['tracked.txt'])
    expect(result.files.some((file) => file.path.startsWith('## '))).toBe(false)
  })

  it('returns branch and counts in light mode without per-file additions/deletions', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await initRepoWithCommit(workspaceRoot)
    await writeFile(path.join(workspaceRoot, 'tracked.txt'), 'one\ntwo\n')

    const light = await listGitStatus({ workspaceRoot }, { includeFileStats: false })
    const full = await listGitStatus({ workspaceRoot })

    expect(light.branch).toBeTruthy()
    expect(light.branch).toBe(full.branch)
    expect(light.counts).toEqual({ staged: 0, unstaged: 1, untracked: 0, conflicts: 0, total: 1 })
    expect(light.files).toEqual([expect.objectContaining({ path: 'tracked.txt', status: 'modified' })])
    expect(light.files[0]).not.toHaveProperty('additions')
    expect(light.files[0]).not.toHaveProperty('deletions')
    expect(full.files[0]).toMatchObject({ additions: 1, deletions: 0 })
  })

  it('keeps the non-repository response shape', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    process.env.GIT_CEILING_DIRECTORIES = tmpdir()

    await expect(listGitStatus({ workspaceRoot })).resolves.toEqual({ isGitRepository: false, files: [] })
  })

  it('maps the light=1 query parameter to stat-free status in the route handler', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await initRepoWithCommit(workspaceRoot)
    await writeFile(path.join(workspaceRoot, 'tracked.txt'), 'one\ntwo\n')
    setDefaultWorkspaceRoot(workspaceRoot)

    const lightRes = mockRes()
    await handleGitApi(mockReq(), lightRes, new URL('http://localhost/api/git/status?projectId=unknown&light=1'))
    const light = JSON.parse(lightRes.body)
    expect(lightRes.status).toBe(200)
    expect(light.isGitRepository).toBe(true)
    expect(light.branch).toBeTruthy()
    expect(light.counts.total).toBe(1)
    expect(light.files[0]).not.toHaveProperty('additions')

    const fullRes = mockRes()
    await handleGitApi(mockReq(), fullRes, new URL('http://localhost/api/git/status?projectId=unknown'))
    const full = JSON.parse(fullRes.body)
    expect(full.files[0]).toMatchObject({ additions: 1, deletions: 0 })
  })
})

describe('workspace git routes abort', () => {
  it('silently settles and leaves the response unwritten when the client disconnects mid-run', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    setDefaultWorkspaceRoot(workspaceRoot)

    const gitChild = fakeChild(4321)
    const killer = fakeChild(8765)
    const spawned = []
    spawnControl.impl = (command) => {
      spawned.push(command)
      return command === 'git' ? gitChild : killer
    }

    const req = mockReq()
    const res = mockRes()
    const running = handleGitApi(req, res, new URL('http://localhost/api/git/status?projectId=unknown'))
    await vi.waitFor(() => expect(spawned).toContain('git'), { timeout: 5000 })

    req.emit('aborted')
    await expect(running).resolves.toBeUndefined()

    expect(res.headersSent).toBe(false)
    expect(res.status).toBeUndefined()
    expect(res.body).toBe('')
    expect(req.listenerCount('aborted')).toBe(0)
    expect(res.listenerCount('close')).toBe(0)
  })

  it.each([
    ['branches', '/api/git/branches?projectId=unknown'],
    ['log', '/api/git/log?projectId=unknown'],
    ['file-diff', '/api/git/file-diff?projectId=unknown&path=tracked.txt'],
  ])('aborts %s git children when the client disconnects', async (_route, pathname) => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    setDefaultWorkspaceRoot(workspaceRoot)

    const gitChild = fakeChild(4321)
    const killer = fakeChild(8765)
    const spawned = []
    spawnControl.impl = (command) => {
      spawned.push(command)
      return command === 'git' ? gitChild : killer
    }

    const req = mockReq()
    const res = mockRes()
    const running = handleGitApi(req, res, new URL(`http://localhost${pathname}`))
    await vi.waitFor(() => expect(spawned).toContain('git'), { timeout: 5000 })

    req.emit('aborted')
    await expect(running).resolves.toBeUndefined()

    expect(res.headersSent).toBe(false)
    expect(res.status).toBeUndefined()
    expect(res.body).toBe('')
    expect(req.listenerCount('aborted')).toBe(0)
    expect(res.listenerCount('close')).toBe(0)
  })
})

describe('workspace git commit and push', () => {
  it('reports a committed local change when push fails', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await git(workspaceRoot, 'init')
    await git(workspaceRoot, 'config', 'user.name', 'QuickForge Test')
    await git(workspaceRoot, 'config', 'user.email', 'quickforge@example.test')
    await writeFile(path.join(workspaceRoot, 'example.txt'), 'safe commit\n')

    const result = await commitAndPushGitChanges({ workspaceRoot }, 'test: safe commit', true)
    const { stdout } = await git(workspaceRoot, 'rev-list', '--count', 'HEAD')

    expect(result.committed).toBe(true)
    expect(result.pushed).toBe(false)
    expect(result.pushError).toBeTruthy()
    expect(stdout.trim()).toBe('1')
    expect(result.counts?.total).toBe(0)
  })
})

describe('workspace git status single-flight', () => {
  it('deduplicates concurrent calls for the same workspace and mode while isolating full vs light', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)

    const statusChildren = []
    const diffChildren = []
    spawnControl.impl = (command, args) => {
      if (command !== 'git') return fakeChild(9000)
      const child = fakeChild(4000 + statusChildren.length + diffChildren.length)
      if (args[0] === 'status') statusChildren.push(child)
      else if (args[0] === 'diff') diffChildren.push(child)
      return child
    }

    const lightA = listGitStatus({ workspaceRoot }, { includeFileStats: false })
    const lightB = listGitStatus({ workspaceRoot }, { includeFileStats: false })
    const fullA = listGitStatus({ workspaceRoot }, { includeFileStats: true })
    const fullB = listGitStatus({ workspaceRoot }, { includeFileStats: true })

    await vi.waitFor(() => expect(statusChildren).toHaveLength(2), { timeout: 5000 })

    statusChildren[0].stdout.emit('data', Buffer.from('## main\0 M tracked.txt\0'))
    statusChildren[0].emit('close', 0)

    const [resLightA, resLightB] = await Promise.all([lightA, lightB])
    expect(resLightA.branch).toBe('main')
    expect(resLightA.files[0]).not.toHaveProperty('additions')
    expect(resLightB).toEqual(resLightA)

    statusChildren[1].stdout.emit('data', Buffer.from('## main\0 M tracked.txt\0'))
    statusChildren[1].emit('close', 0)
    await vi.waitFor(() => expect(diffChildren).toHaveLength(1), { timeout: 5000 })
    diffChildren[0].stdout.emit('data', Buffer.from('2\t1\ttracked.txt\0'))
    diffChildren[0].emit('close', 0)

    const [resFullA, resFullB] = await Promise.all([fullA, fullB])
    expect(resFullA.files[0]).toMatchObject({ path: 'tracked.txt', additions: 2, deletions: 1 })
    expect(resFullB).toEqual(resFullA)
    expect(statusChildren).toHaveLength(2)
    expect(diffChildren).toHaveLength(1)
  })

  it('keeps the shared git run alive when only one caller aborts', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)

    let killAttempts = 0
    const statusChildren = []
    spawnControl.impl = (command, args) => {
      if (command !== 'git') {
        killAttempts += 1
        const killer = fakeChild(9001)
        queueMicrotask(() => killer.emit('exit', 0))
        return killer
      }
      const child = fakeChild(4100 + statusChildren.length)
      child.kill = vi.fn(() => {
        killAttempts += 1
        return true
      })
      if (args[0] === 'status') statusChildren.push(child)
      return child
    }

    const firstController = new AbortController()
    const secondController = new AbortController()
    const first = listGitStatus({ workspaceRoot }, { includeFileStats: false, signal: firstController.signal })
      .catch((error) => error)
    const second = listGitStatus({ workspaceRoot }, { includeFileStats: false, signal: secondController.signal })

    await vi.waitFor(() => expect(statusChildren).toHaveLength(1), { timeout: 5000 })

    firstController.abort()
    const firstError = await first
    expect(firstError?.name).toBe('AbortError')
    expect(killAttempts).toBe(0)

    statusChildren[0].stdout.emit('data', Buffer.from('## main\0'))
    statusChildren[0].emit('close', 0)

    const secondResult = await second
    expect(secondResult).toMatchObject({ isGitRepository: true, branch: 'main', files: [] })
    expect(killAttempts).toBe(0)
  })

  it('aborts the underlying git process only after all concurrent callers abort and leaves no stale entry', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)

    let killAttempts = 0
    const statusChildren = []
    spawnControl.impl = (command, args) => {
      if (command !== 'git') {
        killAttempts += 1
        const killer = fakeChild(9002)
        queueMicrotask(() => killer.emit('exit', 0))
        return killer
      }
      const child = fakeChild(4200 + statusChildren.length)
      child.kill = vi.fn(() => {
        killAttempts += 1
        return true
      })
      if (args[0] === 'status') statusChildren.push(child)
      return child
    }

    const firstController = new AbortController()
    const secondController = new AbortController()
    const first = listGitStatus({ workspaceRoot }, { includeFileStats: false, signal: firstController.signal })
      .catch((error) => error)
    const second = listGitStatus({ workspaceRoot }, { includeFileStats: false, signal: secondController.signal })
      .catch((error) => error)

    await vi.waitFor(() => expect(statusChildren).toHaveLength(1), { timeout: 5000 })

    firstController.abort()
    expect((await first)?.name).toBe('AbortError')
    expect(killAttempts).toBe(0)

    secondController.abort()
    expect((await second)?.name).toBe('AbortError')
    await vi.waitFor(() => expect(killAttempts).toBe(1), { timeout: 5000 })

    const next = listGitStatus({ workspaceRoot }, { includeFileStats: false })
    await vi.waitFor(() => expect(statusChildren).toHaveLength(2), { timeout: 5000 })
    statusChildren[1].stdout.emit('data', Buffer.from('## dev\0'))
    statusChildren[1].emit('close', 0)
    await expect(next).resolves.toMatchObject({ isGitRepository: true, branch: 'dev', files: [] })
  })

  it('does not let post-write status reuse an in-flight pre-write status snapshot', async () => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await initRepoWithCommit(workspaceRoot)
    await writeFile(path.join(workspaceRoot, 'after.txt'), 'new file\n')

    let interceptedFirstStatus = false
    let hungStatusChild = null
    spawnControl.impl = (command, args, options, actualSpawn) => {
      if (command === 'git' && args[0] === 'status' && !interceptedFirstStatus) {
        interceptedFirstStatus = true
        hungStatusChild = fakeChild(4300)
        return hungStatusChild
      }
      return actualSpawn(command, args, options)
    }

    const staleRead = listGitStatus({ workspaceRoot })
    await vi.waitFor(() => expect(hungStatusChild).not.toBeNull(), { timeout: 5000 })

    const postWriteStatus = await stageGitPath({ workspaceRoot }, 'after.txt')
    expect(postWriteStatus.files).toEqual([
      expect.objectContaining({ path: 'after.txt', status: 'added', staged: true, unstaged: false }),
    ])

    hungStatusChild.stdout.emit('data', Buffer.from('## main\0?? after.txt\0'))
    hungStatusChild.emit('close', 0)
    const staleResult = await staleRead
    expect(staleResult.isGitRepository).toBe(true)
  })

  it.each([
    ['checkout', '/api/git/checkout', 'feature-existing', true],
    ['create-branch', '/api/git/create-branch', 'feature-created', false],
  ])('does not let POST %s reuse an in-flight pre-write status snapshot', async (_label, pathname, targetBranch, precreateBranch) => {
    const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'quickforge-git-'))
    tempDirs.push(workspaceRoot)
    await initRepoWithCommit(workspaceRoot)
    const initialBranch = (await git(workspaceRoot, 'branch', '--show-current')).stdout.trim()
    if (precreateBranch) await git(workspaceRoot, 'branch', targetBranch)
    setDefaultWorkspaceRoot(workspaceRoot)

    let statusSpawns = 0
    let hungStatusChild = null
    spawnControl.impl = (command, args, options, actualSpawn) => {
      if (command === 'git' && args[0] === 'status') {
        statusSpawns += 1
        if (statusSpawns === 1) {
          hungStatusChild = fakeChild(4301)
          return hungStatusChild
        }
      }
      return actualSpawn(command, args, options)
    }

    const staleRead = listGitStatus({ workspaceRoot })
    await vi.waitFor(() => expect(hungStatusChild).not.toBeNull(), { timeout: 5000 })

    const res = mockRes()
    await handleGitApi(
      mockJsonReq({ projectId: 'unknown', branch: targetBranch }),
      res,
      new URL(`http://localhost${pathname}`),
    )

    expect(res.status).toBe(200)
    expect(statusSpawns).toBe(2)
    expect(JSON.parse(res.body)).toMatchObject({
      isGitRepository: true,
      branch: targetBranch,
      detached: false,
    })

    hungStatusChild.stdout.emit('data', Buffer.from(`## ${initialBranch}\0`))
    hungStatusChild.emit('close', 0)
    const staleResult = await staleRead
    expect(staleResult).toMatchObject({
      isGitRepository: true,
      branch: initialBranch,
    })
  })
})
