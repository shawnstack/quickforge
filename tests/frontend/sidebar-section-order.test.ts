import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { sidebarModule } from './helpers/sidebar-module'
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

describe('ChatSidebar section reorder wiring', () => {
  const sidebarSource = sidebarModule.chatSidebar
  const pinnedSectionSource = sidebarModule.pinnedSection
  const projectsSectionSource = sidebarModule.projectsSection
  const conversationsSectionSource = sidebarModule.conversationsSection
  const interactionsSource = sidebarModule.useSidebarInteractions
  const dndSource = sidebarModule.useSidebarDragAndDrop
  const allSidebarSectionsSource = [
    sidebarSource,
    pinnedSectionSource,
    projectsSectionSource,
    conversationsSectionSource,
  ].join('\n')
  const appSource = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
  const i18nSource = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')

  it('renders the complete Projects and Tasks sections from the persisted order', () => {
    expect(sidebarSource).toContain('sectionOrder.map((sectionId) => (')
    expect(sidebarSource).toContain("sectionId === 'projects' ? (")
    expect(projectsSectionSource).toContain("{t('projects')}")
    expect(conversationsSectionSource).toContain("{t('conversations')}")
    expect(sidebarSource.indexOf('sectionOrder.map((sectionId) => (')).toBeLessThan(sidebarSource.indexOf('<SidebarProjectsSection'))
    expect(sidebarSource.indexOf('sectionOrder.map((sectionId) => (')).toBeLessThan(sidebarSource.indexOf('<SidebarConversationsSection'))
  })

  it('keeps pinned sessions outside the sortable section context', () => {
    expect(pinnedSectionSource).toContain("{t('pinnedConversations')}")
    expect(sidebarSource.indexOf('<SidebarPinnedSection')).toBeLessThan(sidebarSource.indexOf('sensors={sectionSensors}'))
    expect(sidebarSource.indexOf('sensors={sectionSensors}')).toBeLessThan(sidebarSource.indexOf('sectionOrder.map((sectionId) => ('))
  })

  it('mounts the Pinned section on content only, not loading (refocus flash regression)', () => {
    expect(sidebarSource).toContain('{pinnedSessionItems.length > 0 ? (')
    expect(sidebarSource).not.toContain('pinnedSessionItems.length > 0 || pinnedLoading')
    expect(sidebarSource).not.toContain('pinnedSessionItems.length === 0')
    expect(pinnedSectionSource).not.toContain('pinnedSessionItems.length === 0')
    expect(pinnedSectionSource).toContain('!pinnedCollapsed && pinnedHasMore && !pinnedLoading')
  })

  it('keeps show-more buttons static during silent refocus refreshes (appending-only spinner)', () => {
    expect(projectsSectionSource).toContain('loading={projectTimelineAppending}')
    expect(projectsSectionSource).toContain('loading={projectAppending(item.id)}')
    expect(conversationsSectionSource).toContain('loading={globalAppending}')
    expect(conversationsSectionSource).not.toContain('loading={globalLoading}')
    expect(projectsSectionSource).not.toContain('loading={projectLoading(item.id)}')
    expect(projectsSectionSource).not.toContain('loading={projectTimelineLoading}')
    expect(projectsSectionSource).toContain('projectTimelineLoading ?')
    expect(projectsSectionSource).toContain('projectSessions.length === 0 && projectLoading(item.id)')
    expect(pinnedSectionSource).toContain('!pinnedCollapsed && pinnedHasMore && !pinnedLoading')
  })

  it('uses one middle scroll container while sections and child lists grow naturally', () => {
    const sortableSectionStart = sidebarModule.sortableItems.indexOf('export function SortableSidebarSection')
    const sortableSectionSource = sidebarModule.sortableItems.slice(sortableSectionStart)

    expect(sortableSectionSource).not.toContain('collapsed: boolean')
    expect(sortableSectionSource).toContain("'flex flex-col'")
    expect(sortableSectionSource).not.toContain('max-h-[55%]')
    expect(sidebarSource).toContain('ref={sidebarScrollViewportRef} className="min-h-0 flex-1 overflow-y-auto"')
    expect(projectsSectionSource).toContain('ref={projectsDragBoundaryRef}')
    expect(allSidebarSectionsSource).not.toContain('max-h-[10.5rem]')
    expect(allSidebarSectionsSource).not.toContain('className="h-full overflow-y-auto pb-2"')
    expect(sidebarModule.footer).toContain('className="mt-auto shrink-0 border-t')
  })

  it('supports pointer and keyboard sorting in the outer section context', () => {
    const sectionSensorsSource = dndSource.match(/const sectionSensors = useSensors\(([\s\S]*?)\n {2}\)/)?.[1]

    expect(sectionSensorsSource).toContain('useSensor(PointerSensor, { activationConstraint: { distance: 6 } })')
    expect(sectionSensorsSource).toContain('useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })')
    expect(sidebarSource).toContain('sensors={sectionSensors}')
  })

  it('uses namespaced ids and binds the sortable activator only to each title toggle', () => {
    expect(sidebarModule.utils).toContain("const sidebarSectionDndIdPrefix = 'sidebar-section:'")
    expect(sidebarModule.sortableItems).toContain('id: sidebarSectionDndId(id)')
    expect(sidebarSource).toContain('items={sectionOrder.map(sidebarSectionDndId)}')
    expect(allSidebarSectionsSource).not.toContain('GripVertical')
    expect(allSidebarSectionsSource).not.toContain('sectionDragHandleClass')

    const sectionToggleClass = sidebarModule.classes.match(/export const sectionToggleClass = '([^']+)'/)?.[1]
    const draggableSectionTitleClass = sidebarModule.classes.match(/export const draggableSectionTitleClass = `([^`]+)`/)?.[1]
    const pinnedHeaderSource = pinnedSectionSource.match(/(<button type="button" className=\{sectionToggleClass\}[\s\S]*?<\/button>)/)?.[1]

    expect(sectionToggleClass).not.toContain('cursor-grab')
    expect(sectionToggleClass).not.toContain('touch-none')
    expect(sectionToggleClass).not.toContain('active:cursor-grabbing')
    expect(draggableSectionTitleClass).toContain('${sectionToggleClass} cursor-grab touch-none active:cursor-grabbing')
    expect(pinnedHeaderSource).toContain('className={sectionToggleClass}')
    expect(pinnedHeaderSource).not.toContain('draggableSectionTitleClass')
    expect(pinnedHeaderSource).not.toContain('setActivatorNodeRef')
    expect(pinnedHeaderSource).not.toContain('{...listeners}')

    const projectHeaderSource = projectsSectionSource.match(/toggleProjectsCollapsed\(\)\s*\}\}\s*>\s*(<button[\s\S]*?<\/button>)[\s\S]*?openViewSortMenu\(event\)/)?.[1]
    const tasksHeaderSource = conversationsSectionSource.match(/toggleConversationsCollapsed\(\)\s*\}\}\s*>\s*(<button[\s\S]*?<\/button>)[\s\S]*?onStartNewGlobalChat\(\)/)?.[1]

    for (const toggleSource of [projectHeaderSource, tasksHeaderSource]) {
      expect(toggleSource).toContain('ref={setActivatorNodeRef}')
      expect(toggleSource).toContain('className={cn(draggableSectionTitleClass, isDragging && \'cursor-grabbing\')}')
      expect(toggleSource).toContain('{...attributes}')
      expect(toggleSource).toContain('{...listeners}')
    }

    const projectActionsSource = projectsSectionSource.slice(
      projectsSectionSource.indexOf('openViewSortMenu(event)'),
      projectsSectionSource.indexOf('</div>', projectsSectionSource.indexOf('onSelectProjectDirectory()')),
    )
    const tasksActionSource = conversationsSectionSource.slice(
      conversationsSectionSource.indexOf('onStartNewGlobalChat()'),
      conversationsSectionSource.indexOf('</div>', conversationsSectionSource.indexOf('onStartNewGlobalChat()')),
    )
    expect(projectActionsSource).not.toContain('{...listeners}')
    expect(projectActionsSource).not.toContain('setActivatorNodeRef')
    expect(tasksActionSource).not.toContain('{...listeners}')
    expect(tasksActionSource).not.toContain('setActivatorNodeRef')
  })

  it('resets local display counts when shared props change across desktop/mobile instances', () => {
    const displaySource = sidebarModule.useSidebarSessionDisplay
    const viewModeResetEffect = displaySource.match(/useEffect\(\(\) => \{\s*const previousSessionViewMode[\s\S]*?\}, \[sessionViewMode\]\)/)?.[0] ?? ''
    const projectsResetEffect = displaySource.match(/useEffect\(\(\) => \{\s*const resetForSharedCollapse = projectsCollapsed[\s\S]*?\}, \[projectsCollapsed\]\)/)?.[0] ?? ''
    const tasksResetEffect = displaySource.match(/useEffect\(\(\) => \{\s*const resetForSharedCollapse = conversationsCollapsed[\s\S]*?\}, \[conversationsCollapsed\]\)/)?.[0] ?? ''
    const projectExpansionResetEffect = displaySource.match(/useEffect\(\(\) => \{\s*const previousExpandedProjectIds[\s\S]*?\}, \[expandedProjectIds\]\)/)?.[0] ?? ''

    expect(viewModeResetEffect).toContain('previousSessionViewModeRef.current = sessionViewMode')
    expect(viewModeResetEffect).toContain('if (previousSessionViewMode === sessionViewMode) return')
    expect(viewModeResetEffect).toContain("invalidateSidebarSessionShowMore(showMoreStateRef.current, 'timeline')")
    expect(viewModeResetEffect).toContain('setTimelineVisibleCount(SIDEBAR_SESSION_DISPLAY_STEP)')
    expect(projectsResetEffect).toContain("invalidateSidebarSessionShowMore(showMoreStateRef.current, 'timeline')")
    expect(projectsResetEffect).toContain("invalidateSidebarSessionShowMoreByPrefix(showMoreStateRef.current, 'project:')")
    expect(projectsResetEffect).toContain('setTimelineVisibleCount(SIDEBAR_SESSION_DISPLAY_STEP)')
    expect(projectsResetEffect).toContain('setProjectVisibleCounts({})')
    expect(tasksResetEffect).toContain("invalidateSidebarSessionShowMore(showMoreStateRef.current, 'global')")
    expect(tasksResetEffect).toContain('setGlobalVisibleCount(SIDEBAR_SESSION_DISPLAY_STEP)')
    expect(projectExpansionResetEffect).toContain('invalidateSidebarSessionShowMore(showMoreStateRef.current, `project:${projectId}`)')
    expect(projectExpansionResetEffect).toContain('expandedProjectIds.has(projectId)')
    const sharedSidebarPropsSource = appSource.match(/const sidebarCommonProps = \{[\s\S]*?\n {2}\}/)?.[0] ?? ''
    expect(sharedSidebarPropsSource).toContain('expandedProjectIds,')
    expect(sharedSidebarPropsSource).not.toContain('projectsCollapsed:')
    expect(sharedSidebarPropsSource).not.toContain('sidebarOpen')
    expect(sharedSidebarPropsSource).not.toContain('sectionOrder')
    expect(sidebarSource).toContain('useUIStore((s) => s.sidebarOpen)')
    expect(sidebarSource).toContain('useSidebarOrderingStore((s) => s.sidebarSectionOrder)')
    expect(appSource.match(/\{\.\.\.sidebarCommonProps\}/g)).toHaveLength(2)
  })

  it('keeps show-more aligned with regular session rows, muted, and removes the visible collapse control', () => {
    const controlsSource = sidebarModule.sessionDisplayControls

    expect(sidebarModule.classes).toContain("export const sidebarSessionRowBaseClass = 'group relative flex items-center gap-2 overflow-hidden rounded-lg py-1.5 text-left")
    expect(sidebarModule.classes).toContain("export const sidebarSessionTitleClass = 'quickforge-sidebar-label-in truncate text-sm font-[350] leading-5'")
    expect(controlsSource).toContain('sidebarRowClass(sidebarOpen)')
    expect(controlsSource).toContain('sidebarSessionTitleClass')
    expect(controlsSource).toContain("'w-full text-muted-foreground/50")
    expect(controlsSource).toContain("indent && sidebarOpen && 'pl-8'")
    const projectShowMoreSource = projectsSectionSource.match(/<SessionDisplayControls\s+visibleCount=\{projectVisibleCounts[\s\S]*?\/>/)?.[0] ?? ''
    expect(projectShowMoreSource).toContain('sidebarOpen={sidebarOpen}')
    expect(projectShowMoreSource).toContain('indent')
    expect(controlsSource).not.toContain("hover:text-muted-foreground/80")
    expect(controlsSource).not.toContain('text-xs')
    expect(controlsSource).not.toContain('onCollapse')
    expect(controlsSource).not.toContain('sidebarCollapseList')
    expect(i18nSource).not.toContain('sidebarCollapseList')
    expect(i18nSource).not.toContain("sidebarShowMore: 'Show less'")
    expect(sidebarModule.classes).toContain('export function sidebarRowClass(sidebarOpen: boolean)')
    expect(sidebarModule.classes).toContain('`${sidebarSessionRowBaseClass} ${sidebarOpen')
    expect(sidebarModule.headerNav).toContain('sidebarSessionTitleClass')
  })

  it('invalidates pending show-more requests before direct collapse and view-reset actions', () => {
    const displaySource = sidebarModule.useSidebarSessionDisplay
    const collapseTimelineSource = displaySource.match(/const collapseTimelineSessions[\s\S]*?\}, \[\]\)/)?.[0] ?? ''
    const collapseProjectSource = displaySource.match(/const collapseProjectSessions[\s\S]*?\}, \[\]\)/)?.[0] ?? ''
    const toggleAllSource = displaySource.match(/const toggleAllProjectsExpanded[\s\S]*?\}, \[expandedProjectIds, onToggleAllProjectsExpanded, projectCount\]\)/)?.[0] ?? ''
    const selectViewSource = interactionsSource.match(/const selectViewMode[\s\S]*?closeViewSortMenu\(\)\s*\}/)?.[0] ?? ''

    expect(collapseTimelineSource).toContain("invalidateSidebarSessionShowMore(showMoreStateRef.current, 'timeline')")
    expect(collapseProjectSource).toContain('invalidateSidebarSessionShowMore(showMoreStateRef.current, `project:${projectId}`)')
    expect(toggleAllSource).toContain('for (const projectId of expandedProjectIds)')
    expect(toggleAllSource).toContain('invalidateSidebarSessionShowMore(showMoreStateRef.current, `project:${projectId}`)')
    expect(selectViewSource).toContain('if (mode !== sessionViewMode) collapseTimelineSessions()')
    expect(allSidebarSectionsSource).not.toContain('onCollapse={')
  })

  it('temporarily collapses both sections during either section drag without mutating persisted collapse state', () => {
    expect(dndSource).toContain('isSectionDragging: draggingSectionId !== undefined')
    expect(sidebarSource).toContain('const projectsVisuallyCollapsed = projectsCollapsed || isSectionDragging')
    expect(sidebarSource).toContain('const conversationsVisuallyCollapsed = conversationsCollapsed || isSectionDragging')
    const sectionDragStart = dndSource.match(/const handleSectionDragStart[\s\S]*?\n {2}}, \[[^\]]*\]\)/)?.[0] ?? ''
    expect(sectionDragStart).not.toContain('onToggleProjectsCollapsed()')
    expect(sectionDragStart).not.toContain('onToggleConversationsCollapsed()')
    expect(projectsSectionSource).toContain('aria-expanded={!projectsVisuallyCollapsed}')
    expect(projectsSectionSource).toContain("!projectsVisuallyCollapsed && 'rotate-90'")
    expect(projectsSectionSource).toContain('projectsVisuallyCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass')
    expect(conversationsSectionSource).toContain('aria-expanded={!conversationsVisuallyCollapsed}')
    expect(conversationsSectionSource).toContain("!conversationsVisuallyCollapsed && 'rotate-90'")
    expect(conversationsSectionSource).toContain('conversationsVisuallyCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass')
    expect(projectsSectionSource.match(/isSectionDragging && 'transition-none'/g)).toHaveLength(1)
  })

  it('closes the Tasks content panel without a transition while preserving its expand animation', () => {
    const collapsePanelClass = sidebarModule.classes.match(/export const collapsePanelClass = '([^']+)'/)?.[1]
    const tasksPanelClassLine = conversationsSectionSource
      .split('\n')
      .find((line) => line.includes('conversationsVisuallyCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass'))

    expect(collapsePanelClass).toContain('transition-[grid-template-rows,opacity] duration-(--quickforge-dur-base)')
    expect(tasksPanelClassLine).toContain("conversationsVisuallyCollapsed && 'transition-none'")
    expect(tasksPanelClassLine).not.toContain("isSectionDragging && 'transition-none'")
  })

  it('completes start, cancel, and end state while locking horizontal section movement', () => {
    expect(sidebarSource).toContain('onDragStart={handleSectionDragStart}')
    expect(sidebarSource).toContain('onDragCancel={finishSectionDrag}')
    expect(sidebarSource).toContain('onDragEnd={handleSectionDragEnd}')
    expect(dndSource).toContain('const activeSectionId = sidebarSectionIdFromDndId(event.active.id)')
    expect(dndSource).toContain('if (activeSectionId) setDraggingSectionId(activeSectionId)')
    expect(dndSource).toContain('setDraggingSectionId(undefined)')
    expect(sidebarModule.sortableItems).toContain('transform ? { ...transform, x: 0 } : null')
  })

  it('does not restore a desktop collapsed width on viewport resize and clears stale inline width', () => {
    const resizeSource = sidebarModule.useSidebarResize
    const resizeEffect = resizeSource.match(/useEffect\(\(\) => \{\s*if \(isMobile \|\| !sidebarOpen\)[\s\S]*?\}, \[finishResizing, isMobile, sidebarWidth, sidebarOpen\]\)/)?.[0] ?? ''
    const finishResizeSource = resizeSource.match(/const finishResizing = useCallback\(\(finalWidth\?: number\) => \{[\s\S]*?\n\s{2}\}, \[restoreResizeBodyStyle\]\)/)?.[0] ?? ''

    expect(resizeEffect).toContain('if (isMobile || !sidebarOpen) return')
    expect(resizeEffect).toContain('window.addEventListener(\'resize\', syncWidthToViewport)')
    expect(finishResizeSource).toContain("asideRef.current?.style.removeProperty('width')")
  })

  it('clamps the section drag preview to the visible sections boundary so it cannot drag unbounded', () => {
    expect(dndSource).toContain('const sectionsDragBoundaryRef = useRef<HTMLDivElement | null>(null)')
    expect(sidebarSource).toContain('ref={sectionsDragBoundaryRef}')
    expect(dndSource).toContain('sectionDragStartScrollTopRef.current = sidebarScrollViewportRef.current?.scrollTop ?? 0')
    expect(dndSource).toContain('const restrictSectionDragToViewport = useCallback<Modifier>')
    expect(dndSource).toContain('(scrollViewport?.scrollTop ?? 0) - sectionDragStartScrollTopRef.current')
    expect(sidebarSource).toContain('modifiers={[restrictSectionDragToViewport]}')

    const sectionContextStart = sidebarSource.indexOf('sensors={sectionSensors}')
    const sectionContextSource = sidebarSource.slice(sectionContextStart, sidebarSource.indexOf('</DndContext>', sectionContextStart))
    expect(sectionContextSource).toContain('modifiers={[restrictSectionDragToViewport]}')
    expect(sectionContextSource).toContain('autoScroll={false}')
  })

  it('retains the nested project DnD context and project persistence callback', () => {
    const sectionContextIndex = sidebarSource.indexOf('sensors={sectionSensors}')
    const projectsSectionIndex = sidebarSource.indexOf('<SidebarProjectsSection', sectionContextIndex)
    expect(sectionContextIndex).toBeGreaterThan(-1)
    expect(projectsSectionIndex).toBeGreaterThan(sectionContextIndex)
    expect(projectsSectionSource).toContain('sensors={sensors}')
    expect(projectsSectionSource).toContain('<SortableContext items={projectIds} strategy={verticalListSortingStrategy}>')
    expect(dndSource).toContain('onReorderProjects(reordered)')
    expect(projectsSectionSource).toContain('autoScroll={{ canScroll: canAutoScrollProjectsViewport }}')
  })

  it('shares one App state and localStorage persistence across desktop and mobile sidebars', () => {
    const orderingStoreSource = readFileSync(new URL('../../src/stores/sidebar-ordering-store.ts', import.meta.url), 'utf8')
    const orderingHookSource = readFileSync(new URL('../../src/hooks/useSidebarOrdering.ts', import.meta.url), 'utf8')
    expect(orderingStoreSource).toContain('sidebarSectionOrder: loadSidebarSectionOrder()')
    expect(orderingStoreSource).toContain('saveSidebarSectionOrder(next)')
    expect(orderingHookSource).toContain('useSidebarOrderingStore')
    expect(sidebarSource).toContain('useSidebarOrderingStore((s) => s.sidebarSectionOrder)')
    expect(sidebarSource).toContain('useSidebarOrderingStore((s) => s.handleSidebarSectionReorder)')
    expect(appSource.match(/\{\.\.\.sidebarCommonProps\}/g)).toHaveLength(2)
  })
})
