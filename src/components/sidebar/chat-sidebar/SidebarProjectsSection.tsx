import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Ellipsis,
  Folder,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  Plus,
  Server,
  SlidersHorizontal,
} from 'lucide-react'
import {
  DndContext,
  closestCenter,
  MeasuringStrategy,
  type DragEndEvent,
  type Modifier,
  type SensorDescriptor,
  type SensorOptions,
} from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Button } from '@/components/ui/button'
import { SIDEBAR_SESSION_DISPLAY_STEP } from '@/lib/sidebar-session-display'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type {
  ProjectInfo,
  QuickForgeSessionMetadata,
  SidebarSessionSortMode,
  SidebarSessionViewMode,
} from '@/lib/types'
import {
  activeProjectTitleClass,
  chevronClass,
  collapseInnerClass,
  collapsePanelClass,
  collapsePanelClosedClass,
  collapsePanelOpenClass,
  draggableSectionTitleClass,
  iconSlotClass,
  inactiveRowClass,
  overlayIconButtonClass,
  projectActionOverlayClass,
  projectActiveRowClass,
  sectionActionButtonClass,
  sectionHeaderClass,
  sidebarRowClass,
  sidebarSessionTitleClass,
} from './sidebar-classes'
import { formatSessionTime } from './sidebar-utils'
import { SessionDisplayControls } from './SessionDisplayControls'
import { SortableProjectItem } from './SortableSidebarItems'
import { SidebarSessionRow } from './SidebarSessionRow'
import { LanHostSwitcher } from './LanHostSwitcher'
import type {
  SidebarSectionDragHandleProps,
  SidebarSessionRowPropsFactory,
  SidebarTimelineSessionItem,
} from './sidebar-types'

type SidebarProjectsSectionProps = {
  dragHandle: SidebarSectionDragHandleProps
  sidebarOpen: boolean
  isMobile?: boolean
  projects: ProjectInfo[]
  projectIds: string[]
  expandedProjectIds: Set<string>
  activeProject?: ProjectInfo
  selectingProject: boolean
  sessionViewMode: SidebarSessionViewMode
  sessionSortMode: SidebarSessionSortMode
  isSectionDragging: boolean
  projectsVisuallyCollapsed: boolean
  isProjectDragging: boolean
  viewSortMenuOpen: boolean
  projectMenuId: string | null
  deletingProjectId: string | null
  projectDeleteCollapseClass: string
  projectDeleteRowExitClass: string
  timelineSessions: SidebarTimelineSessionItem[]
  visibleTimelineSessions: SidebarTimelineSessionItem[]
  timelineVisibleCount: number
  projectTimelineHasMore: boolean
  projectTimelineLoading: boolean
  projectTimelineAppending: boolean
  projectVisibleCounts: Record<string, number>
  projectsDragBoundaryRef: React.RefObject<HTMLDivElement | null>
  suppressSectionHeaderClickRef: React.MutableRefObject<boolean>
  suppressProjectRowClickRef: React.MutableRefObject<boolean>
  sensors: SensorDescriptor<SensorOptions>[]
  restrictProjectDragToViewport: Modifier
  canAutoScrollProjectsViewport: (element: Element) => boolean
  sessionsForProject: (projectId: string) => QuickForgeSessionMetadata[]
  projectHasMore: (projectId: string) => boolean
  projectLoading: (projectId: string) => boolean
  projectAppending: (projectId: string) => boolean
  projectLoaded: (projectId: string) => boolean
  toggleProjectsCollapsed: () => void
  toggleAllProjectsExpanded: () => void
  toggleProjectExpanded: (projectId: string) => void
  showMoreTimelineSessions: () => void
  showMoreProjectSessions: (projectId: string, loadedCount: number) => void
  openViewSortMenu: (event: React.MouseEvent<HTMLButtonElement>) => void
  openProjectMenu: (event: React.MouseEvent<HTMLButtonElement>, projectId: string) => void
  onSelectProjectDirectory?: () => void
  onStartNewProjectChat: (project: ProjectInfo) => void
  handleDragStart: () => void
  handleDragEnd: (event: DragEndEvent) => void
  finishProjectDrag: () => void
  sessionRowProps: SidebarSessionRowPropsFactory
}

