// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  GitChangedFile,
  GitCommitDetailResponse,
  GitFileDiffResponse,
  GitLogCommit,
  GitStatusResponse,
} from '@/components/workspace/workspace-types'
import {
  buildGitFileTree,
  reconcileCheckedPaths,
  splitLocalChangeGroups,
} from '@/components/git/git-workbench-tree'
import { computeCommitGraphRows } from '@/components/git/git-log-graph-layout'

const apiMocks = vi.hoisted(() => ({
  getGitFileDiff: vi.fn(),
  getGitLog: vi.fn(),
  getGitBranches: vi.fn(),
  getGitWorktrees: vi.fn(),
  getGitCommitDetail: vi.fn(),
  getGitCommitFileDiff: vi.fn(),
  commitGitChanges: vi.fn(),
  commitAndPushGitChanges: vi.fn(),
  generateGitCommitMessage: vi.fn(),
  pushGitBranch: vi.fn(),
  restoreGitFile: vi.fn(),
  restoreGitPaths: vi.fn(),
}))

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key, getDateLocale: () => 'en-US' }))
vi.mock('@/lib/pi-chat', () => ({
  initializePiStorage: vi.fn(async () => ({})),
  loadLastUsedSessionOptions: vi.fn(async () => ({})),
}))
vi.mock('@/components/workspace/workspace-api', () => apiMocks)
vi.mock('@/components/workspace/MonacoDiffViewer', () => ({
  MonacoDiffViewer: ({ path, oldContent, newContent }: { path: string; oldContent: string; newContent: string }) => (
    createElement('div', { 'data-testid': 'mock-monaco-diff', 'data-path': path }, `${oldContent}=>${newContent}`)
  ),
}))

import { GitWorkbenchLocalChanges } from '@/components/git/GitWorkbenchLocalChanges'
import { GitWorkbenchLog } from '@/components/git/GitWorkbenchLog'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('git-workbench pure algorithms', () => {
  it('compacts single-child intermediate directories like IDEA', () => {
    const files: GitChangedFile[] = [
      { path: 'src/components/git/A.tsx', status: 'modified' },
      { path: 'src/components/git/B.tsx', status: 'added' },
      { path: 'README.md', status: 'modified' },
    ]
    const tree = buildGitFileTree(files)
    expect(tree.dirs).toHaveLength(1)
    expect(tree.dirs[0].name).toBe('src/components/git')
    expect(tree.dirs[0].files.map((f) => f.fileName)).toEqual(['A.tsx', 'B.tsx'])
    expect(tree.files.map((f) => f.fileName)).toEqual(['README.md'])
  })

  it('preserves user check/uncheck decisions across status refreshes without swallowing intermediate state', () => {
    const initialFiles: GitChangedFile[] = [
      { path: 'a.ts', status: 'modified' },
      { path: 'b.ts', status: 'modified' },
      { path: 'u.ts', status: 'untracked' },
    ]
    const first = reconcileCheckedPaths(initialFiles, new Set(), new Set())
    expect([...first.checked].sort()).toEqual(['a.ts', 'b.ts'])

    const userChecked = new Set(['a.ts', 'u.ts'])
    const refreshedFiles: GitChangedFile[] = [
      { path: 'a.ts', status: 'modified' },
      { path: 'b.ts', status: 'modified' },
      { path: 'u.ts', status: 'untracked' },
      { path: 'c.ts', status: 'modified' },
      { path: 'u2.ts', status: 'untracked' },
    ]
    const next = reconcileCheckedPaths(refreshedFiles, userChecked, first.knownPaths)
    expect([...next.checked].sort()).toEqual(['a.ts', 'c.ts', 'u.ts'])

    const groups = splitLocalChangeGroups(refreshedFiles)
    expect(groups.changes.map((f) => f.path)).toEqual(['a.ts', 'b.ts', 'c.ts'])
    expect(groups.unversioned.map((f) => f.path)).toEqual(['u.ts', 'u2.ts'])
  })

  it('computes multi-lane DAG graph layout for branching and merge commits', () => {
    const commits: GitLogCommit[] = [
      { hash: 'm1', shortHash: 'm1', parents: ['p1', 'b1'], author: 'A', date: '2026-12-22', subject: 'merge', decorations: [] },
      { hash: 'b1', shortHash: 'b1', parents: ['root'], author: 'B', date: '2026-12-21', subject: 'branch', decorations: [] },
      { hash: 'p1', shortHash: 'p1', parents: ['root'], author: 'A', date: '2026-12-20', subject: 'main', decorations: [] },
      { hash: 'root', shortHash: 'root', parents: [], author: 'A', date: '2026-12-19', subject: 'root', decorations: [] },
    ]
    const { rows, maxLanes } = computeCommitGraphRows(commits)
    expect(maxLanes).toBeGreaterThanOrEqual(2)
    expect(rows[0].isMerge).toBe(true)
    expect(rows[0].bottomEdges.length).toBeGreaterThanOrEqual(2)
    expect(rows[1].lane).not.toBe(rows[2].lane)
  })
})

