import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { BackgroundTaskStatus, ChatScope, ProjectInfo } from '@/lib/types'
import { randomId } from '@/lib/random-id'

interface AgentSessionStore {
  currentSessionId: string | undefined
  currentRuntimeScopeId: string
  currentTitle: string
  chatScope: ChatScope
  currentToolProject: ProjectInfo | undefined
  taskStatuses: Record<string, BackgroundTaskStatus>
  chatPanelRevision: number
  loadingSessionId: string | undefined

  setCurrentSessionId: Dispatch<SetStateAction<string | undefined>>
  setCurrentRuntimeScopeId: Dispatch<SetStateAction<string>>
  setCurrentTitle: Dispatch<SetStateAction<string>>
  setChatScope: Dispatch<SetStateAction<ChatScope>>
  setCurrentToolProject: Dispatch<SetStateAction<ProjectInfo | undefined>>
  setTaskStatuses: Dispatch<SetStateAction<Record<string, BackgroundTaskStatus>>>
  setChatPanelRevision: Dispatch<SetStateAction<number>>
  setLoadingSessionId: Dispatch<SetStateAction<string | undefined>>
}

export const useAgentSessionStore = create<AgentSessionStore>((set) => ({
  currentSessionId: undefined,
  currentRuntimeScopeId: randomId(),
  currentTitle: 'New chat',
  chatScope: 'global',
  currentToolProject: undefined,
  taskStatuses: {},
  chatPanelRevision: 0,
  loadingSessionId: undefined,

  setCurrentSessionId: (value) =>
    set((s) => ({ currentSessionId: typeof value === 'function' ? value(s.currentSessionId) : value })),
  setCurrentRuntimeScopeId: (value) =>
    set((s) => ({ currentRuntimeScopeId: typeof value === 'function' ? value(s.currentRuntimeScopeId) : value })),
  setCurrentTitle: (value) =>
    set((s) => ({ currentTitle: typeof value === 'function' ? value(s.currentTitle) : value })),
  setChatScope: (value) =>
    set((s) => ({ chatScope: typeof value === 'function' ? value(s.chatScope) : value })),
  setCurrentToolProject: (value) =>
    set((s) => ({ currentToolProject: typeof value === 'function' ? value(s.currentToolProject) : value })),
  setTaskStatuses: (value) =>
    set((s) => ({ taskStatuses: typeof value === 'function' ? value(s.taskStatuses) : value })),
  setChatPanelRevision: (value) =>
    set((s) => ({ chatPanelRevision: typeof value === 'function' ? value(s.chatPanelRevision) : value })),
  setLoadingSessionId: (value) =>
    set((s) => ({ loadingSessionId: typeof value === 'function' ? value(s.loadingSessionId) : value })),
}))
