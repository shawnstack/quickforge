import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { sessionTitle } from '@/lib/types'
import type {
  BackgroundTaskStatus,
  ProjectInfo,
  QuickForgeSessionMetadata,
  SidebarSessionSortMode,
  SidebarSessionViewMode,
} from '@/lib/types'
import {
  projectMenuHeight,
  projectMenuWidth,
  viewSortMenuHeight,
  viewSortMenuWidth,
} from './sidebar-utils'
import type {
  HoveredSessionTipState,
  SidebarMenuPosition,
  SidebarPinnedSessionItem,
  SidebarSessionRowPropsFactory,
} from './sidebar-types'

type UseSidebarInteractionsOptions = {
  isMobile: boolean
  sidebarOpen: boolean
  projects: ProjectInfo[]
  projectNameById: Map<string, string>
  pinnedSessionItems: SidebarPinnedSessionItem[]
  sessionsForProject: (projectId: string) => QuickForgeSessionMetadata[]
  projectTimelineSessions: QuickForgeSessionMetadata[]
  globalSessions: QuickForgeSessionMetadata[]
  currentSessionId?: string
  loadingSessionId?: string
  sessionViewMode: SidebarSessionViewMode
  sessionTaskStatus: (session: QuickForgeSessionMetadata) => BackgroundTaskStatus
  completedSessionIds: Set<string>
  deleteSessionFadeMs: number
  sessionHoverTipDelayMs: number
  collapseTimelineSessions: () => void
  onSessionViewModeChange: (mode: SidebarSessionViewMode) => void
  onSessionSortModeChange: (mode: SidebarSessionSortMode) => void
  onDeleteProject: (projectId: string) => void | Promise<void>
  onLoadSession: (sessionId: string) => void
  onTogglePinSession: (sessionId: string) => void
  onDeleteSession: (sessionId: string) => void | Promise<void>
}

