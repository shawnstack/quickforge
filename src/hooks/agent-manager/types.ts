import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { AgentMessage, AgentState } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { ServerAgent, ServerAgentContextCompaction } from '@/lib/server-agent'
import type { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type {
  AgentAccessMode,
  BackgroundTask,
  BackgroundTaskStatus,
  ChatScope,
  ProjectInfo,
  QuickForgeSessionMetadata,
  SessionWorktree,
  SessionWorktreeRequest,
} from '@/lib/types'

export type PiStorageInstance = Awaited<ReturnType<typeof import('@/lib/pi-chat').initializePiStorage>>

export type CreateAgentInitialState = Partial<AgentState> & {
  contextCompaction?: ServerAgentContextCompaction | null
}

export interface CreateAgentPublicOptions {
  scope?: ChatScope
  project?: ProjectInfo
  worktree?: SessionWorktreeRequest | null
  attachToView?: boolean
  shouldAttachToView?: () => boolean
  createdAt?: string
  title?: string
  accessMode?: AgentAccessMode
  yoloMode?: boolean
  refreshSessions?: boolean
}

export interface CreateAgentInternalOptions extends CreateAgentPublicOptions {
  source?: 'acp'
  handoffMessages?: AgentMessage[]
}

export interface StartDeferredSessionOptions {
  scope: ChatScope
  project?: ProjectInfo
  worktreeRequest?: SessionWorktreeRequest | null
  shouldAttachToView?: () => boolean
}

export interface LoadSessionHints {
  title?: string
  createdAt?: string
  scope?: ChatScope
  projectId?: string
  source?: 'acp'
}

export interface AgentManagerDeps {
  storageRef: MutableRefObject<PiStorageInstance | null>
  activeModelRef: MutableRefObject<Model<Api>>
  agentAccessModeRef: MutableRefObject<AgentAccessMode>
  activeProjectRef: MutableRefObject<ProjectInfo | undefined>
  defaultWorkspaceRef: MutableRefObject<ProjectInfo | undefined>
  setAgentAccessMode: Dispatch<SetStateAction<AgentAccessMode>>
  switchActiveProject: (projectId: string) => Promise<ProjectInfo>
  sessions: QuickForgeSessionMetadata[]
  refreshSessions: (opts?: { broadcast?: boolean }) => Promise<void>
  updateSessionTitle: (sessionId: string, title: string) => void
  onTaskComplete?: (sessionId: string, title: string, status: BackgroundTaskStatus) => void
}

export interface AgentManager {
  agentRef: MutableRefObject<ServerAgent | DeferredSessionAgent | null>
  taskMapRef: MutableRefObject<Map<string, BackgroundTask>>
  currentSessionIdRef: MutableRefObject<string | undefined>
  currentRuntimeScopeIdRef: MutableRefObject<string>
  currentChatScopeRef: MutableRefObject<ChatScope>

  agent: ServerAgent | DeferredSessionAgent | null
  currentSessionId: string | undefined
  currentRuntimeScopeId: string
  currentTitle: string
  chatScope: ChatScope
  currentToolProject: ProjectInfo | undefined
  currentWorktree: SessionWorktree | null
  taskStatuses: Record<string, BackgroundTaskStatus>
  chatPanelRevision: number
  loadingSessionId: string | undefined

  createAgent: (
    initialState?: CreateAgentInitialState,
    sessionId?: string,
    options?: CreateAgentPublicOptions,
  ) => Promise<ServerAgent>
  startDeferredSession: (options: StartDeferredSessionOptions) => Promise<DeferredSessionAgent>
  setDeferredWorktreeRequest: (request: SessionWorktreeRequest | null) => void
  loadSession: (
    sessionId: string,
    hints?: LoadSessionHints,
  ) => Promise<boolean>
  syncSessionUI: (task: BackgroundTask) => Promise<void>
  updateCurrentAgentModel: (model: Model<Api>) => void
  setCurrentTitleRef: (title: string) => void

  setChatPanelRevision: Dispatch<SetStateAction<number>>
}
