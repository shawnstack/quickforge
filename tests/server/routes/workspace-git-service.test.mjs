import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  listGitStatus,
  normalizeCommitMessage,
  restoreAllGitChanges,
  restoreGitPath,
  stageAllGitChanges,
  stageGitPath,
  unstageAllGitChanges,
  unstageGitPath,
} from '../../../server/routes/workspace-git-service.mjs'
import {
  parseGitNumstatZ,
  parseGitStatus,
  parseGitStatusHead,
} from '../../../server/routes/workspace-git/query.mjs'

function runGitSync(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  })
}

const tempDirs = []

function createTempGitRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'qf-git-svc-'))
  tempDirs.push(dir)
  runGitSync(dir, ['init'])
  return dir
}

describe('normalizeCommitMessage', () => {
  it('超长提交信息报 400，并把实际长度报出来', () => {
    let outcome
    try {
      outcome = normalizeCommitMessage('a'.repeat(4100))
    } catch (error) {
      outcome = error
    }
    expect(outcome).toBeInstanceOf(Error)
    expect(outcome.statusCode).toBe(400)
    expect(outcome.message).toContain('4100')
  })

  it('正好 4000 字符原样通过，一个字都不动', () => {
    const message = 'b'.repeat(4000)
    expect(normalizeCommitMessage(message)).toBe(message)
  })

  it('CRLF 归一化成 LF 的既有行为不变', () => {
    expect(normalizeCommitMessage('标题\r\n\r\n正文\r结束')).toBe('标题\n\n正文\n结束')
  })

  it('空信息仍然报 400', () => {
    let outcome
    try {
      outcome = normalizeCommitMessage('   ')
    } catch (error) {
      outcome = error
    }
    expect(outcome).toBeInstanceOf(Error)
    expect(outcome.statusCode).toBe(400)
  })
})

