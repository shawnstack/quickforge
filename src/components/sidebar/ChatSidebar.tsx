import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { DndContext, closestCenter, MeasuringStrategy } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { useUIStore } from '@/stores/ui-store'
import { useSidebarOrderingStore } from '@/stores/sidebar-ordering-store'
import {
  getSidebarMaxWidth,
  isValidPinnedAt,
  sidebarMaxViewportRatio,
  sidebarMaxWidth,
  sidebarMinWidth,
  sidebarSectionDndId,
} from './chat-sidebar/sidebar-utils'
import { SortableSidebarSection } from './chat-sidebar/SortableSidebarItems'
import { SidebarHeaderNav } from './chat-sidebar/SidebarHeaderNav'
import { SidebarFooter } from './chat-sidebar/SidebarFooter'
import { SidebarPinnedSection } from './chat-sidebar/SidebarPinnedSection'
import { SidebarProjectsSection } from './chat-sidebar/SidebarProjectsSection'
import { SidebarConversationsSection } from './chat-sidebar/SidebarConversationsSection'
import { SidebarOverlays } from './chat-sidebar/SidebarOverlays'
import { BotCollapsedRail, BotSidebarList } from '../bots/BotSidebarList'
import { useSidebarResize } from './chat-sidebar/useSidebarResize'
import { useSidebarSessionDisplay } from './chat-sidebar/useSidebarSessionDisplay'
import { useSidebarInteractions } from './chat-sidebar/useSidebarInteractions'
import { useSidebarDragAndDrop } from './chat-sidebar/useSidebarDragAndDrop'
import type { ChatSidebarProps } from './chat-sidebar/sidebar-types'

const deleteSessionFadeMs = 140
const sessionHoverTipDelayMs = 400
const projectDeleteCollapseClass = 'grid transition-[grid-template-rows,opacity,transform] duration-(--quickforge-dur-exit) ease-(--quickforge-ease-out) motion-reduce:transition-none'
const projectDeleteRowExitClass = 'pointer-events-none scale-[0.98] opacity-0 duration-(--quickforge-dur-exit) ease-(--quickforge-ease-out) motion-reduce:transition-none'

