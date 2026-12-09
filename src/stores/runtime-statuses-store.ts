import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { BackgroundTaskStatus } from '@/lib/types'

interface RuntimeStatusesStore {
  statuses: Record<string, BackgroundTaskStatus>
  completedSessionIds: Set<string>
  setStatuses: Dispatch<SetStateAction<Record<string, BackgroundTaskStatus>>>
  setCompletedSessionIds: Dispatch<SetStateAction<Set<string>>>
}

export const useRuntimeStatusesStore = create<RuntimeStatusesStore>((set) => ({
  statuses: {},
  completedSessionIds: new Set<string>(),

  setStatuses: (value) =>
    set((state) => ({ statuses: typeof value === 'function' ? value(state.statuses) : value })),
  setCompletedSessionIds: (value) =>
    set((state) => ({
      completedSessionIds: typeof value === 'function' ? value(state.completedSessionIds) : value,
    })),
}))
