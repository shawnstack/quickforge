import { afterEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { handleGitApi } from '../../../server/routes/workspace-git-routes.mjs'
import {
  commitGitChanges,
  getGitCommitDetail,
  getGitCommitFileDiff,
  listGitBranches,
  listGitLog,
  listGitStatus,
  restoreGitPaths,
} from '../../../server/routes/workspace-git-service.mjs'
import { getDefaultWorkspaceRoot, setDefaultWorkspaceRoot } from '../../../server/project-config.mjs'

const execFileAsync = promisify(execFile)
const tempDirs = []
const originalDefaultWorkspaceRoot = getDefaultWorkspaceRoot()

async function git(cwd, ...args) {
  return execFileAsync('git', args, { cwd, windowsHide: true })
}

async function createRepo() {
  const dir = await mkdtemp(path.join(tmpdir(), 'quickforge-git-idea-'))
  tempDirs.push(dir)
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', 'user.name', 'Alice')
  await git(dir, 'config', 'user.email', 'alice@example.test')
  await writeFile(path.join(dir, 'alpha.txt'), 'line 1\nline 2\n')
  await writeFile(path.join(dir, 'beta.txt'), 'beta 1\n')
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '-m', 'init: seed files')
  return dir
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

afterEach(async () => {
  setDefaultWorkspaceRoot(originalDefaultWorkspaceRoot)
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('IDEA Git backend capabilities', () => {
  it('filters and paginates git log by branch, author, search, and short hash while rejecting unsafe refs', async () => {
    const dir = await createRepo()
    await git(dir, 'config', 'user.name', 'Bob')
    await writeFile(path.join(dir, 'alpha.txt'), 'line 1\nline 2 updated\n')
    await git(dir, 'add', 'alpha.txt')
    await git(dir, 'commit', '-m', 'feat: update alpha')

    await git(dir, 'checkout', '-b', 'feature/idea')
    await writeFile(path.join(dir, 'feature.txt'), 'feature body\n')
    await git(dir, 'add', 'feature.txt')
    await git(dir, 'commit', '-m', 'feat: add feature file')
    await git(dir, 'tag', 'v1.0.0')

    const allLog = await listGitLog({ workspaceRoot: dir }, { limit: 2, skip: 0 })
    expect(allLog.commits).toHaveLength(2)
    expect(allLog.hasMore).toBe(true)

    const secondPage = await listGitLog({ workspaceRoot: dir }, { limit: 2, skip: 2 })
    expect(secondPage.commits).toHaveLength(1)
    expect(secondPage.hasMore).toBe(false)

    const mainOnly = await listGitLog({ workspaceRoot: dir }, { branch: 'main' })
    expect(mainOnly.commits.map((c) => c.subject)).toEqual([
      'feat: update alpha',
      'init: seed files',
    ])

    const byAuthor = await listGitLog({ workspaceRoot: dir }, { author: 'Alice' })
    expect(byAuthor.commits.map((c) => c.subject)).toEqual(['init: seed files'])

    const targetShortHash = mainOnly.commits[0].shortHash
    const byHash = await listGitLog({ workspaceRoot: dir }, { search: targetShortHash })
    expect(byHash.commits).toHaveLength(1)
    expect(byHash.commits[0].subject).toBe('feat: update alpha')

    await expect(listGitLog({ workspaceRoot: dir }, { branch: '--all' })).rejects.toThrow(/Invalid Git ref/)
    await expect(listGitLog({ workspaceRoot: dir }, { branch: 'main..HEAD' })).rejects.toThrow(/Invalid Git ref/)

    const branchPayload = await listGitBranches({ workspaceRoot: dir })
    expect(branchPayload.tags).toContain('v1.0.0')
  })

  it('returns commit detail and historical file diffs for root, modified, renamed, deleted, and merge commits', async () => {
    const dir = await createRepo()
    const rootHash = (await git(dir, 'rev-parse', 'HEAD')).stdout.trim()

    const rootDetail = await getGitCommitDetail({ workspaceRoot: dir }, rootHash)
    expect(rootDetail.parents).toEqual([])
    expect(rootDetail.files.map((f) => f.path)).toEqual(['alpha.txt', 'beta.txt'])

    const rootDiff = await getGitCommitFileDiff({ workspaceRoot: dir }, rootHash, 'alpha.txt')
    expect(rootDiff.oldContent).toBe('')
    expect(rootDiff.newContent).toBe('line 1\nline 2\n')

    await git(dir, 'mv', 'beta.txt', 'beta-renamed.txt')
    await writeFile(path.join(dir, 'alpha.txt'), 'line 1\nline 2 changed\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-m', 'refactor: rename beta and tweak alpha', '-m', 'Detailed commit body line')
    const secondHash = (await git(dir, 'rev-parse', 'HEAD')).stdout.trim()

    const detail = await getGitCommitDetail({ workspaceRoot: dir }, secondHash)
    expect(detail.body).toContain('Detailed commit body line')
    const renamed = detail.files.find((f) => f.path === 'beta-renamed.txt')
    expect(renamed).toMatchObject({ status: 'renamed', oldPath: 'beta.txt' })

    const modifiedDiff = await getGitCommitFileDiff({ workspaceRoot: dir }, secondHash, 'alpha.txt')
    expect(modifiedDiff.oldContent).toBe('line 1\nline 2\n')
    expect(modifiedDiff.newContent).toBe('line 1\nline 2 changed\n')

    const renamedDiff = await getGitCommitFileDiff({ workspaceRoot: dir }, secondHash, 'beta-renamed.txt')
    expect(renamedDiff.oldPath).toBe('beta.txt')
    expect(renamedDiff.oldContent).toBe('beta 1\n')
    expect(renamedDiff.newContent).toBe('beta 1\n')

    await git(dir, 'checkout', '-b', 'side')
    await writeFile(path.join(dir, 'side.txt'), 'side branch\n')
    await git(dir, 'add', 'side.txt')
    await git(dir, 'commit', '-m', 'feat: side file')

    await git(dir, 'checkout', 'main')
    await writeFile(path.join(dir, 'main-only.txt'), 'main branch\n')
    await git(dir, 'add', 'main-only.txt')
    await git(dir, 'commit', '-m', 'feat: main file')
    await git(dir, 'merge', '--no-ff', 'side', '-m', 'merge side into main')
    const mergeHash = (await git(dir, 'rev-parse', 'HEAD')).stdout.trim()

    const mergeDetail = await getGitCommitDetail({ workspaceRoot: dir }, mergeHash)
    expect(mergeDetail.parents).toHaveLength(2)
    expect(mergeDetail.files.map((f) => f.path)).toEqual(['side.txt'])
  })

  it('commits only checked paths without dropping unchecked edits or untracked files, and supports amend and batch restore', async () => {
    const dir = await createRepo()
    await writeFile(path.join(dir, 'alpha.txt'), 'alpha edited\n')
    await writeFile(path.join(dir, 'beta.txt'), 'beta edited\n')
    await writeFile(path.join(dir, 'checked-new.txt'), 'checked untracked\n')
    await writeFile(path.join(dir, 'unchecked-new.txt'), 'keep untracked\n')

    const afterCommit = await commitGitChanges(
      { workspaceRoot: dir },
      'feat: commit only selected files',
      false,
      { paths: ['alpha.txt', 'checked-new.txt'] },
    )

    expect(afterCommit.files.map((f) => f.path)).toEqual(['beta.txt', 'unchecked-new.txt'])

    const headHash = (await git(dir, 'rev-parse', 'HEAD')).stdout.trim()
    const headDetail = await getGitCommitDetail({ workspaceRoot: dir }, headHash)
    expect(headDetail.files.map((f) => f.path)).toEqual(['alpha.txt', 'checked-new.txt'])

    await commitGitChanges(
      { workspaceRoot: dir },
      'feat: amended commit message',
      false,
      { paths: [], amend: true },
    )
    const amendedHead = (await git(dir, 'log', '-1', '--format=%s')).stdout.trim()
    expect(amendedHead).toBe('feat: amended commit message')
    const stillUncommitted = await listGitStatus({ workspaceRoot: dir })
    expect(stillUncommitted.files.map((f) => f.path)).toEqual(['beta.txt', 'unchecked-new.txt'])

    const afterRestore = await restoreGitPaths({ workspaceRoot: dir }, ['beta.txt'])
    expect(afterRestore.files.map((f) => f.path)).toEqual(['unchecked-new.txt'])
  })

  it('exposes commit-detail, commit-file-diff, and restore-paths via handleGitApi routes', async () => {
    const dir = await createRepo()
    setDefaultWorkspaceRoot(dir)
    const headHash = (await git(dir, 'rev-parse', 'HEAD')).stdout.trim()

    const detailRes = mockRes()
    await handleGitApi(
      mockReq('GET'),
      detailRes,
      new URL(`http://localhost/api/git/commit-detail?projectId=default&hash=${headHash}`),
    )
    expect(detailRes.status).toBe(200)
    expect(JSON.parse(detailRes.body).files.map((f) => f.path)).toEqual(['alpha.txt', 'beta.txt'])

    const diffRes = mockRes()
    await handleGitApi(
      mockReq('GET'),
      diffRes,
      new URL(`http://localhost/api/git/commit-file-diff?projectId=default&hash=${headHash}&path=alpha.txt`),
    )
    expect(diffRes.status).toBe(200)
    expect(JSON.parse(diffRes.body).newContent).toBe('line 1\nline 2\n')

    await writeFile(path.join(dir, 'alpha.txt'), 'dirty\n')
    const restoreRes = mockRes()
    await handleGitApi(
      mockJsonReq({ projectId: 'default', paths: ['alpha.txt'] }),
      restoreRes,
      new URL('http://localhost/api/git/restore-paths'),
    )
    expect(restoreRes.status).toBe(200)
    expect(JSON.parse(restoreRes.body).files).toEqual([])
  })
})
