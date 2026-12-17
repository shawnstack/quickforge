import type { SessionMetadata, SessionData } from '@/storage'
import type { ServerAgent } from '@/lib/server-agent/agent'
import type { ServerAgentContextCompaction } from '@/lib/server-agent-types'
import type { AgentAccessMode } from './agent-access-mode'
import { t } from './i18n'

export type { AgentAccessMode } from './agent-access-mode'
export { agentAccessModeFromYoloMode, normalizeAgentAccessMode, agentAccessModeToYoloMode } from './agent-access-mode'
export type {
  ProjectWorktreeConfig,
  ProjectWorktreeDefaultMode,
  SessionWorktree,
  SessionWorktreeRequest,
  WorktreeNewSessionMode,
} from './worktree-types'
import type { ProjectWorktreeConfig, SessionWorktree } from './worktree-types'
export type { SshExecutionTarget, SshRemoteInfo } from './ssh-types'
import type { SshExecutionTarget } from './ssh-types'

export type BackgroundTaskStatus = 'running' | 'idle' | 'error' | 'aborted'

export type ChatScope = 'global' | 'project'

export type SidebarSessionViewMode = 'project' | 'timeline'

export type SidebarSessionSortMode = 'updatedAt' | 'createdAt'

export type ProjectInfo = {
  id: string
  name: string
  path: string
  lastOpenedAt: string
  sortOrder?: number
  skills?: string[]
  commandDir?: string
  kind?: 'bot'
  remote?: SshExecutionTarget
  worktree?: ProjectWorktreeConfig
}

export type SkillsScope = 'global' | 'project'

export type SkillSummary = {
  name: string
  displayName?: string
  description?: string
  version?: string
  tags?: string[]
  triggers?: string[]
  entry?: string
  source?: string
  license?: string
  compatibility?: string
  allowedTools?: string
  metadata?: Record<string, string>
}

export type RestoredDraft = {
  id: number
  sessionId?: string
  text: string
  attachments?: unknown[]
}

export type SessionTitleSource = 'default' | 'fallback' | 'ai' | 'manual'

export type QuickForgeSessionMetadata = SessionMetadata & {
  scope?: ChatScope
  projectId?: string
  worktree?: SessionWorktree
  executionTarget?: SshExecutionTarget
  source?: 'acp'
  titleSource?: SessionTitleSource
  accessMode?: AgentAccessMode
  yoloMode?: boolean
  taskStatus?: BackgroundTaskStatus
  taskStartedAt?: string
  taskFinishedAt?: string
  contextCompaction?: ServerAgentContextCompaction | null
  pinnedAt?: string
  archivedAt?: string
}

export type QuickForgeSessionData = SessionData & {
  scope?: ChatScope
  projectId?: string
  worktree?: SessionWorktree
  executionTarget?: SshExecutionTarget
  source?: 'acp'
  titleSource?: SessionTitleSource
  accessMode?: AgentAccessMode
  yoloMode?: boolean
  taskStatus?: BackgroundTaskStatus
  taskStartedAt?: string
  taskFinishedAt?: string
  contextCompaction?: ServerAgentContextCompaction | null
  pinnedAt?: string
  archivedAt?: string
}

export type BackgroundTask = {
  sessionId: string
  agent: ServerAgent
  scope: ChatScope
  project?: ProjectInfo
  worktree?: SessionWorktree | null
  title: string
  createdAt?: string
  status: BackgroundTaskStatus
  startedAt?: string
  finishedAt?: string
  lastAccessedAt?: number
  unsubscribe: () => void
}

export function sessionTitle(title: string) {
  return title === 'New chat' ? t('newChat') : title
}
