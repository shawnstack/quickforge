import type { useSortable } from '@dnd-kit/sortable'
import type {
  BackgroundTaskStatus,
  ProjectInfo,
  QuickForgeSessionMetadata,
} from '@/lib/types'
import type { BotSidebarProps } from '../../bots/bots-data'
import type { SidebarSessionRowVariant } from './SidebarSessionRow'
import type { UpdateActionState } from '@/stores/update-check-store'

export type SidebarMenuPosition = { x: number; y: number }

export type HoveredSessionTipState = {
  sessionId: string
  x: number
  y: number
}

export type SidebarPinnedSessionItem = {
  session: QuickForgeSessionMetadata
  sourceName: string
}

export type SidebarTimelineSessionItem = {
  session: QuickForgeSessionMetadata
  projectName: string
}

export type SidebarSessionRowPropsFactory = (
  session: QuickForgeSessionMetadata,
  timeText: string,
) => {
  session: QuickForgeSessionMetadata
  selected: boolean
  loading: boolean
  deleting: boolean
  actionsSuppressed: boolean
  confirmingDelete: boolean
  sidebarOpen: boolean
  isMobile?: boolean
  timeText: string
  sessionTaskStatus: (session: QuickForgeSessionMetadata) => BackgroundTaskStatus
  completedSessionIds: Set<string>
  onLoadSession: (sessionId: string) => void
  onTogglePin: (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => void
  onRequestDelete: (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => void
  onConfirmDelete: (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => void
  onHoverTipEnter: (event: React.MouseEvent<HTMLElement>, sessionId: string) => void
  onHoverTipHide: (sessionId: string) => void
  onRowMouseLeave: (sessionId: string, deleting: boolean) => void
}

export type SidebarSectionDragHandleProps = {
  listeners: ReturnType<typeof useSortable>['listeners']
  attributes: ReturnType<typeof useSortable>['attributes']
  setActivatorNodeRef: ReturnType<typeof useSortable>['setActivatorNodeRef']
  isDragging: boolean
}

export type SidebarSessionRowVariantType = SidebarSessionRowVariant

export type ChatSidebarProps = {
  variant?: 'desktop' | 'mobile'
  projects: ProjectInfo[]
  expandedProjectIds: Set<string>
  activeProject?: ProjectInfo
  currentSessionId?: string
  loadingSessionId?: string
  globalSessions: QuickForgeSessionMetadata[]
  pinnedSessions: QuickForgeSessionMetadata[]
  pinnedHasMore: boolean
  pinnedLoading: boolean
  sessionsForProject: (projectId: string) => QuickForgeSessionMetadata[]
  projectTimelineSessions: QuickForgeSessionMetadata[]
  projectTimelineHasMore: boolean
  projectTimelineLoading: boolean
  projectTimelineAppending: boolean
  globalHasMore: boolean
  globalAppending: boolean
  onLoadMoreGlobal: () => Promise<boolean>
  onLoadMorePinned: () => void
  projectHasMore: (projectId: string) => boolean
  projectLoading: (projectId: string) => boolean
  projectAppending: (projectId: string) => boolean
  projectLoaded: (projectId: string) => boolean
  onLoadMoreProject: (projectId: string) => Promise<boolean>
  onLoadMoreProjectTimeline: () => Promise<boolean>
  sessionTaskStatus: (session: QuickForgeSessionMetadata) => BackgroundTaskStatus
  completedSessionIds: Set<string>
  selectingProject: boolean
  onToggleProjectExpanded: (projectId: string) => void
  onToggleAllProjectsExpanded: () => void
  onReorderProjects: (orderedIds: string[]) => void
  onSelectProjectDirectory?: () => void
  onStartNewProjectChat: (project: ProjectInfo) => void
  onOpenGlobalSkills: () => void
  onOpenMcp: () => void
  onOpenAgents: () => void
  onOpenScheduledTasks: () => void
  onOpenProjectSkills: (project: ProjectInfo) => void
  onOpenProjectInExplorer?: (project: ProjectInfo) => void
  onDeleteProject: (projectId: string) => void | Promise<void>
  onLoadSession: (sessionId: string) => void
  onTogglePinSession: (sessionId: string) => void
  onDeleteSession: (sessionId: string) => void | Promise<void>
  onStartNewDefaultChat: () => void
  onStartNewGlobalChat: () => void
  onOpenSettings: () => void
  currentServerUrl?: string
  currentServerAlias?: string
  onOpenServer?: () => void
  onOpenUpdate?: () => void
  onConfirmUpdate?: () => void
  onRetryUpdate?: () => void
  onClearUpdateError?: () => void
  onDismissUpdate?: () => void
  updateAvailable?: boolean
  latestVersion?: string
  currentVersion?: string
  updateAction?: UpdateActionState
  onWidthChange?: (width: number) => void
  currentSessionHoverInfo?: {
    sessionId?: string
    gitBranch?: string
    context?: {
      color: string
      label: string
      title: string
    }
  }
  botShell?: BotSidebarProps
}
