import { create } from 'zustand'
import type { SessionPage } from '@/lib/session-list-updates'

type SessionPageUpdate = SessionPage | ((prev: SessionPage) => SessionPage)
type ProjectPagesUpdate = Record<string, SessionPage> | ((prev: Record<string, SessionPage>) => Record<string, SessionPage>)

function resolveUpdate<T>(update: T | ((prev: T) => T), prev: T): T {
  return typeof update === 'function' ? (update as (prev: T) => T)(prev) : update
}

interface SessionsStore {
  pinnedPage: SessionPage
  globalPage: SessionPage
  globalLoaded: boolean
  projectPages: Record<string, SessionPage>
  projectTimelinePage: SessionPage
  setPinnedPage: (update: SessionPageUpdate) => void
  setGlobalPage: (update: SessionPageUpdate) => void
  setGlobalLoaded: (loaded: boolean) => void
  setProjectPages: (update: ProjectPagesUpdate) => void
  setProjectTimelinePage: (update: SessionPageUpdate) => void
}

export const useSessionsStore = create<SessionsStore>((set) => ({
  pinnedPage: { items: [], total: 0, loading: false },
  globalPage: { items: [], total: 0, loading: false },
  globalLoaded: false,
  projectPages: {},
  projectTimelinePage: { items: [], total: 0, loading: false },

  setPinnedPage: (update) => {
    set((state) => ({ pinnedPage: resolveUpdate(update, state.pinnedPage) }))
  },
  setGlobalPage: (update) => {
    set((state) => ({ globalPage: resolveUpdate(update, state.globalPage) }))
  },
  setGlobalLoaded: (loaded) => {
    set({ globalLoaded: loaded })
  },
  setProjectPages: (update) => {
    set((state) => ({ projectPages: resolveUpdate(update, state.projectPages) }))
  },
  setProjectTimelinePage: (update) => {
    set((state) => ({ projectTimelinePage: resolveUpdate(update, state.projectTimelinePage) }))
  },
}))