export const ChatSidebar = memo(function ChatSidebar({
  variant = 'desktop',
  projects,
  expandedProjectIds,
  activeProject,
  currentSessionId,
  loadingSessionId,
  globalSessions,
  pinnedSessions,
  pinnedHasMore,
  pinnedLoading,
  sessionsForProject,
  projectTimelineSessions,
  projectTimelineHasMore,
  projectTimelineLoading,
  projectTimelineAppending,
  globalHasMore,
  globalAppending,
  onLoadMoreGlobal,
  onLoadMorePinned,
  projectHasMore,
  projectLoading,
  projectAppending,
  projectLoaded,
  onLoadMoreProject,
  onLoadMoreProjectTimeline,
  sessionTaskStatus,
  completedSessionIds,
  selectingProject,
  onToggleProjectExpanded,
  onToggleAllProjectsExpanded,
  onReorderProjects,
  onSelectProjectDirectory,
  onStartNewProjectChat,
  onOpenGlobalSkills,
  onOpenMcp,
  onOpenAgents,
  onOpenScheduledTasks,
  onOpenProjectSkills,
  onOpenProjectInExplorer,
  onDeleteProject,
  onLoadSession,
  onTogglePinSession,
  onDeleteSession,
  onStartNewDefaultChat,
  onStartNewGlobalChat,
  onOpenSettings,
  currentServerUrl,
  currentServerAlias,
  onOpenServer,
  onOpenUpdate,
  onConfirmUpdate,
  updateChecking,
  updateAvailable,
  latestVersion,
  currentVersion,
  updateAction,
  onWidthChange,
  currentSessionHoverInfo,
  botShell,
}: ChatSidebarProps) {
  const isMobile = variant === 'mobile'

  const sidebarOpen = useUIStore((s) => s.sidebarOpen)
  const projectsCollapsed = useUIStore((s) => s.projectsCollapsed)
  const botsCollapsed = useUIStore((s) => s.botsCollapsed)
  const pinnedCollapsed = useUIStore((s) => s.pinnedCollapsed)
  const conversationsCollapsed = useUIStore((s) => s.conversationsCollapsed)
  const storeToggleProjectsCollapsed = useUIStore((s) => s.toggleProjectsCollapsed)
  const toggleBotsCollapsed = useUIStore((s) => s.toggleBotsCollapsed)
  const togglePinnedCollapsed = useUIStore((s) => s.togglePinnedCollapsed)
  const storeToggleConversationsCollapsed = useUIStore((s) => s.toggleConversationsCollapsed)
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen)
  const setMobileSidebarOpen = useUIStore((s) => s.setMobileSidebarOpen)
  const sectionOrder = useSidebarOrderingStore((s) => s.sidebarSectionOrder)
  const onReorderSections = useSidebarOrderingStore((s) => s.handleSidebarSectionReorder)
  const sessionViewMode = useSidebarOrderingStore((s) => s.sidebarSessionViewMode)
  const sessionSortMode = useSidebarOrderingStore((s) => s.sidebarSessionSortMode)
  const onSessionViewModeChange = useSidebarOrderingStore((s) => s.setSidebarSessionViewMode)
  const onSessionSortModeChange = useSidebarOrderingStore((s) => s.setSidebarSessionSortMode)
  const toggleDesktopSidebar = useCallback(() => setSidebarOpen((v) => !v), [setSidebarOpen])
  const closeMobileSidebarDrawer = useCallback(() => setMobileSidebarOpen(false), [setMobileSidebarOpen])
  const onToggleSidebar = isMobile ? closeMobileSidebarDrawer : toggleDesktopSidebar
  const onTogglePinnedCollapsed = togglePinnedCollapsed
  const effectiveSidebarOpen = isMobile ? true : sidebarOpen

  const { asideRef, sidebarWidth, isResizing, startResizing, resizeSidebar, stopResizing, resetSidebarWidth } =
    useSidebarResize({ isMobile, sidebarOpen })

  const sidebarScrollViewportRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (isMobile || !onWidthChange || typeof ResizeObserver === 'undefined') return undefined
    const aside = asideRef.current
    if (!aside) return undefined
    const reportWidth = () => onWidthChange(aside.getBoundingClientRect().width)
    reportWidth()
    const observer = new ResizeObserver(reportWidth)
    observer.observe(aside)
    return () => observer.disconnect()
  }, [isMobile, onWidthChange, asideRef])

  const projectIds = useMemo(() => projects.map((p) => p.id), [projects])
  const projectNameById = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const timelineSessions = useMemo(() => {
    const seen = new Set<string>()
    return projectTimelineSessions
      .filter((session) => {
        if (seen.has(session.id)) return false
        seen.add(session.id)
        return true
      })
      .map((session) => ({
        session,
        projectName: session.projectId ? projectNameById.get(session.projectId) ?? t('unknownProject') : t('unknownProject'),
      }))
  }, [projectNameById, projectTimelineSessions])
  const pinnedSessionItems = useMemo(() => pinnedSessions.filter((session) => isValidPinnedAt(session.pinnedAt)).map((session) => ({
    session,
    sourceName: session.scope === 'project'
      ? session.projectId ? projectNameById.get(session.projectId) ?? t('unknownProject') : t('unknownProject')
      : t('normalChat'),
  })), [pinnedSessions, projectNameById])

  const {
    timelineVisibleCount,
    globalVisibleCount,
    projectVisibleCounts,
    showMoreTimelineSessions,
    showMoreGlobalSessions,
    showMoreProjectSessions,
    collapseTimelineSessions,
    toggleProjectExpanded,
    toggleAllProjectsExpanded,
    toggleProjectsCollapsed,
    toggleConversationsCollapsed,
  } = useSidebarSessionDisplay({
    sessionViewMode,
    projectsCollapsed,
    conversationsCollapsed,
    expandedProjectIds,
    projectCount: projects.length,
    timelineLoadedCount: timelineSessions.length,
    timelineHasMore: projectTimelineHasMore,
    onLoadMoreTimeline: onLoadMoreProjectTimeline,
    globalLoadedCount: globalSessions.length,
    globalHasMore,
    onLoadMoreGlobal,
    projectHasMore,
    onLoadMoreProject,
    onToggleProjectExpanded,
    onToggleAllProjectsExpanded,
    onToggleProjectsCollapsed: storeToggleProjectsCollapsed,
    onToggleConversationsCollapsed: storeToggleConversationsCollapsed,
  })

  const visibleTimelineSessions = timelineSessions.slice(0, timelineVisibleCount)
  const visibleGlobalSessions = globalSessions.slice(0, globalVisibleCount)

  const interactions = useSidebarInteractions({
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
  })

  const {
    sensors,
    sectionSensors,
    isProjectDragging,
    draggingSectionId,
    isSectionDragging,
    projectsDragBoundaryRef,
    sectionsDragBoundaryRef,
    suppressProjectRowClickRef,
    suppressSectionHeaderClickRef,
    finishSectionDrag,
    handleSectionDragStart,
    handleSectionDragEnd,
    restrictProjectDragToViewport,
    canAutoScrollProjectsViewport,
    restrictSectionDragToViewport,
    handleDragStart,
    finishProjectDrag,
    handleDragEnd,
  } = useSidebarDragAndDrop({
    sidebarScrollViewportRef,
    projectIds,
    onReorderProjects,
    onReorderSections,
    onProjectDragStart: interactions.dismissOverlaysForDrag,
    disabled: isMobile,
  })

  const botsVisuallyCollapsed = botsCollapsed || isSectionDragging
  const projectsVisuallyCollapsed = projectsCollapsed || isSectionDragging
  const conversationsVisuallyCollapsed = conversationsCollapsed || isSectionDragging

  return (
    <aside
      ref={asideRef}
      data-mobile-sidebar={isMobile ? 'true' : undefined}
      className={cn(
        'relative z-10 min-h-0 shrink-0 overflow-hidden bg-[var(--quickforge-sidebar-bg)] transition-[width] duration-(--quickforge-dur-base) ease-(--quickforge-ease-out) motion-reduce:transition-none',
        isMobile ? 'flex h-full w-full flex-col' : 'hidden md:flex md:flex-col',
        !isMobile && !sidebarOpen ? 'w-14' : undefined,
        isResizing && 'transition-none',
      )}
      style={!isMobile && sidebarOpen ? {
        width: sidebarWidth,
        minWidth: sidebarMinWidth,
        maxWidth: `min(${sidebarMaxWidth}px, ${sidebarMaxViewportRatio * 100}vw)`,
      } : undefined}
    >
      {!isMobile && sidebarOpen ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-valuemin={sidebarMinWidth}
          aria-valuemax={getSidebarMaxWidth()}
          aria-valuenow={Math.round(sidebarWidth)}
          className={cn(
            'group absolute inset-y-0 right-0 z-30 w-2 cursor-col-resize touch-none bg-transparent transition-colors',
            isResizing && '',
          )}
          onDoubleClick={resetSidebarWidth}
          onPointerDown={startResizing}
          onPointerMove={resizeSidebar}
          onPointerUp={stopResizing}
          onPointerCancel={stopResizing}
        >
          <span className={cn(
            'absolute inset-y-0 right-0 w-px bg-[color-mix(in_oklab,var(--foreground)_22%,transparent)] opacity-0 transition-opacity',
            isResizing ? 'opacity-100' : 'group-hover:opacity-100',
          )} />
        </div>
      ) : null}

      <SidebarHeaderNav
        sidebarOpen={effectiveSidebarOpen}
        isMobile={isMobile}
        onToggleSidebar={onToggleSidebar}
        onStartNewDefaultChat={onStartNewDefaultChat}
        onOpenSearch={interactions.openSearch}
        onOpenScheduledTasks={onOpenScheduledTasks}
        onOpenGlobalSkills={onOpenGlobalSkills}
        onOpenMcp={onOpenMcp}
        onOpenAgents={onOpenAgents}
      />

      {effectiveSidebarOpen ? (
        <div ref={sidebarScrollViewportRef} className="min-h-0 flex-1 overflow-y-auto">
          {pinnedSessionItems.length > 0 ? (
            <SidebarPinnedSection
              pinnedSessionItems={pinnedSessionItems}
              pinnedCollapsed={pinnedCollapsed}
              pinnedHasMore={pinnedHasMore}
              pinnedLoading={pinnedLoading}
              suppressSectionHeaderClickRef={suppressSectionHeaderClickRef}
              onTogglePinnedCollapsed={onTogglePinnedCollapsed}
              onLoadMorePinned={onLoadMorePinned}
              sessionRowProps={interactions.sessionRowProps}
            />
          ) : null}
          <DndContext
            sensors={sectionSensors}
            collisionDetection={closestCenter}
            onDragStart={handleSectionDragStart}
            onDragEnd={handleSectionDragEnd}
            onDragCancel={finishSectionDrag}
            measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
            modifiers={[restrictSectionDragToViewport]}
            autoScroll={false}
          >
            <SortableContext items={sectionOrder.map(sidebarSectionDndId)} strategy={verticalListSortingStrategy}>
              <div
                ref={sectionsDragBoundaryRef}
                className="flex flex-col"
                data-dragging-section={draggingSectionId}
              >
                {sectionOrder.map((sectionId) => (
                  <SortableSidebarSection
                    key={sectionId}
                    id={sectionId}
                  >
                    {(dragHandle) => sectionId === 'bots' ? (
                      botShell ? (
                        <BotSidebarList
                          dragHandle={dragHandle}
                          sidebarOpen={effectiveSidebarOpen}
                          isMobile={isMobile}
                          collapsed={botsCollapsed}
                          visuallyCollapsed={botsVisuallyCollapsed}
                          suppressSectionHeaderClickRef={suppressSectionHeaderClickRef}
                          onToggleCollapsed={toggleBotsCollapsed}
                          bots={botShell.bots}
                          activeBotId={botShell.activeBotId}
                          loading={botShell.loading}
                          error={botShell.error}
                          onSelectBot={botShell.onSelect}
                          onOpenBotSettings={botShell.onOpenSettings}
                          onWakeBot={botShell.onWake}
                          onReorderBots={botShell.onReorder}
                          onStartNewBot={botShell.onStartNew}
                        />
                      ) : null
                    ) : sectionId === 'projects' ? (
                      <SidebarProjectsSection
                        dragHandle={dragHandle}
                        sidebarOpen={effectiveSidebarOpen}
                        isMobile={isMobile}
                        projects={projects}
                        projectIds={projectIds}
                        expandedProjectIds={expandedProjectIds}
                        activeProject={activeProject}
                        selectingProject={selectingProject}
                        sessionViewMode={sessionViewMode}
                        sessionSortMode={sessionSortMode}
                        isSectionDragging={isSectionDragging}
                        projectsVisuallyCollapsed={projectsVisuallyCollapsed}
                        isProjectDragging={isProjectDragging}
                        viewSortMenuOpen={interactions.viewSortMenuOpen}
                        projectMenuId={interactions.projectMenuId}
                        deletingProjectId={interactions.deletingProjectId}
                        projectDeleteCollapseClass={projectDeleteCollapseClass}
                        projectDeleteRowExitClass={projectDeleteRowExitClass}
                        timelineSessions={timelineSessions}
                        visibleTimelineSessions={visibleTimelineSessions}
                        timelineVisibleCount={timelineVisibleCount}
                        projectTimelineHasMore={projectTimelineHasMore}
                        projectTimelineLoading={projectTimelineLoading}
                        projectTimelineAppending={projectTimelineAppending}
                        projectVisibleCounts={projectVisibleCounts}
                        projectsDragBoundaryRef={projectsDragBoundaryRef}
                        suppressSectionHeaderClickRef={suppressSectionHeaderClickRef}
                        suppressProjectRowClickRef={suppressProjectRowClickRef}
                        sensors={sensors}
                        restrictProjectDragToViewport={restrictProjectDragToViewport}
                        canAutoScrollProjectsViewport={canAutoScrollProjectsViewport}
                        sessionsForProject={sessionsForProject}
                        projectHasMore={projectHasMore}
                        projectLoading={projectLoading}
                        projectAppending={projectAppending}
                        projectLoaded={projectLoaded}
                        toggleProjectsCollapsed={toggleProjectsCollapsed}
                        toggleAllProjectsExpanded={toggleAllProjectsExpanded}
                        toggleProjectExpanded={toggleProjectExpanded}
                        showMoreTimelineSessions={showMoreTimelineSessions}
                        showMoreProjectSessions={showMoreProjectSessions}
                        openViewSortMenu={interactions.openViewSortMenu}
                        openProjectMenu={interactions.openProjectMenu}
                        onSelectProjectDirectory={isMobile ? undefined : onSelectProjectDirectory}
                        onStartNewProjectChat={onStartNewProjectChat}
                        handleDragStart={handleDragStart}
                        handleDragEnd={handleDragEnd}
                        finishProjectDrag={finishProjectDrag}
                        sessionRowProps={interactions.sessionRowProps}
                      />
                    ) : (
                      <SidebarConversationsSection
                        dragHandle={dragHandle}
                        sidebarOpen={effectiveSidebarOpen}
                        conversationsVisuallyCollapsed={conversationsVisuallyCollapsed}
                        globalSessions={globalSessions}
                        visibleGlobalSessions={visibleGlobalSessions}
                        globalVisibleCount={globalVisibleCount}
                        globalHasMore={globalHasMore}
                        globalAppending={globalAppending}
                        sessionSortMode={sessionSortMode}
                        suppressSectionHeaderClickRef={suppressSectionHeaderClickRef}
                        toggleConversationsCollapsed={toggleConversationsCollapsed}
                        showMoreGlobalSessions={showMoreGlobalSessions}
                        onStartNewGlobalChat={onStartNewGlobalChat}
                        sessionRowProps={interactions.sessionRowProps}
                      />
                    )}
                  </SortableSidebarSection>
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      ) : botShell ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <BotCollapsedRail
            bots={botShell.bots}
            activeBotId={botShell.activeBotId}
            onSelectBot={botShell.onSelect}
            onStartNewBot={botShell.onStartNew}
          />
        </div>
      ) : null}

      <SidebarFooter
        sidebarOpen={effectiveSidebarOpen}
        updateAvailable={updateAvailable}
        latestVersion={latestVersion}
        currentVersion={currentVersion}
        updateAction={updateAction}
        onConfirmUpdate={onConfirmUpdate}
        updateChecking={updateChecking}
        onOpenUpdate={onOpenUpdate}
        currentServerUrl={currentServerUrl}
        currentServerAlias={currentServerAlias}
        onOpenServer={onOpenServer}
        onOpenSettings={onOpenSettings}
      />

      <SidebarOverlays
        hoveredSessionTip={interactions.hoveredSessionTip}
        searchableSessions={interactions.searchableSessions}
        currentSessionHoverInfo={currentSessionHoverInfo}
        viewSortMenuOpen={interactions.viewSortMenuOpen}
        viewSortMenuPosition={interactions.viewSortMenuPosition}
        sessionViewMode={sessionViewMode}
        sessionSortMode={sessionSortMode}
        onSelectViewMode={interactions.selectViewMode}
        onSelectSortMode={interactions.selectSortMode}
        openProjectMenuProject={interactions.openProjectMenuProject}
        projectMenuPosition={interactions.projectMenuPosition}
        confirmingDeleteProjectId={interactions.confirmingDeleteProjectId}
        onOpenProjectInExplorer={onOpenProjectInExplorer}
        onOpenProjectSkills={onOpenProjectSkills}
        onCloseProjectMenu={interactions.closeProjectMenu}
        onRequestDeleteProject={interactions.requestDeleteProject}
        onConfirmDeleteProject={interactions.confirmDeleteProject}
        searchOpen={interactions.searchOpen}
        searchQuery={interactions.searchQuery}
        searchResults={interactions.searchResults}
        loadingSessionId={loadingSessionId}
        searchInputRef={interactions.searchInputRef}
        onSearchQueryChange={interactions.setSearchQuery}
        onCloseSearch={() => interactions.setSearchOpen(false)}
        onSelectSearchResult={interactions.selectSearchResult}
      />
    </aside>
  )
})