describe('git-workbench stale response guards (out-of-order resolution)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.clearAllMocks()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('ignores late-arriving file diff response after user switches to another file', async () => {
    const diffA = createDeferred<GitFileDiffResponse>()
    const diffB = createDeferred<GitFileDiffResponse>()
    apiMocks.getGitFileDiff.mockImplementation((_projectId: string, filePath: string) => {
      if (filePath === 'a.ts') return diffA.promise
      return diffB.promise
    })

    const status: GitStatusResponse = {
      isGitRepository: true,
      branch: 'main',
      counts: { staged: 0, unstaged: 2, untracked: 0, conflicts: 0, total: 2 },
      files: [
        { path: 'a.ts', status: 'modified', additions: 2, deletions: 1 },
        { path: 'b.ts', status: 'modified', additions: 5, deletions: 0 },
      ],
    }

    await act(async () => {
      root.render(createElement(GitWorkbenchLocalChanges, {
        projectId: 'p1',
        status,
        loading: false,
        onStatusChange: vi.fn(),
      }))
    })

    const rowB = Array.from(container.querySelectorAll('[role="button"]')).find((el) => el.textContent?.includes('b.ts')) as HTMLElement
    expect(rowB).toBeTruthy()

    await act(async () => {
      rowB.click()
    })

    await act(async () => {
      diffB.resolve({
        path: 'b.ts',
        status: 'modified',
        oldContent: 'old-b',
        newContent: 'new-b',
        language: 'typescript',
      })
      await Promise.resolve()
    })

    await act(async () => {
      diffA.resolve({
        path: 'a.ts',
        status: 'modified',
        oldContent: 'old-a',
        newContent: 'new-a',
        language: 'typescript',
      })
      await Promise.resolve()
    })

    const monaco = container.querySelector('[data-testid="mock-monaco-diff"]')
    expect(monaco?.getAttribute('data-path')).toBe('b.ts')
    expect(monaco?.textContent).toBe('old-b=>new-b')
  })

  it('ignores late-arriving commit detail response after user selects another commit', async () => {
    const detail1 = createDeferred<GitCommitDetailResponse>()
    const detail2 = createDeferred<GitCommitDetailResponse>()
    const commits: GitLogCommit[] = [
      { hash: '1111111', shortHash: '1111111', parents: ['2222222'], author: 'Alice', date: '2026-12-22T10:00:00Z', subject: 'First commit', decorations: [] },
      { hash: '2222222', shortHash: '2222222', parents: [], author: 'Bob', date: '2026-12-21T10:00:00Z', subject: 'Second commit', decorations: [] },
    ]

    apiMocks.getGitBranches.mockResolvedValue({ isGitRepository: true, branches: [], tags: [] })
    apiMocks.getGitWorktrees.mockResolvedValue({ isGitRepository: true, worktrees: [] })
    apiMocks.getGitLog.mockResolvedValue({ isGitRepository: true, commits, hasMore: false })
    apiMocks.getGitCommitDetail.mockImplementation((_projectId: string, hash: string) => {
      if (hash === '1111111') return detail1.promise
      return detail2.promise
    })

    await act(async () => {
      root.render(createElement(GitWorkbenchLog, {
        projectId: 'p1',
        refreshToken: 0,
      }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    const secondRow = Array.from(container.querySelectorAll('[role="button"]')).find((el) => el.textContent?.includes('Second commit')) as HTMLElement
    expect(secondRow).toBeTruthy()

    await act(async () => {
      secondRow.click()
    })

    await act(async () => {
      detail2.resolve({
        hash: '2222222',
        shortHash: '2222222',
        parents: [],
        author: 'Bob',
        email: 'bob@example.test',
        date: '2026-12-21T10:00:00Z',
        decorations: [],
        subject: 'Second commit',
        body: 'Body from commit 2',
        files: [{ path: 'second-file.ts', status: 'added', additions: 10, deletions: 0 }],
      })
      await Promise.resolve()
    })

    await act(async () => {
      detail1.resolve({
        hash: '1111111',
        shortHash: '1111111',
        parents: ['2222222'],
        author: 'Alice',
        email: 'alice@example.test',
        date: '2026-12-22T10:00:00Z',
        decorations: [],
        subject: 'First commit',
        body: 'Body from commit 1',
        files: [{ path: 'first-file.ts', status: 'modified', additions: 1, deletions: 1 }],
      })
      await Promise.resolve()
    })

    expect(container.textContent).toContain('Body from commit 2')
    expect(container.textContent).toContain('second-file.ts')
    expect(container.textContent).not.toContain('Body from commit 1')
  })
})