/** 管理侧栏搜索、悬停提示、项目/排序浮层菜单及项目/会话删除确认交互状态。 */
export function useSidebarInteractions({
  isMobile,
  sidebarOpen,
  projects,
  projectNameById,
  pinnedSessionItems,
  sessionsForProject,
  projectTimelineSessions,
  globalSessions,
  currentSessionId,
  loadingSessionId,
  sessionViewMode,
  sessionTaskStatus,
  completedSessionIds,
  deleteSessionFadeMs,
  sessionHoverTipDelayMs,
  collapseTimelineSessions,
  onSessionViewModeChange,
  onSessionSortModeChange,
  onDeleteProject,
  onLoadSession,
  onTogglePinSession,
  onDeleteSession,
}: UseSidebarInteractionsOptions) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [projectMenuId, setProjectMenuId] = useState<string | null>(null)
  const [projectMenuPosition, setProjectMenuPosition] = useState<SidebarMenuPosition | null>(null)
  const [viewSortMenuOpen, setViewSortMenuOpen] = useState(false)
  const [viewSortMenuPosition, setViewSortMenuPosition] = useState<SidebarMenuPosition | null>(null)
  const [confirmingDeleteProjectId, setConfirmingDeleteProjectId] = useState<string | null>(null)
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null)
  const [suppressedSessionActionsId, setSuppressedSessionActionsId] = useState<string | null>(null)
  const [confirmingDeleteSessionId, setConfirmingDeleteSessionId] = useState<string | null>(null)
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null)
  const [hoveredSessionTip, setHoveredSessionTip] = useState<HoveredSessionTipState | null>(null)
  const deleteAnimationTimeoutRef = useRef<number | null>(null)
  const projectDeleteAnimationTimeoutRef = useRef<number | null>(null)
  const hoverTipTimerRef = useRef<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const openProjectMenuProject = useMemo(
    () => projects.find((project) => project.id === projectMenuId),
    [projectMenuId, projects],
  )

  const searchableSessions = useMemo(() => {
    const pinned = pinnedSessionItems.map(({ session, sourceName }) => ({ session, projectName: sourceName }))
    const projectSessions = projects.flatMap((project) =>
      sessionsForProject(project.id).map((session) => ({ session, projectName: project.name })),
    )
    const timeline = projectTimelineSessions.map((session) => ({
      session,
      projectName: session.projectId ? projectNameById.get(session.projectId) ?? t('unknownProject') : t('unknownProject'),
    }))
    const global = globalSessions.map((session) => ({ session, projectName: '' }))
    const seen = new Set<string>()
    return [...pinned, ...projectSessions, ...timeline, ...global].filter(({ session }) => {
      if (seen.has(session.id)) return false
      seen.add(session.id)
      return true
    })
  }, [globalSessions, pinnedSessionItems, projectNameById, projectTimelineSessions, projects, sessionsForProject])

  const searchResults = searchQuery.trim()
    ? searchableSessions
      .filter(({ session, projectName }) =>
        `${sessionTitle(session.title)} ${projectName}`.toLowerCase().includes(searchQuery.trim().toLowerCase()),
      )
      .slice(0, 8)
    : []

  const openSearch = () => {
    setSearchOpen(true)
    window.setTimeout(() => searchInputRef.current?.focus(), 0)
  }

  const selectSearchResult = (sessionId: string) => {
    onLoadSession(sessionId)
    setSearchOpen(false)
    setSearchQuery('')
  }

  const clearHoverTipTimer = () => {
    if (hoverTipTimerRef.current !== null) {
      window.clearTimeout(hoverTipTimerRef.current)
      hoverTipTimerRef.current = null
    }
  }

  const dismissOverlaysForDrag = useCallback(() => {
    setProjectMenuId(null)
    setProjectMenuPosition(null)
    if (hoverTipTimerRef.current !== null) {
      window.clearTimeout(hoverTipTimerRef.current)
      hoverTipTimerRef.current = null
    }
    setHoveredSessionTip(null)
  }, [])

  const showSessionHoverTip = (event: React.MouseEvent<HTMLElement>, sessionId: string) => {
    if (isMobile) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.max(8, Math.min(rect.right + 8, window.innerWidth - 392))
    const y = rect.top + rect.height / 2
    clearHoverTipTimer()
    hoverTipTimerRef.current = window.setTimeout(() => {
      hoverTipTimerRef.current = null
      setHoveredSessionTip({ sessionId, x, y })
    }, sessionHoverTipDelayMs)
  }

  const hideSessionHoverTip = (sessionId: string) => {
    clearHoverTipTimer()
    setHoveredSessionTip((current) => current?.sessionId === sessionId ? null : current)
  }

  const handleSessionRowMouseLeave = (sessionId: string, deleting: boolean) => {
    setSuppressedSessionActionsId((current) => current === sessionId ? null : current)
    if (!deleting) {
      setConfirmingDeleteSessionId((current) => current === sessionId ? null : current)
    }
    hideSessionHoverTip(sessionId)
  }

  const openProjectMenu = (event: React.MouseEvent<HTMLButtonElement>, projectId: string) => {
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setConfirmingDeleteProjectId(null)
    setProjectMenuId((current) => {
      if (current === projectId) {
        setProjectMenuPosition(null)
        return null
      }
      setProjectMenuPosition({
        x: Math.max(8, Math.min(rect.right - projectMenuWidth, window.innerWidth - projectMenuWidth - 8)),
        y: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - projectMenuHeight - 8)),
      })
      return projectId
    })
  }

  const openViewSortMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setProjectMenuId(null)
    setProjectMenuPosition(null)
    setViewSortMenuOpen((open) => {
      if (open) {
        setViewSortMenuPosition(null)
        return false
      }
      setViewSortMenuPosition({
        x: Math.max(8, Math.min(rect.right - viewSortMenuWidth, window.innerWidth - viewSortMenuWidth - 8)),
        y: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - viewSortMenuHeight - 8)),
      })
      return true
    })
  }

  const closeViewSortMenu = useCallback(() => {
    setViewSortMenuOpen(false)
    setViewSortMenuPosition(null)
  }, [])

  const selectViewMode = (mode: SidebarSessionViewMode) => {
    if (mode !== sessionViewMode) collapseTimelineSessions()
    onSessionViewModeChange(mode)
    closeViewSortMenu()
  }

  const selectSortMode = (mode: SidebarSessionSortMode) => {
    onSessionSortModeChange(mode)
    closeViewSortMenu()
  }

  const closeProjectMenu = useCallback(() => {
    setProjectMenuId(null)
    setProjectMenuPosition(null)
    setConfirmingDeleteProjectId(null)
  }, [])

  const requestDeleteProject = (event: React.MouseEvent<HTMLButtonElement>, projectId: string) => {
    event.stopPropagation()
    setConfirmingDeleteProjectId(projectId)
  }

  const confirmDeleteProject = (event: React.MouseEvent<HTMLButtonElement>, projectId: string) => {
    event.stopPropagation()
    setProjectMenuId(null)
    setProjectMenuPosition(null)
    setDeletingProjectId(projectId)
    void Promise.resolve(onDeleteProject(projectId)).catch(() => {
      setDeletingProjectId((current) => current === projectId ? null : current)
    })
    if (projectDeleteAnimationTimeoutRef.current !== null) {
      window.clearTimeout(projectDeleteAnimationTimeoutRef.current)
    }
    projectDeleteAnimationTimeoutRef.current = window.setTimeout(() => {
      projectDeleteAnimationTimeoutRef.current = null
      setConfirmingDeleteProjectId((current) => current === projectId ? null : current)
    }, deleteSessionFadeMs)
  }

  const toggleSessionPinFromActions = (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => {
    event.stopPropagation()
    event.currentTarget.blur()
    setSuppressedSessionActionsId(sessionId)
    onTogglePinSession(sessionId)
  }

  const requestDeleteSession = (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => {
    event.stopPropagation()
    event.currentTarget.blur()
    setConfirmingDeleteSessionId(sessionId)
  }

  const confirmDeleteSession = (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => {
    event.stopPropagation()
    setDeletingSessionId(sessionId)
    hideSessionHoverTip(sessionId)
    void Promise.resolve(onDeleteSession(sessionId)).catch(() => {
      setDeletingSessionId((current) => current === sessionId ? null : current)
    })
    if (deleteAnimationTimeoutRef.current !== null) {
      window.clearTimeout(deleteAnimationTimeoutRef.current)
    }
    deleteAnimationTimeoutRef.current = window.setTimeout(() => {
      deleteAnimationTimeoutRef.current = null
      setConfirmingDeleteSessionId((current) => current === sessionId ? null : current)
    }, deleteSessionFadeMs)
  }

  useEffect(() => () => {
    if (deleteAnimationTimeoutRef.current !== null) {
      window.clearTimeout(deleteAnimationTimeoutRef.current)
    }
    if (projectDeleteAnimationTimeoutRef.current !== null) {
      window.clearTimeout(projectDeleteAnimationTimeoutRef.current)
    }
    if (hoverTipTimerRef.current !== null) {
      window.clearTimeout(hoverTipTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!projectMenuId) return
    window.addEventListener('click', closeProjectMenu)
    window.addEventListener('blur', closeProjectMenu)
    window.addEventListener('resize', closeProjectMenu)
    return () => {
      window.removeEventListener('click', closeProjectMenu)
      window.removeEventListener('blur', closeProjectMenu)
      window.removeEventListener('resize', closeProjectMenu)
    }
  }, [projectMenuId, closeProjectMenu])

  useEffect(() => {
    if (!viewSortMenuOpen) return
    window.addEventListener('click', closeViewSortMenu)
    window.addEventListener('blur', closeViewSortMenu)
    window.addEventListener('resize', closeViewSortMenu)
    const handleViewSortEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeViewSortMenu()
    }
    window.addEventListener('keydown', handleViewSortEscape)
    return () => {
      window.removeEventListener('click', closeViewSortMenu)
      window.removeEventListener('blur', closeViewSortMenu)
      window.removeEventListener('resize', closeViewSortMenu)
      window.removeEventListener('keydown', handleViewSortEscape)
    }
  }, [viewSortMenuOpen, closeViewSortMenu])

  const sessionRowProps: SidebarSessionRowPropsFactory = (session, timeText) => ({
    session,
    selected: currentSessionId === session.id,
    loading: loadingSessionId === session.id,
    deleting: deletingSessionId === session.id,
    actionsSuppressed: suppressedSessionActionsId === session.id,
    confirmingDelete: confirmingDeleteSessionId === session.id,
    sidebarOpen: isMobile ? true : sidebarOpen,
    isMobile,
    timeText,
    sessionTaskStatus,
    completedSessionIds,
    onLoadSession,
    onTogglePin: toggleSessionPinFromActions,
    onRequestDelete: requestDeleteSession,
    onConfirmDelete: confirmDeleteSession,
    onHoverTipEnter: showSessionHoverTip,
    onHoverTipHide: hideSessionHoverTip,
    onRowMouseLeave: handleSessionRowMouseLeave,
  })

  return {
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchInputRef,
    searchableSessions,
    searchResults,
    openSearch,
    selectSearchResult,
    projectMenuId,
    projectMenuPosition,
    openProjectMenuProject,
    openProjectMenu,
    closeProjectMenu,
    confirmingDeleteProjectId,
    deletingProjectId,
    requestDeleteProject,
    confirmDeleteProject,
    viewSortMenuOpen,
    viewSortMenuPosition,
    openViewSortMenu,
    selectViewMode,
    selectSortMode,
    hoveredSessionTip,
    dismissOverlaysForDrag,
    sessionRowProps,
  }
}
