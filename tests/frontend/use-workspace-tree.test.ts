import { beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, hooks } from './settings-react-harness'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const readExpandedCacheMock = vi.fn()
const writeExpandedCacheMock = vi.fn(async () => {})
const readDirectoryCacheMock = vi.fn(async () => null)
const writeDirectoryCacheMock = vi.fn(async () => {})
const getWorkspaceChildrenMock = vi.fn(async () => ({
  entries: [],
  nextCursor: null,
  truncated: false,
}))
const searchWorkspaceMock = vi.fn(async () => ({
  entries: [],
  truncated: false,
}))

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...hooks,
  useReducer: <S, A>(reducer: (state: S, action: A) => S, initial: S) => {
    const index = harness.cursor++
    if (!(index in harness.states)) harness.states[index] = initial
    const dispatch = (action: A) => {
      harness.states[index] = reducer(harness.states[index] as S, action)
    }
    return [harness.states[index] as S, dispatch]
  },
}))

vi.mock('@/lib/server-cache-key', () => ({
  resolveServerCacheKey: () => 'server-test',
}))

vi.mock('@/lib/workspace-cache', () => ({
  isWorkspaceDirectoryCacheFresh: () => false,
  readWorkspaceDirectoryCache: (...args: unknown[]) => readDirectoryCacheMock(...args),
  readWorkspaceExpandedCache: (...args: unknown[]) => readExpandedCacheMock(...args),
  writeWorkspaceDirectoryCache: (...args: unknown[]) => writeDirectoryCacheMock(...args),
  writeWorkspaceExpandedCache: (...args: unknown[]) => writeExpandedCacheMock(...args),
}))

vi.mock('@/components/workspace/workspace-api', () => ({
  getWorkspaceChildren: (...args: unknown[]) => getWorkspaceChildrenMock(...args),
  searchWorkspace: (...args: unknown[]) => searchWorkspaceMock(...args),
}))

import { useWorkspaceTree } from '@/components/workspace/useWorkspaceTree'
import { createWorkspaceInspectorProjectGuard } from '@/components/workspace/workspace-inspector-tabs'

function createHookOptions(projectId = 'proj-1', open = true) {
  const guard = createWorkspaceInspectorProjectGuard()
  guard.token(projectId)
  return {
    projectId,
    open,
    projectGuardRef: { current: guard },
    projectReset: {
      gitControllerRef: { current: null },
      setChanges: vi.fn(),
      setGitBranch: vi.fn(),
      setGitError: vi.fn(),
      setGitLoadStatus: vi.fn(),
      setIsGitRepository: vi.fn(),
    },
  }
}

function flushEffects() {
  const effects = [...harness.effects]
  harness.effects = []
  for (const effect of effects) effect()
}

describe('useWorkspaceTree expanded cache merge & root revealPath filter reset', () => {
  beforeEach(() => {
    harness.reset()
    readExpandedCacheMock.mockReset()
    writeExpandedCacheMock.mockReset()
    readDirectoryCacheMock.mockClear()
    writeDirectoryCacheMock.mockClear()
    getWorkspaceChildrenMock.mockClear()
    searchWorkspaceMock.mockClear()
  })

  it('merges async expanded cache with concurrent toggleTreeDirectory and revealPath expansions', async () => {
    const cacheDeferred = createDeferred<{ expandedPaths: string[] } | null>()
    readExpandedCacheMock.mockReturnValueOnce(cacheDeferred.promise)

    const options = createHookOptions('proj-1', true)

    harness.begin()
    const initial = useWorkspaceTree(options)
    flushEffects()
    expect(readExpandedCacheMock).toHaveBeenCalledTimes(1)

    initial.toggleTreeDirectory('docs')
    harness.begin()
    const afterToggle = useWorkspaceTree(options)
    afterToggle.revealPath('src/nested/file.ts')

    cacheDeferred.resolve({ expandedPaths: ['cached-dir', 'src'] })
    await Promise.resolve()
    await Promise.resolve()

    harness.begin()
    const final = useWorkspaceTree(options)
    expect([...final.expandedPaths].sort()).toEqual(['cached-dir', 'docs', 'src', 'src/nested'])
  })

  it('clears non-empty filter when revealPath targets a root-level file', () => {
    readExpandedCacheMock.mockResolvedValueOnce(null)
    const options = createHookOptions('proj-1', true)

    harness.begin()
    const first = useWorkspaceTree(options)
    first.setFilter('package')

    harness.begin()
    const filtered = useWorkspaceTree(options)
    expect(filtered.filter).toBe('package')

    filtered.revealPath('package.json')

    harness.begin()
    const revealed = useWorkspaceTree(options)
    expect(revealed.filter).toBe('')
  })
})