describe('workspace git numstat rename and unborn HEAD handling', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop(), { recursive: true, force: true })
    }
  })

  it('parses -z numstat records for text/binary renames and normal files without inserting empty keys', () => {
    const raw = Buffer.from([
      '4\t2\t',
      'src/old.js',
      'src/new.js',
      '-\t-\t',
      'bin/a.png',
      'bin/b.png',
      '1\t0\tREADME.md',
      '',
    ].join('\0'), 'utf8')
    const map = parseGitNumstatZ(raw)
    expect(map.has('')).toBe(false)
    expect(map.get('src/new.js')).toEqual({ additions: 4, deletions: 2 })
    expect(map.get('README.md')).toEqual({ additions: 1, deletions: 0 })
    expect(map.has('bin/b.png')).toBe(false)
    expect(map.size).toBe(2)
  })

  it('reports accurate additions/deletions for renamed and modified files under -z without empty-key pollution', async () => {
    const repoDir = createTempGitRepo()
    const baseLines = Array.from({ length: 12 }, (_, idx) => `line-${idx + 1}`).join('\n') + '\n'
    writeFileSync(path.join(repoDir, 'old-name.txt'), baseLines, 'utf8')
    runGitSync(repoDir, ['add', 'old-name.txt'])
    runGitSync(repoDir, ['commit', '-m', 'initial commit'])

    runGitSync(repoDir, ['mv', 'old-name.txt', 'new-name.txt'])
    const updatedLines = [
      ...Array.from({ length: 11 }, (_, idx) => `line-${idx + 1}`),
      'line-12-edited',
      'line-13-added',
      'line-14-added',
    ].join('\n') + '\n'
    writeFileSync(path.join(repoDir, 'new-name.txt'), updatedLines, 'utf8')

    const status = await listGitStatus({ workspaceRoot: repoDir }, { bypassInFlight: true })
    const renamed = status.files.find((file) => file.path === 'new-name.txt')
    expect(renamed).toBeTruthy()
    expect(renamed.status).toBe('renamed')
    expect(renamed.oldPath).toBe('old-name.txt')
    expect(renamed.additions).toBe(3)
    expect(renamed.deletions).toBe(1)
    expect(status.files.some((file) => file.path === '')).toBe(false)
  })

  it('unstages individual and all staged files on an unborn HEAD repository without failing', async () => {
    const repoDir = createTempGitRepo()
    const context = { workspaceRoot: repoDir }
    writeFileSync(path.join(repoDir, 'a.txt'), 'alpha\n', 'utf8')
    mkdirSync(path.join(repoDir, 'nested'), { recursive: true })
    writeFileSync(path.join(repoDir, 'nested', 'b.txt'), 'beta\n', 'utf8')

    await stageAllGitChanges(context)
    const afterUnstageOne = await unstageGitPath(context, 'a.txt')
    const fileA = afterUnstageOne.files.find((file) => file.path === 'a.txt')
    const fileB = afterUnstageOne.files.find((file) => file.path === 'nested/b.txt')
    expect(fileA?.status).toBe('untracked')
    expect(fileA?.staged).toBe(false)
    expect(fileB?.staged).toBe(true)

    const afterUnstageAll = await unstageAllGitChanges(context)
    expect(afterUnstageAll.counts.staged).toBe(0)
    expect(afterUnstageAll.files.every((file) => file.status === 'untracked')).toBe(true)
    expect(existsSync(path.join(repoDir, 'a.txt'))).toBe(true)
    expect(existsSync(path.join(repoDir, 'nested', 'b.txt'))).toBe(true)
  })

  it('restores staged files on an unborn HEAD repository instead of silently succeeding with stale files', async () => {
    const repoDir = createTempGitRepo()
    const context = { workspaceRoot: repoDir }
    writeFileSync(path.join(repoDir, 'single.txt'), 'one\n', 'utf8')
    await stageGitPath(context, 'single.txt')

    const afterRestoreOne = await restoreGitPath(context, 'single.txt')
    expect(afterRestoreOne.files).toEqual([])
    expect(existsSync(path.join(repoDir, 'single.txt'))).toBe(false)

    writeFileSync(path.join(repoDir, 'staged.txt'), 'staged\n', 'utf8')
    writeFileSync(path.join(repoDir, 'untracked.txt'), 'untracked\n', 'utf8')
    await stageGitPath(context, 'staged.txt')

    const afterRestoreAll = await restoreAllGitChanges(context)
    expect(afterRestoreAll.files).toEqual([])
    expect(existsSync(path.join(repoDir, 'staged.txt'))).toBe(false)
    expect(existsSync(path.join(repoDir, 'untracked.txt'))).toBe(false)
  })

  it('consumes original source paths for copied entries in -z status output without corrupting subsequent files', () => {
    const raw = Buffer.from([
      '## main',
      'C  copied.txt',
      'source.txt',
      'CM copied-mod.txt',
      'origin/base.txt',
      ' M next.txt',
      '',
    ].join('\0'), 'utf8')

    const files = parseGitStatus(raw)
    expect(files.map((file) => file.path)).toEqual(['copied-mod.txt', 'copied.txt', 'next.txt'])
    expect(files.find((file) => file.path === 'copied.txt')).toMatchObject({
      path: 'copied.txt',
      oldPath: 'source.txt',
      status: 'added',
      staged: true,
      unstaged: false,
    })
    expect(files.find((file) => file.path === 'copied-mod.txt')).toMatchObject({
      path: 'copied-mod.txt',
      oldPath: 'origin/base.txt',
      status: 'added',
      staged: true,
      unstaged: true,
    })
  })

  it('strips upstream tracking suffixes from unborn HEAD status headers', async () => {
    expect(parseGitStatusHead(Buffer.from('## No commits yet on main...origin/main\0', 'utf8'))).toEqual({
      branch: 'main',
      detached: false,
    })
    expect(parseGitStatusHead(Buffer.from('## No commits yet on feat/init...origin/feat/init [gone]\0', 'utf8'))).toEqual({
      branch: 'feat/init',
      detached: false,
    })

    const repoDir = createTempGitRepo()
    const currentBranch = runGitSync(repoDir, ['symbolic-ref', '--short', 'HEAD']).trim()
    runGitSync(repoDir, ['remote', 'add', 'origin', 'https://example.invalid/repo.git'])
    runGitSync(repoDir, ['config', `branch.${currentBranch}.remote`, 'origin'])
    runGitSync(repoDir, ['config', `branch.${currentBranch}.merge`, `refs/heads/${currentBranch}`])

    const status = await listGitStatus({ workspaceRoot: repoDir }, { includeFileStats: false, bypassInFlight: true })
    expect(status).toMatchObject({
      isGitRepository: true,
      branch: currentBranch,
      detached: false,
    })
  })
})