/** 渲染侧栏 Projects 区块：含区块标题操作栏、时间线视图与可拖拽排序的项目分组列表。 */
export function SidebarProjectsSection({
  dragHandle: { listeners, attributes, setActivatorNodeRef, isDragging },
  sidebarOpen,
  isMobile = false,
  projects,
  projectIds,
  expandedProjectIds,
  activeProject,
  selectingProject,
  sessionViewMode,
  sessionSortMode,
  isSectionDragging,
  projectsVisuallyCollapsed,
  isProjectDragging,
  viewSortMenuOpen,
  projectMenuId,
  deletingProjectId,
  projectDeleteCollapseClass,
  projectDeleteRowExitClass,
  timelineSessions,
  visibleTimelineSessions,
  timelineVisibleCount,
  projectTimelineHasMore,
  projectTimelineLoading,
  projectTimelineAppending,
  projectVisibleCounts,
  projectsDragBoundaryRef,
  suppressSectionHeaderClickRef,
  suppressProjectRowClickRef,
  sensors,
  restrictProjectDragToViewport,
  canAutoScrollProjectsViewport,
  sessionsForProject,
  projectHasMore,
  projectLoading,
  projectAppending,
  projectLoaded,
  toggleProjectsCollapsed,
  toggleAllProjectsExpanded,
  toggleProjectExpanded,
  showMoreTimelineSessions,
  showMoreProjectSessions,
  openViewSortMenu,
  openProjectMenu,
  onSelectProjectDirectory,
  onStartNewProjectChat,
  handleDragStart,
  handleDragEnd,
  finishProjectDrag,
  sessionRowProps,
}: SidebarProjectsSectionProps) {
  return (
    <div className="px-3">
      <LanHostSwitcher sidebarOpen={sidebarOpen} />
      <div className="mb-0.5">
        <div
          className={sectionHeaderClass}
          onPointerDown={() => {
            suppressSectionHeaderClickRef.current = false
          }}
          onClick={() => {
            if (suppressSectionHeaderClickRef.current) {
              suppressSectionHeaderClickRef.current = false
              return
            }
            toggleProjectsCollapsed()
          }}
        >
          <button
            ref={setActivatorNodeRef}
            type="button"
            className={cn(draggableSectionTitleClass, isDragging && 'cursor-grabbing')}
            aria-expanded={!projectsVisuallyCollapsed}
            {...attributes}
            {...listeners}
          >
            <span className="truncate">{t('projects')}</span>
            <ChevronRight className={cn(chevronClass, !projectsVisuallyCollapsed && 'rotate-90')} />
          </button>
          {projects.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className={sectionActionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                openViewSortMenu(event)
              }}
              aria-label={t('filterSort')}
              title={t('filterSort')}
              aria-haspopup="menu"
              aria-expanded={viewSortMenuOpen}
            >
              <SlidersHorizontal className="size-4" />
            </Button>
          )}
          {projects.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className={sectionActionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                toggleAllProjectsExpanded()
              }}
              aria-label={expandedProjectIds.size === projects.length ? t('collapseAllProjects') : t('expandAllProjects')}
            >
              {expandedProjectIds.size === projects.length ? <ChevronsDownUp className="size-4" /> : <ChevronsUpDown className="size-4" />}
            </Button>
          )}
          {onSelectProjectDirectory ? (
            <Button
              variant="ghost"
              size="icon"
              className={sectionActionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                onSelectProjectDirectory()
              }}
              disabled={selectingProject}
              aria-label={t('addProject')}
            >
              <Plus className="size-4" />
            </Button>
          ) : null}
        </div>

        <div className={cn(collapsePanelClass, isSectionDragging && 'transition-none', projectsVisuallyCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass)}>
          <div className={collapseInnerClass}>
            <div ref={projectsDragBoundaryRef}>
              <div className="space-y-0.5">
                {projects.length === 0 ? (
                  <div className="px-3 py-3 text-xs">{t('noProjects')}</div>
                ) : sessionViewMode === 'timeline' ? (
                  timelineSessions.length === 0 ? (
                    projectTimelineLoading ? (
                      <div className="flex items-center px-3 py-3 text-xs">
                        <Loader2 className="mr-1.5 size-3 animate-spin" />
                        {t('loadingChatWorkspace')}
                      </div>
                    ) : (
                      <div className="px-3 py-3 text-xs">{t('noConversations')}</div>
                    )
                  ) : (
                    <>
                      {visibleTimelineSessions.map(({ session }) => (
                        <SidebarSessionRow
                          key={session.id}
                          variant="timeline"
                          {...sessionRowProps(session, formatSessionTime(sessionSortMode === 'createdAt' ? session.createdAt : session.lastModified))}
                        />
                      ))}
                      <SessionDisplayControls
                        visibleCount={timelineVisibleCount}
                        loadedCount={timelineSessions.length}
                        hasMore={projectTimelineHasMore}
                        loading={projectTimelineAppending}
                        onShowMore={showMoreTimelineSessions}
                        sidebarOpen={sidebarOpen}
                      />
                    </>
                  )
                ) : (
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragStart={handleDragStart}
                    onDragEnd={handleDragEnd}
                    onDragCancel={finishProjectDrag}
                    measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
                    modifiers={[restrictProjectDragToViewport]}
                    autoScroll={{ canScroll: canAutoScrollProjectsViewport }}
                  >
                    <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                      {projects.map((item) => {
                        const projectSessions = sessionsForProject(item.id)
                        const expanded = !isProjectDragging && expandedProjectIds.has(item.id)
                        const active = activeProject?.id === item.id
                        const menuOpen = projectMenuId === item.id
                        const loaded = projectLoaded(item.id)
                        const deleting = deletingProjectId === item.id
                        return (
                          <SortableProjectItem key={item.id} id={item.id}>
                            {({ listeners, attributes }) => (
                              <div
                                className={cn(
                                  projectDeleteCollapseClass,
                                  deleting ? 'grid-rows-[0fr] -translate-x-1 opacity-0' : 'grid-rows-[1fr] translate-x-0 opacity-100',
                                )}
                              >
                                <div className="min-h-0 overflow-hidden">
                                  <div
                                    className={cn(
                                      sidebarRowClass(sidebarOpen),
                                      isMobile && 'quickforge-sidebar-row-mobile',
                                      active ? projectActiveRowClass : inactiveRowClass,
                                      menuOpen && 'z-20 overflow-visible',
                                      deleting && projectDeleteRowExitClass,
                                    )}
                                    style={{ touchAction: 'none' }}
                                    {...listeners}
                                    {...attributes}
                                    onPointerDown={(event) => {
                                      suppressProjectRowClickRef.current = false
                                      listeners?.onPointerDown?.(event)
                                    }}
                                    onClick={() => {
                                      if (suppressProjectRowClickRef.current) {
                                        suppressProjectRowClickRef.current = false
                                        return
                                      }
                                      toggleProjectExpanded(item.id)
                                    }}
                                  >
                                    <button
                                      type="button"
                                      className={iconSlotClass}
                                      aria-label={expanded ? t('collapseProject') : t('expandProject')}
                                    >
                                      {item.remote?.type === 'ssh'
                                        ? <Server className="size-4 text-emerald-600 dark:text-emerald-400" />
                                        : (expanded ? <FolderOpen className="size-4" /> : <Folder className="size-4" />)}
                                    </button>
                                    <button
                                      className="flex min-w-0 flex-1 items-center text-left"
                                      type="button"
                                      title={item.path}
                                    >
                                      <span className={cn(sidebarSessionTitleClass, active && activeProjectTitleClass)}>{item.name}</span>
                                    </button>
                                    <div className={cn(projectActionOverlayClass, isMobile && 'quickforge-mobile-project-actions')}>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className={overlayIconButtonClass}
                                        onClick={(event) => {
                                          event.stopPropagation()
                                          openProjectMenu(event, item.id)
                                        }}
                                        aria-label={t('moreOptions')}
                                        aria-expanded={menuOpen}
                                      >
                                        <Ellipsis className="size-4" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className={overlayIconButtonClass}
                                        onClick={(event) => {
                                          event.stopPropagation()
                                          onStartNewProjectChat(item)
                                        }}
                                        aria-label={t('newProjectChat')}
                                      >
                                        <MessageSquarePlus className="size-4" />
                                      </Button>
                                    </div>
                                  </div>

                                  <div className={cn(collapsePanelClass, isProjectDragging && 'transition-none', expanded ? collapsePanelOpenClass : collapsePanelClosedClass)}>
                                    <div className={collapseInnerClass}>
                                      <div className="mt-0.5 space-y-0.5">
                                        {projectSessions.length === 0 && !loaded ? (
                                          expanded ? (
                                            <div className={cn('flex items-center px-2 py-1.5 text-xs', sidebarOpen && 'pl-8')}>
                                              <Loader2 className="mr-1.5 size-3 animate-spin" />
                                              {t('loadingChatWorkspace')}
                                            </div>
                                          ) : null
                                        ) : projectSessions.length === 0 && projectLoading(item.id) ? (
                                          <div className={cn('flex items-center px-2 py-1.5 text-xs', sidebarOpen && 'pl-8')}>
                                            <Loader2 className="mr-1.5 size-3 animate-spin" />
                                            {t('loadingChatWorkspace')}
                                          </div>
                                        ) : projectSessions.length === 0 && !projectHasMore(item.id) ? (
                                          <div className={cn('px-2 py-1.5 text-xs', sidebarOpen && 'pl-8')}>{t('noConversations')}</div>
                                        ) : (
                                          <>
                                            {projectSessions.slice(0, projectVisibleCounts[item.id] ?? SIDEBAR_SESSION_DISPLAY_STEP).map((session) => (
                                              <SidebarSessionRow
                                                key={session.id}
                                                variant="project"
                                                {...sessionRowProps(session, formatSessionTime(sessionSortMode === 'createdAt' ? session.createdAt : session.lastModified))}
                                              />
                                            ))}
                                            <SessionDisplayControls
                                              visibleCount={projectVisibleCounts[item.id] ?? SIDEBAR_SESSION_DISPLAY_STEP}
                                              loadedCount={projectSessions.length}
                                              hasMore={projectHasMore(item.id)}
                                              loading={projectAppending(item.id)}
                                              onShowMore={() => showMoreProjectSessions(item.id, projectSessions.length)}
                                              sidebarOpen={sidebarOpen}
                                              indent
                                            />
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </SortableProjectItem>
                        )
                      })}
                    </SortableContext>
                  </DndContext>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
