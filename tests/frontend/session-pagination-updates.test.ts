// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HttpStorageBackend } from '../../src/lib/http-storage-backend'
import type { QuickForgeSessionMetadata, SidebarSessionSortMode, SidebarSessionViewMode } from '../../src/lib/types'
import {
  patchSessionTitleInPage,
  removeSessionFromPage,
  upsertSessionPage,
  type SessionPage,
} from '../../src/lib/session-list-updates'
import { REFRESH_SESSIONS_MERGE_MS, useSessionPagination } from '../../src/hooks/useSessionPagination'
import { useSessionsStore } from '../../src/stores/sessions-store'

const baseSession: QuickForgeSessionMetadata = {
  id: 'session-1',
  title: 'Fallback title',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastModified: '2026-01-02T00:00:00.000Z',
  messageCount: 1,
}

describe('session pagination local updates', () => {
  it('inserts a new session once and keeps the configured order', () => {
    const page = {
      items: [{ ...baseSession, id: 'older', lastModified: '2026-01-01T00:00:00.000Z' }],
      total: 1,
      loading: false,
    }

    const inserted = upsertSessionPage(page, baseSession, 'updatedAt')
    const repeated = upsertSessionPage(inserted, { ...baseSession, title: 'Updated fallback' }, 'updatedAt')

    expect(inserted.items.map((session) => session.id)).toEqual(['session-1', 'older'])
    expect(repeated.total).toBe(2)
    expect(repeated.items.filter((session) => session.id === 'session-1')).toHaveLength(1)
    expect(repeated.items[0].title).toBe('Updated fallback')
  })

  it('patches only the title without changing order or timestamps', () => {
    const page = {
      items: [baseSession, { ...baseSession, id: 'session-2', title: 'Second' }],
      total: 2,
      loading: false,
    }

    const patched = patchSessionTitleInPage(page, 'session-1', 'AI title')

    expect(patched.items.map((session) => session.id)).toEqual(['session-1', 'session-2'])
    expect(patched.items[0]).toEqual({ ...baseSession, title: 'AI title' })
    expect(patched.items[1]).toBe(page.items[1])
  })

  it('removes an existing session and decrements the total', () => {
    const page = {
      items: [baseSession, { ...baseSession, id: 'session-2', title: 'Second' }],
      total: 2,
      loading: false,
    }

    const removed = removeSessionFromPage(page, 'session-1')

    expect(removed.items.map((session) => session.id)).toEqual(['session-2'])
    expect(removed.total).toBe(1)
    expect(removed.items[0]).toBe(page.items[1])
  })

  it('returns the same page reference when removing a missing session', () => {
    const page = {
      items: [baseSession],
      total: 1,
      loading: false,
    }

    expect(removeSessionFromPage(page, 'missing-session')).toBe(page)
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

async function flushMicrotasks() {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve()
  }
}

describe('useSessionPagination 250ms merge window mode switch', () => {
  let container: HTMLDivElement
  let root: Root | null = null
  let nowSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useSessionsStore.setState({
      pinnedPage: { items: [], total: 0, loading: false } satisfies SessionPage,
      globalPage: { items: [], total: 0, loading: false } satisfies SessionPage,
      projectPages: {},
      projectTimelinePage: { items: [], total: 0, loading: false } satisfies SessionPage,
    })
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
    nowSpy.mockRestore()
  })

  it('does not swallow switching viewMode to timeline within the 250ms merge window', async () => {
    const projectPinned = deferred<{ values: QuickForgeSessionMetadata[]; total: number }>()
    const projectGlobal = deferred<{ values: QuickForgeSessionMetadata[]; total: number }>()
    const timelineSession: QuickForgeSessionMetadata = {
      ...baseSession,
      id: 'timeline-1',
      title: 'Timeline Session',
      scope: 'project',
      projectId: 'proj-1',
    }
    const staleGlobalSession: QuickForgeSessionMetadata = {
      ...baseSession,
      id: 'stale-global',
      title: 'Stale Global',
      scope: 'global',
    }
    const freshGlobalSession: QuickForgeSessionMetadata = {
      ...baseSession,
      id: 'fresh-global',
      title: 'Fresh Global',
      scope: 'global',
    }

    let pinnedCalls = 0
    let globalCalls = 0
    const fetchPaginatedFromIndex = vi.fn((
      _storeName: string,
      _indexName: string,
      options: { pinned?: string; scope?: string },
    ) => {
      if (options.pinned === 'only') {
        pinnedCalls += 1
        return pinnedCalls === 1 ? projectPinned.promise : Promise.resolve({ values: [], total: 0 })
      }
      if (options.scope === 'global') {
        globalCalls += 1
        return globalCalls === 1 ? projectGlobal.promise : Promise.resolve({ values: [freshGlobalSession], total: 1 })
      }
      if (options.scope === 'projects') {
        return Promise.resolve({ values: [timelineSession], total: 1 })
      }
      return Promise.resolve({ values: [], total: 0 })
    })
    const backendRef = { current: { fetchPaginatedFromIndex } as unknown as HttpStorageBackend }
    const expandedProjectIds = new Set<string>()

    function Harness({ viewMode, sortMode }: { viewMode: SidebarSessionViewMode; sortMode: SidebarSessionSortMode }) {
      useSessionPagination({
        backendRef,
        expandedProjectIds,
        viewMode,
        sortMode,
      })
      return null
    }

    await act(async () => {
      root?.render(createElement(Harness, { viewMode: 'project', sortMode: 'updatedAt' }))
      await flushMicrotasks()
    })
    expect(pinnedCalls).toBe(1)
    expect(globalCalls).toBe(1)

    nowSpy.mockReturnValue(1_000_000 + Math.floor(REFRESH_SESSIONS_MERGE_MS / 2))

    await act(async () => {
      root?.render(createElement(Harness, { viewMode: 'timeline', sortMode: 'updatedAt' }))
      await flushMicrotasks()
    })

    const timelineCalls = fetchPaginatedFromIndex.mock.calls.filter(
      (call) => (call[2] as { scope?: string }).scope === 'projects',
    )
    expect(timelineCalls).toHaveLength(1)
    expect(useSessionsStore.getState().projectTimelinePage.items.map((item) => item.id)).toEqual(['timeline-1'])
    expect(useSessionsStore.getState().projectTimelinePage.total).toBe(1)

    await act(async () => {
      projectPinned.resolve({ values: [], total: 0 })
      projectGlobal.resolve({ values: [staleGlobalSession], total: 1 })
      await flushMicrotasks()
    })

    expect(useSessionsStore.getState().globalPage.items.map((item) => item.id)).toEqual(['fresh-global'])
    expect(useSessionsStore.getState().projectTimelinePage.items.map((item) => item.id)).toEqual(['timeline-1'])
  })

  it('does not swallow switching sortMode within the 250ms merge window and ignores late stale responses', async () => {
    const staleUpdatedPinned = deferred<{ values: QuickForgeSessionMetadata[]; total: number }>()
    const staleUpdatedGlobal = deferred<{ values: QuickForgeSessionMetadata[]; total: number }>()
    const staleSession: QuickForgeSessionMetadata = {
      ...baseSession,
      id: 'updated-order-stale',
      title: 'Stale Updated Order',
      scope: 'global',
    }
    const createdSession: QuickForgeSessionMetadata = {
      ...baseSession,
      id: 'created-order-fresh',
      title: 'Created Order Fresh',
      scope: 'global',
    }

    let pinnedCalls = 0
    const fetchPaginatedFromIndex = vi.fn((
      _storeName: string,
      indexName: string,
      options: { pinned?: string; scope?: string },
    ) => {
      if (options.pinned === 'only') {
        pinnedCalls += 1
        return pinnedCalls === 1 ? staleUpdatedPinned.promise : Promise.resolve({ values: [], total: 0 })
      }
      if (options.scope === 'global' && indexName === 'lastModified') {
        return staleUpdatedGlobal.promise
      }
      if (options.scope === 'global' && indexName === 'createdAt') {
        return Promise.resolve({ values: [createdSession], total: 1 })
      }
      return Promise.resolve({ values: [], total: 0 })
    })
    const backendRef = { current: { fetchPaginatedFromIndex } as unknown as HttpStorageBackend }
    const expandedProjectIds = new Set<string>()

    function Harness({ viewMode, sortMode }: { viewMode: SidebarSessionViewMode; sortMode: SidebarSessionSortMode }) {
      useSessionPagination({
        backendRef,
        expandedProjectIds,
        viewMode,
        sortMode,
      })
      return null
    }

    await act(async () => {
      root?.render(createElement(Harness, { viewMode: 'project', sortMode: 'updatedAt' }))
      await flushMicrotasks()
    })

    nowSpy.mockReturnValue(1_000_000 + 50)

    await act(async () => {
      root?.render(createElement(Harness, { viewMode: 'project', sortMode: 'createdAt' }))
      await flushMicrotasks()
    })

    const createdAtCalls = fetchPaginatedFromIndex.mock.calls.filter(
      (call) => call[1] === 'createdAt' && (call[2] as { scope?: string }).scope === 'global',
    )
    expect(createdAtCalls).toHaveLength(1)
    expect(useSessionsStore.getState().globalPage.items.map((item) => item.id)).toEqual(['created-order-fresh'])

    await act(async () => {
      staleUpdatedPinned.resolve({ values: [], total: 0 })
      staleUpdatedGlobal.resolve({ values: [staleSession], total: 1 })
      await flushMicrotasks()
    })

    expect(useSessionsStore.getState().globalPage.items.map((item) => item.id)).toEqual(['created-order-fresh'])
  })
})
