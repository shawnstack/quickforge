import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import {
  createGitWorktreeApi,
  getGitStatus,
  getGitWorktrees,
  mergeGitWorktreeApi,
  removeGitWorktreeApi,
  type GitWorktreeApiError,
} from '@/components/workspace/workspace-api'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type { Api, Model } from '@earendil-works/pi-ai'

describe('worktree frontend api & deferred agent handoff', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('isolates git status cache by worktreePath and forwards query param', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input)
      calls.push(url)
      const isWt = url.includes('worktreePath=')
      return new Response(JSON.stringify({
        isGitRepository: true,
        branch: isWt ? 'qf/wt-1' : 'main',
        files: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const mainStatus = await getGitStatus('proj-cache-wt', undefined, { force: true })
    const wtStatus = await getGitStatus('proj-cache-wt', undefined, { worktreePath: '/wt/a' })

    expect(mainStatus.branch).toBe('main')
    expect(wtStatus.branch).toBe('qf/wt-1')
    expect(calls).toHaveLength(2)
    expect(calls[0]).not.toContain('worktreePath=')
    expect(calls[1]).toContain('worktreePath=%2Fwt%2Fa')

    // Subsequent cached read returns respective branch without hitting network
    const wtCached = await getGitStatus('proj-cache-wt', undefined, { worktreePath: '/wt/a' })
    expect(wtCached.branch).toBe('qf/wt-1')
    expect(calls).toHaveLength(2)
  })

  it('propagates structured 409 error fields for dirty remove and merge conflict', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input)
      if (url === '/api/git/worktrees' && init?.method === 'DELETE') {
        return new Response(JSON.stringify({
          error: 'Worktree has uncommitted changes',
          code: 'WORKTREE_DIRTY_OR_UNMERGED',
          dirtyCount: 2,
          unmergedCommits: 3,
          branch: 'qf/wt-dirty',
        }), { status: 409, headers: { 'content-type': 'application/json' } })
      }
      if (url === '/api/git/worktrees/merge') {
        return new Response(JSON.stringify({
          error: 'Merge conflict',
          code: 'MERGE_CONFLICT',
          conflicts: ['src/a.ts', 'src/b.ts'],
        }), { status: 409, headers: { 'content-type': 'application/json' } })
      }
      if (url.startsWith('/api/git/worktrees?')) {
        return new Response(JSON.stringify({ isGitRepository: true, mainBranch: 'main', worktrees: [] }), { status: 200 })
      }
      if (url === '/api/git/worktrees' && init?.method === 'POST') {
        return new Response(JSON.stringify({ path: '/wt/new', branch: 'feat/new', managed: true, createdAt: '2026-01-01T00:00:00Z' }), { status: 201 })
      }
      return new Response('{}', { status: 200 })
    }) as typeof fetch

    const list = await getGitWorktrees('p1')
    expect(list.isGitRepository).toBe(true)

    const created = await createGitWorktreeApi('p1', { branch: 'feat/new' })
    expect(created.branch).toBe('feat/new')

    let removeErr: GitWorktreeApiError | undefined
    try {
      await removeGitWorktreeApi('p1', '/wt/dirty')
    } catch (err) {
      removeErr = err as GitWorktreeApiError
    }
    expect(removeErr?.status).toBe(409)
    expect(removeErr?.code).toBe('WORKTREE_DIRTY_OR_UNMERGED')
    expect(removeErr?.dirtyCount).toBe(2)
    expect(removeErr?.unmergedCommits).toBe(3)

    let mergeErr: GitWorktreeApiError | undefined
    try {
      await mergeGitWorktreeApi('p1', '/wt/conflict', { strategy: 'merge' })
    } catch (err) {
      mergeErr = err as GitWorktreeApiError
    }
    expect(mergeErr?.status).toBe(409)
    expect(mergeErr?.code).toBe('MERGE_CONFLICT')
    expect(mergeErr?.conflicts).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it('forwards worktreeRequest when DeferredSessionAgent promotes on first prompt', async () => {
    const createAgent = vi.fn(async () => ({
      sessionId: 'real-1',
      setNextPromptCapabilities: vi.fn(),
      setNextPromptContextReferences: vi.fn(),
      setPromptMode: vi.fn(),
      prompt: vi.fn(async () => true),
      dispose: vi.fn(),
    }))

    const deferred = new DeferredSessionAgent({
      scope: 'project',
      project: { id: 'p1', name: 'demo', path: '/repo', lastOpenedAt: '2026-01-01T00:00:00Z' },
      worktreeRequest: { mode: 'new', branch: 'feat/deferred', baseBranch: 'main' },
      model: { id: 'm1', name: 'M1', provider: 'openai', api: 'openai-completions' } as Model<Api>,
      thinkingLevel: 'off',
      yoloMode: false,
      createAgent: createAgent as never,
    })

    await deferred.prompt('hello')

    expect(createAgent).toHaveBeenCalledTimes(1)
    const callOptions = (createAgent.mock.calls[0] as unknown[])[2] as { worktree?: unknown }
    expect(callOptions.worktree).toEqual({ mode: 'new', branch: 'feat/deferred', baseBranch: 'main' })
  })
})
