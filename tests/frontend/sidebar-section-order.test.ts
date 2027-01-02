import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SIDEBAR_SECTION_ORDER_STORAGE_KEY,
  loadSidebarSectionOrder,
  normalizeSidebarSectionOrder,
  reorderSidebarSections,
  saveSidebarSectionOrder,
} from '../../src/lib/sidebar-section-order'

function createLocalStorageMock(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial))
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key)
    },
    setItem: (key: string, value: string) => {
      values.set(key, String(value))
    },
  }
}

describe('sidebar section order', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createLocalStorageMock())
  })

  it('normalizes malformed, duplicate, partial, and foreign entries', () => {
    expect(normalizeSidebarSectionOrder(undefined)).toEqual(['bots', 'projects', 'tasks'])
    expect(normalizeSidebarSectionOrder(['tasks'])).toEqual(['bots', 'tasks', 'projects'])
    expect(normalizeSidebarSectionOrder(['tasks', 'foreign', 'tasks'])).toEqual(['bots', 'tasks', 'projects'])
    expect(normalizeSidebarSectionOrder('tasks')).toEqual(['bots', 'projects', 'tasks'])
    expect(normalizeSidebarSectionOrder(['projects', 'bots', 'tasks'])).toEqual(['projects', 'bots', 'tasks'])
  })

  it('loads a valid persisted order and falls back for invalid JSON', () => {
    globalThis.localStorage.setItem(SIDEBAR_SECTION_ORDER_STORAGE_KEY, JSON.stringify(['tasks', 'projects']))
    expect(loadSidebarSectionOrder()).toEqual(['bots', 'tasks', 'projects'])

    globalThis.localStorage.setItem(SIDEBAR_SECTION_ORDER_STORAGE_KEY, JSON.stringify(['projects', 'tasks', 'bots']))
    expect(loadSidebarSectionOrder()).toEqual(['projects', 'tasks', 'bots'])

    globalThis.localStorage.setItem(SIDEBAR_SECTION_ORDER_STORAGE_KEY, '{invalid')
    expect(loadSidebarSectionOrder()).toEqual(['bots', 'projects', 'tasks'])
  })

  it('saves only the normalized order', () => {
    saveSidebarSectionOrder(['tasks', 'unknown', 'tasks'])

    expect(globalThis.localStorage.getItem(SIDEBAR_SECTION_ORDER_STORAGE_KEY)).toBe('["bots","tasks","projects"]')
  })

  it('reorders only known top-level sections', () => {
    expect(reorderSidebarSections(['bots', 'projects', 'tasks'], 'projects', 'tasks')).toEqual(['bots', 'tasks', 'projects'])
    expect(reorderSidebarSections(['bots', 'tasks', 'projects'], 'tasks', 'projects')).toEqual(['bots', 'projects', 'tasks'])
    expect(reorderSidebarSections(['bots', 'projects', 'tasks'], 'bots', 'tasks')).toEqual(['projects', 'tasks', 'bots'])
    expect(reorderSidebarSections(['tasks'], 'project-entry-id', 'projects')).toEqual(['bots', 'tasks', 'projects'])
    expect(reorderSidebarSections(['tasks'], 'tasks', 'project-entry-id')).toEqual(['bots', 'tasks', 'projects'])
  })

  it('does not throw when storage access fails', () => {
    const blockedStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    } satisfies Storage

    expect(loadSidebarSectionOrder(blockedStorage)).toEqual(['bots', 'projects', 'tasks'])
    expect(() => saveSidebarSectionOrder(['tasks', 'projects'], blockedStorage)).not.toThrow()
  })
})
