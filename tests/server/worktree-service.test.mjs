import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { git } from '../../server/routes/workspace-git-service.mjs'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'

async function initTempGitRepo(rootDir) {
  await fs.mkdir(rootDir, { recursive: true })
  await git(['init', '-b', 'main'], rootDir)
  await git(['config', 'user.name', 'QuickForge Test'], rootDir)
  await git(['config', 'user.email', 'test@quickforge.local'], rootDir)
  await fs.writeFile(path.join(rootDir, 'README.md'), 'hello\n', 'utf8')
  await fs.writeFile(path.join(rootDir, '.gitignore'), '.env.local\nbootstrap-marker.txt\n', 'utf8')
  await git(['add', '.'], rootDir)
  await git(['commit', '-m', 'Initial commit'], rootDir)
}

describe('worktree-service', () => {
  let tempRoot
  let dataDir
  let repoDir
  let prevDataDir
  let service

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-worktree-test-'))
    dataDir = path.join(tempRoot, 'data')
    repoDir = path.join(tempRoot, 'repo')
    prevDataDir = process.env.QUICKFORGE_DATA_DIR
    process.env.QUICKFORGE_DATA_DIR = dataDir
    vi.resetModules()
    service = await import('../../server/worktree-service.mjs')
    await initTempGitRepo(repoDir)
  })

  afterEach(async () => {
    if (prevDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = prevDataDir
    vi.resetModules()
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {})
  })

  it('parses git worktree list --porcelain output accurately', () => {
    const sample = [
      'worktree /repo/main',
      'HEAD 1111111111111111111111111111111111111111',
      'branch refs/heads/main',
      '',
      'worktree /repo/wt-a',
      'HEAD 2222222222222222222222222222222222222222',
      'branch refs/heads/feature/alpha',
      'locked reason text',
      '',
      'worktree /repo/wt-b',
      'HEAD 3333333333333333333333333333333333333333',
      'detached',
      'prunable gitdir file points to non-existent location',
    ].join('\n')

    const parsed = service.parseWorktreeListPorcelain(sample)
    expect(parsed).toHaveLength(3)
    expect(parsed[0]).toMatchObject({ isMain: true, branch: 'main', detached: false })
    expect(parsed[1]).toMatchObject({ isMain: false, branch: 'feature/alpha', locked: true, lockedReason: 'reason text' })
    expect(parsed[2]).toMatchObject({ isMain: false, branch: undefined, detached: true, prunable: true })
  })

  it('creates managed worktree with .worktreeinclude copy and setupCommand, rejects duplicate branch checkout', async () => {
    await fs.writeFile(path.join(repoDir, '.worktreeinclude'), '.env.local\n../escape.txt\n', 'utf8')
    await fs.writeFile(path.join(repoDir, '.env.local'), 'API_MODE=test\n', 'utf8')

    const project = {
      id: 'proj-1',
      name: 'demo',
      path: repoDir,
      worktree: {
        setupCommand: 'echo ok > bootstrap-marker.txt',
      },
    }

    const created = await service.createGitWorktree(project, {
      branch: 'feat/wt-one',
      baseBranch: 'main',
    })

    expect(created.branch).toBe('feat/wt-one')
    expect(created.baseBranch).toBe('main')
    expect(created.managed).toBe(true)
    expect(service.isManagedWorktreePath(created.path)).toBe(true)
    expect(created.bootstrap.copiedFiles).toEqual(['.env.local'])
    expect(created.bootstrap.setup?.ok).toBe(true)
    expect((await fs.readFile(path.join(created.path, '.env.local'), 'utf8')).trim()).toBe('API_MODE=test')
    expect((await fs.readFile(path.join(created.path, 'bootstrap-marker.txt'), 'utf8')).trim()).toBe('ok')

    // Rejects checking out the same branch in another worktree
    await expect(service.createGitWorktree(project, { branch: 'feat/wt-one' }))
      .rejects.toMatchObject({ statusCode: 409, errorCode: 'BRANCH_ALREADY_CHECKED_OUT' })

    // Validates registered worktree and rejects outside path
    const validated = await service.assertValidProjectWorktree(repoDir, created.path)
    expect(validated.branch).toBe('feat/wt-one')
    expect(validated.exists).toBe(true)

    await expect(service.assertValidProjectWorktree(repoDir, tempRoot))
      .rejects.toMatchObject({ statusCode: 403, errorCode: 'INVALID_WORKTREE_PATH' })
  })

  it('guards dirty/unmerged worktrees on removal unless forced and blocks removing main', async () => {
    const project = { id: 'proj-2', name: 'demo', path: repoDir }
    const created = await service.createGitWorktree(project, { branch: 'feat/dirty-test' })

    // Cannot remove main worktree
    await expect(service.removeGitWorktree(repoDir, repoDir))
      .rejects.toMatchObject({ statusCode: 400, errorCode: 'CANNOT_REMOVE_MAIN_WORKTREE' })

    // Make an uncommitted change + new commit
    await fs.writeFile(path.join(created.path, 'notes.txt'), 'first\n', 'utf8')
    await git(['add', 'notes.txt'], created.path)
    await git(['commit', '-m', 'Add notes'], created.path)
    await fs.writeFile(path.join(created.path, 'dirty.txt'), 'uncommitted\n', 'utf8')

    const listed = await service.listGitWorktrees(repoDir)
    const wtInfo = listed.worktrees.find((item) => service.sameWorktreePath(item.path, created.path))
    expect(wtInfo).toMatchObject({ branch: 'feat/dirty-test', dirtyCount: 1, ahead: 1, managed: true, exists: true })

    // Non-forced remove fails with 409 and structured counts
    await expect(service.removeGitWorktree(repoDir, created.path, { force: false }))
      .rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'WORKTREE_DIRTY_OR_UNMERGED',
        dirtyCount: 1,
        unmergedCommits: 1,
      })

    // Forced remove with deleteBranch succeeds
    const removed = await service.removeGitWorktree(repoDir, created.path, { force: true, deleteBranch: true })
    expect(removed.ok).toBe(true)
    expect(removed.deletedBranch).toBe('feat/dirty-test')

    const afterList = await service.listGitWorktrees(repoDir)
    expect(afterList.worktrees).toHaveLength(1)
  })

  it('merges worktree back with merge/squash, aborts cleanly on conflicts, and supports prune', async () => {
    const project = { id: 'proj-3', name: 'demo', path: repoDir }
    const wt1 = await service.createGitWorktree(project, { branch: 'feat/merge-ok', baseBranch: 'main' })
    await fs.writeFile(path.join(wt1.path, 'feature.txt'), 'done\n', 'utf8')
    await git(['add', 'feature.txt'], wt1.path)
    await git(['commit', '-m', 'Add feature'], wt1.path)

    // Squash merge and auto-clean worktree + branch
    const mergeRes = await service.mergeGitWorktree(repoDir, wt1.path, {
      targetBranch: 'main',
      strategy: 'squash',
      commitMessage: 'Squash feat/merge-ok',
      removeAfter: true,
      deleteBranchAfter: true,
    })
    expect(mergeRes.ok).toBe(true)
    expect(mergeRes.alreadyUpToDate).toBe(false)
    expect(mergeRes.removedWorktree).toBe(true)
    expect(mergeRes.deletedBranch).toBe('feat/merge-ok')
    expect((await fs.readFile(path.join(repoDir, 'feature.txt'), 'utf8')).trim()).toBe('done')

    // Conflict scenario: edit README.md on both main and new worktree
    const wt2 = await service.createGitWorktree(project, { branch: 'feat/conflict', baseBranch: 'main' })
    await fs.writeFile(path.join(repoDir, 'README.md'), 'main version\n', 'utf8')
    await git(['add', 'README.md'], repoDir)
    await git(['commit', '-m', 'Update README on main'], repoDir)

    await fs.writeFile(path.join(wt2.path, 'README.md'), 'wt version\n', 'utf8')
    await git(['add', 'README.md'], wt2.path)
    await git(['commit', '-m', 'Update README on wt'], wt2.path)

    await expect(service.mergeGitWorktree(repoDir, wt2.path, { targetBranch: 'main', strategy: 'merge' }))
      .rejects.toMatchObject({ statusCode: 409, errorCode: 'MERGE_CONFLICT', conflicts: ['README.md'] })

    // Main repo must remain completely clean after aborted merge
    const mainStatus = await git(['status', '--porcelain'], repoDir)
    expect(mainStatus.stdout.toString('utf8').trim()).toBe('')

    // Simulate external deletion of wt2 and verify prune
    await fs.rm(wt2.path, { recursive: true, force: true })
    const pruned = await service.pruneGitWorktrees(repoDir)
    expect(pruned.worktrees).toHaveLength(1)
  }, 30_000)

  it('includes worktree metadata in composed system prompt workspace context', () => {
    const prompt = composeSystemPrompt({
      workspace: {
        id: 'p1',
        name: 'quickforge',
        root: '/worktrees/p1/wt-a',
        mainRoot: '/repos/quickforge',
        worktreeBranch: 'feat/demo',
        worktreeBaseBranch: 'main',
      },
    })
    expect(prompt).toContain('- Workspace root: /worktrees/p1/wt-a')
    expect(prompt).toContain('- Git worktree branch: feat/demo (base: main)')
    expect(prompt).toContain('- Main repository root: /repos/quickforge')
  })
})
