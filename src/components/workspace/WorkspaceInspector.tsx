import { useInspectorGitState, useInspectorGit, useInspectorReviewSelection, useInspectorGitDemand } from './useInspectorGit'
import { useInspectorTabsState, useInspectorTabsEffects, useInspectorTabsActions, viewFromPanelKind } from './useInspectorTabs'
import { useInspectorLayoutState, useInspectorViewport, useInspectorVisibility, useInspectorWidth, useInspectorLayoutActions, WORKSPACE_INSPECTOR_MIN_WIDTH, INSPECTOR_KEYBOARD_RESIZE_STEP, getInspectorMaxWidth } from './useInspectorLayout'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ProjectInfo } from '@/lib/types'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { WebPreviewContent } from '@/components/preview/WebPreviewContent'
import { WorkspaceDocumentContent } from './WorkspaceDocumentContent'
const TerminalDock = lazy(() =>
  import('@/components/terminal/TerminalDock').then((m) => ({ default: m.TerminalDock })),
)
import { SubagentRunDetailContent } from './SubagentRunDetailContent'
import { BotProcessTabContent, type BotProcessAgentLike } from './BotProcessTabContent'
import { WorkflowRunDetailContent } from './WorkflowRunDetailContent'
import { SideChatTabContent, type SideChatComposerDraftMemory } from './SideChatTabContent'
import { BackgroundTasksTabContent } from './BackgroundTasksTabContent'
import type { BackgroundTaskView } from '@/lib/background-tasks-model'
import type { SideChatAgent } from './side-chat-agent'
import { subagentRunStore, activeSubagentRunStore } from '@/lib/subagent-run-detail'
import { workflowRunStore, activeWorkflowRunStore } from '@/lib/workflow-run-payload'
import type { PendingTerminalCommand } from '@/components/terminal/terminal-api'
import type { WorkspaceInspectorOpenRequest } from './workspace-types'
import type { WorkspacePanelTab } from './workspace-inspector-tabs'
import type { DocumentFormat } from './artifact-preview-utils'
import { shouldHandleWorkspaceInspectorRequest, workspaceInspectorGoalMatches } from './workspace-inspector-request'
import { createWorkspaceInspectorProjectGuard, upsertGoalTab } from './workspace-inspector-tabs'
import { GoalInspectorContent, type GoalInspectorBinding } from './GoalInspectorContent'
import { PANEL_TAB_ITEMS, panelTabLabel } from './workspace-panel-tabs'
import { lastRunChangePaths } from './workspace-path-utils'
import { useWorkspaceTree } from './useWorkspaceTree'
import { useWorkspaceReader } from './useWorkspaceReader'
import { WorkspaceInspectorHeader } from './WorkspaceInspectorHeader'
import { WorkspacePanelLanding } from './WorkspacePanelLanding'
import { WorkspaceInspectorSplitBody } from './WorkspaceInspectorSplitBody'

type WorkspaceInspectorProps = {
  goalBinding?: GoalInspectorBinding
  project?: ProjectInfo
  worktreePath?: string
  sessionId?: string
  runtimeScopeId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenCommitPush?: () => void
  onOpenGitWorkbench?: () => void
  onOpenProjectInExplorer?: (project: ProjectInfo) => void
  onOpenProjectInVSCode?: (project: ProjectInfo) => void
  onOpenProjectInIDEA?: (project: ProjectInfo) => void
  onPreviewArtifact?: (projectId: string, path: string) => void
  request?: WorkspaceInspectorOpenRequest
  onRequestHandled?: (id: number) => void
  artifacts?: AiTurnArtifact[]
  pendingTerminalCommand?: PendingTerminalCommand | null
  onPendingTerminalCommandHandled?: (id: number) => void
  globalTerminalOpen?: boolean
  onShowGlobalTerminal?: () => void
  sideChatAgent: SideChatAgent
  sideChatInputMemory: SideChatComposerDraftMemory
  sideChatRevision: number
  botProcessAgent?: BotProcessAgentLike | null
  sideChatEnabled: boolean
  backgroundTasks?: BackgroundTaskView[]
  onStopBackgroundTask?: (task: BackgroundTaskView) => void
  onOpenBackgroundTaskLog?: (task: BackgroundTaskView) => void
  onClearSideChat: () => void
  onFullscreenChange?: (fullscreen: boolean) => void
  conversationMinWidth?: number
  leftSidebarWidth?: number
  isMobileViewport?: boolean
  hideFileChanges?: boolean
}

const MOBILE_DESKTOP_ONLY_PANEL_KINDS = new Set<WorkspacePanelTab['kind']>([
  'terminal',
  'side-chat',
])

export function WorkspaceInspector({ goalBinding, project, worktreePath, sessionId, runtimeScopeId, open, onOpenChange, onOpenCommitPush, onOpenGitWorkbench, onOpenProjectInExplorer, onOpenProjectInVSCode, onOpenProjectInIDEA, onPreviewArtifact, request, onRequestHandled, artifacts = [], pendingTerminalCommand, onPendingTerminalCommandHandled, globalTerminalOpen = false, onShowGlobalTerminal, sideChatAgent, sideChatInputMemory, sideChatRevision, sideChatEnabled, botProcessAgent, backgroundTasks = [], onStopBackgroundTask, onOpenBackgroundTaskLog, onClearSideChat, onFullscreenChange, conversationMinWidth = 440, leftSidebarWidth = 0, isMobileViewport = false, hideFileChanges = false }: WorkspaceInspectorProps) {
  const gitState = useInspectorGitState()
  const { setChanges, setGitBranch, setIsGitRepository, setGitLoadStatus, setGitError, gitControllerRef } = gitState

  const canUseTerminal = Boolean(onShowGlobalTerminal)
  const availablePanelTabItems = useMemo(
    () => PANEL_TAB_ITEMS.filter((item) => (
      (canUseTerminal || item.kind !== 'terminal')
      && (sideChatEnabled || item.kind !== 'side-chat')
      && (!hideFileChanges || (item.kind !== 'files' && item.kind !== 'review'))
    )),
    [canUseTerminal, hideFileChanges, sideChatEnabled],
  )
  const tabState = useInspectorTabsState({ project, sessionId, canUseTerminal, hideFileChanges })
  const { panelTabs, setPanelTabs, activePanelTabId, setActivePanelTabId, draggingPanelTabId, menuOpen, setMenuOpen, tabListOpen, setTabListOpen, readerNavigationVisible, setReaderNavigationVisible, openPanelTabRef, openSubagentRunTabRef, openWorkflowRunTabRef, openBotProcessTabRef } = tabState

  const [reviewFilterOpen, setReviewFilterOpen] = useState(false)
  const [reviewFilesNavTarget, setReviewFilesNavTarget] = useState<{
    projectId?: string
    tabId: string
    reviewView?: 'review' | 'changes'
    readerTabId?: string
    requestId?: number
  } | null>(null)

  const layoutState = useInspectorLayoutState({ open, leftSidebarWidth, conversationMinWidth })
  const { leftWidth, isNavResizing, mounted, visible, mobileOverlay, width, isResizing, fullscreen, fullscreenAnimating, asideRef } = layoutState

  const menuRef = useRef<HTMLDivElement | null>(null)
  const tabListRef = useRef<HTMLDivElement | null>(null)
  const reviewFilterRef = useRef<HTMLDivElement | null>(null)

  const handledRequestIdRef = useRef<number | undefined>(undefined)
  const projectGuardRef = useRef(createWorkspaceInspectorProjectGuard())
  const openFileTabRef = useRef<((path: string, line?: number) => void) | undefined>(undefined)
  const openCommandLogTabRef = useRef<((logPath: string, logSessionId: string, label?: string) => void) | undefined>(undefined)
  const openDocumentTabRef = useRef<((path: string, format: DocumentFormat) => void) | undefined>(undefined)
  const openDiffTabRef = useRef<((path: string, switchToChanges: boolean) => void) | undefined>(undefined)

  useInspectorViewport({ setNarrowViewport: layoutState.setNarrowViewport })

  useEffect(() => {
    const guard = projectGuardRef.current
    return () => {
      guard.invalidate()
      // eslint-disable-next-line react-hooks/exhaustive-deps
      gitControllerRef.current?.abort()
    }
  }, [gitControllerRef])

  const projectId = project?.id
  // eslint-disable-next-line react-hooks/refs
  if (projectId) projectGuardRef.current.token(projectId)
  const activePanelTab = useMemo(
    () => panelTabs.find((tab) => tab.id === activePanelTabId),
    [activePanelTabId, panelTabs],
  )

  useEffect(() => {
    const workflowRunId = open && activePanelTab?.kind === 'workflow' ? activePanelTab.workflowRun?.runId : undefined
    activeWorkflowRunStore.set(workflowRunId)
    const subagentRunId = open && activePanelTab?.kind === 'subagent' ? activePanelTab.subagentRun?.runId : undefined
    activeSubagentRunStore.set(subagentRunId)
    return () => {
      activeWorkflowRunStore.set(undefined)
      activeSubagentRunStore.set(undefined)
    }
  }, [activePanelTab, open])
  const activeReaderTabId = activePanelTab?.activeReaderTabId
  const activeReaderTabs = useMemo(() => activePanelTab?.readerTabs || [], [activePanelTab?.readerTabs])
  const activeReaderTab = useMemo(
    () => activeReaderTabs.find((tab) => tab.id === activeReaderTabId),
    [activeReaderTabId, activeReaderTabs],
  )
  const hasFileTab = Boolean(activeReaderTab && activeReaderTab.mode !== 'browser' && (activePanelTab?.kind === 'reader' || (activePanelTab?.kind === 'review' && activeReaderTab.mode === 'diff')))
  const isFilesLanding = activePanelTab?.kind === 'files'
  const hasReaderPane = hasFileTab || isFilesLanding
  const showNavigationPanel = isFilesLanding || !hasFileTab || readerNavigationVisible
  const reviewFilesNavActive = Boolean(
    activePanelTab?.kind === 'review'
    && hasFileTab
    && readerNavigationVisible
    && reviewFilesNavTarget
    && reviewFilesNavTarget.projectId === projectId
    && reviewFilesNavTarget.tabId === activePanelTab.id
    && reviewFilesNavTarget.reviewView === activePanelTab.reviewView
    && reviewFilesNavTarget.readerTabId === activeReaderTabId
    && reviewFilesNavTarget.requestId === request?.id,
  )
  const navView: 'overview' | 'files' | 'changes' = activePanelTab?.kind === 'review'
    ? reviewFilesNavActive ? 'files' : activePanelTab.reviewView === 'review' ? 'overview' : 'changes'
    : 'files'
  const lastRunPaths = useMemo(() => lastRunChangePaths(artifacts, worktreePath || project?.path), [artifacts, project?.path, worktreePath])

  const git = useInspectorGit({ ...gitState, projectId, worktreePath, projectGuardRef, lastRunPaths })

  const tree = useWorkspaceTree({
    projectId,
    worktreePath,
    open,
    projectGuardRef,
    projectReset: { gitControllerRef, setChanges, setGitBranch, setGitError, setGitLoadStatus, setIsGitRepository },
  })

  useInspectorReviewSelection({ ...gitState, reviewFiles: git.reviewFiles })

  useInspectorVisibility({ ...layoutState, open, onFullscreenChange, leftSidebarWidth, conversationMinWidth, activePanelTab: activePanelTab, activeReaderTabId: activeReaderTabId })

  useEffect(() => {
    if (!menuOpen && !tabListOpen && !reviewFilterOpen) return undefined
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (menuOpen && !menuRef.current?.contains(target)) setMenuOpen(false)
      if (tabListOpen && !tabListRef.current?.contains(target)) setTabListOpen(false)
      if (reviewFilterOpen && !reviewFilterRef.current?.contains(target)) setReviewFilterOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        setTabListOpen(false)
        setReviewFilterOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen, reviewFilterOpen, setMenuOpen, setTabListOpen, tabListOpen])

  useEffect(() => {
    if (!open || !shouldHandleWorkspaceInspectorRequest(
      request,
      { projectId: projectId ?? 'global-workspace', runtimeScopeId },
      handledRequestIdRef.current,
    )) return
    handledRequestIdRef.current = request.id
    if (request.kind === 'review' && !hideFileChanges) {
      openPanelTabRef.current?.('review', request.view)
      if (request.path) {
        openDiffTabRef.current?.(request.path, false)
        setReaderNavigationVisible(false)
      }
    } else if (request.kind === 'reader') {
      openFileTabRef.current?.(request.path, request.line)
    } else if (request.kind === 'command-log') {
      openCommandLogTabRef.current?.(request.path, request.sessionId, request.label)
    } else if (request.kind === 'document') {
      openDocumentTabRef.current?.(request.path, request.format)
    } else if (request.kind === 'browser') {
      openPanelTabRef.current?.('browser', 'browser', { url: request.url, browserSessionId: request.browserSessionId || 'user-browser', reuseExistingBrowser: !request.url, focusIfExisting: request.focusIfExisting })
    } else if (request.kind === 'goal') {
      if (workspaceInspectorGoalMatches(request, goalBinding)) {
        const identity = { sessionId: request.sessionId, goalId: request.goalId, view: request.view }
        setPanelTabs((current) => upsertGoalTab(current, identity).tabs)
        setActivePanelTabId(upsertGoalTab([], identity).activePanelTabId)
      }
    } else if (request.kind === 'subagent') {
      const latest = subagentRunStore.get(request.payload.runId) ?? request.payload
      openSubagentRunTabRef.current?.(latest)
    } else if (request.kind === 'workflow') {
      const latest = workflowRunStore.get(request.payload.runId) ?? request.payload
      openWorkflowRunTabRef.current?.(latest)
    } else if (request.kind === 'bot-process') {
      openBotProcessTabRef.current?.(request.payload)
    } else if ((request.kind !== 'side-chat' || sideChatEnabled) && !(hideFileChanges && (request.kind === 'review' || request.kind === 'files'))) {
      openPanelTabRef.current?.(request.kind, viewFromPanelKind(request.kind))
    }
    onRequestHandled?.(request.id)
  }, [goalBinding, hideFileChanges, onRequestHandled, open, openBotProcessTabRef, openPanelTabRef, openSubagentRunTabRef, openWorkflowRunTabRef, projectId, request, runtimeScopeId, setActivePanelTabId, setPanelTabs, setReaderNavigationVisible, sideChatEnabled])
  useInspectorWidth({ ...layoutState, open, onFullscreenChange, leftSidebarWidth, conversationMinWidth, activePanelTab: activePanelTab, activeReaderTabId: activeReaderTabId })

  function updatePanelTab(id: string, updater: (tab: WorkspacePanelTab) => WorkspacePanelTab) {
    setPanelTabs((prev) => prev.map((tab) => tab.id === id ? updater(tab) : tab))
  }

  const { createPanelTab, createReaderPanelTab, openPanelTab, activatePanelTab, handlePanelTabDragStart, finishPanelTabDrag, handlePanelTabDragEnd, closePanelTab, closeOtherPanelTabs, closeAllPanelTabs } = useInspectorTabsActions({ ...tabState, onClearSideChat, onOpenChange, updatePanelTab })

  useInspectorGitDemand({ ...gitState, projectId, activePanelTab, loadGitStatus: git.loadGitStatus })

  useInspectorTabsEffects({ ...tabState, projectId, sessionId })

  const {
    openFileTab,
    selectDiffInPlace,
    selectPreviewFile,
    refreshActiveReader,
  } = useWorkspaceReader({
    projectId,
    worktreePath,
    projectGuardRef,
    panelTabs,
    setPanelTabs,
    setActivePanelTabId,
    activePanelTab,
    activeReaderTab,
    createPanelTab,
    createReaderPanelTab,
    openPanelTab,
    updatePanelTab,
    onPreviewArtifact,
    openFileTabRef,
    openCommandLogTabRef,
    openDocumentTabRef,
    openDiffTabRef,
  })

  async function refreshWorkspace() {
    await tree.refreshTree(refreshActiveReader)
  }

  function handleReaderNavigationVisibleChange(nextVisible: boolean) {
    if (!nextVisible) setReviewFilesNavTarget(null)
    setReaderNavigationVisible(nextVisible)
  }

  function handleActivatePanelTab(tab: WorkspacePanelTab) {
    setReviewFilesNavTarget(null)
    activatePanelTab(tab)
  }

  function handleOpenPanelTab(...args: Parameters<typeof openPanelTab>) {
    setReviewFilesNavTarget(null)
    return openPanelTab(...args)
  }

  function revealFileInTree(filePath: string) {
    if (activePanelTab?.kind === 'review') {
      setReviewFilesNavTarget({
        projectId,
        tabId: activePanelTab.id,
        reviewView: activePanelTab.reviewView,
        readerTabId: activeReaderTabId,
        requestId: request?.id,
      })
    }
    setReaderNavigationVisible(true)
    tree.revealPath(filePath)
  }

  const { startResizing, resize, stopResizing, resizeByKeyboard, startNavResizing, navResize, stopNavResizing, toggleFullscreen } = useInspectorLayoutActions({ ...layoutState, open, onFullscreenChange, leftSidebarWidth, conversationMinWidth, activePanelTab: activePanelTab, activeReaderTabId: activeReaderTabId })

  if (!mounted) return null

  return (
    <>
      <aside
        ref={asideRef}
        className={cn(
          'relative shrink-0 overflow-hidden flex-col bg-background transition-[width,min-width,max-width,opacity,transform] duration-(--quickforge-dur-base) ease-(--quickforge-ease-out) lg:flex',
          mobileOverlay ? 'quickforge-workspace-inspector-fullscreen z-20 flex rounded-none border-l-0' : 'hidden',
          isMobileViewport && 'quickforge-mobile-safe-viewer',
          visible ? 'translate-x-0 opacity-100' : 'w-0 min-w-0 max-w-0 translate-x-4 opacity-0',
          isResizing ? 'transition-none' : '',
          fullscreen ? 'quickforge-workspace-inspector-fullscreen z-40 rounded-none border-l-0' : undefined,
        )}
        style={visible && !fullscreen && !mobileOverlay ? { width, minWidth: WORKSPACE_INSPECTOR_MIN_WIDTH, maxWidth: getInspectorMaxWidth(leftSidebarWidth, conversationMinWidth) } : undefined}
      >
        {visible && !fullscreen && !mobileOverlay ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-valuemin={WORKSPACE_INSPECTOR_MIN_WIDTH}
            aria-valuemax={getInspectorMaxWidth(leftSidebarWidth, conversationMinWidth)}
            aria-valuenow={width}
            aria-label={t('workspaceResizePanel')}
            tabIndex={0}
            className="absolute inset-y-0 -left-2 z-20 w-4 cursor-col-resize bg-transparent focus-visible:bg-[color-mix(in_oklab,var(--ring)_20%,transparent)] focus-visible:outline-none"
            onPointerDown={startResizing}
            onPointerMove={resize}
            onPointerUp={stopResizing}
            onPointerCancel={stopResizing}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              resizeByKeyboard(event.key === 'ArrowLeft' ? INSPECTOR_KEYBOARD_RESIZE_STEP : -INSPECTOR_KEYBOARD_RESIZE_STEP)
            }}
          />
        ) : null}
        {isMobileViewport ? (
          <header className="quickforge-mobile-safe-header flex shrink-0 items-center gap-2 px-2 py-1.5">
            <Button
              variant="ghost"
              size="icon"
              className="quickforge-mobile-glass-btn size-[44px] shrink-0 text-foreground"
              onClick={() => {
                if (activePanelTab?.kind === 'review' && activeReaderTab) {
                  updatePanelTab(activePanelTab.id, (tab) => ({ ...tab, activeReaderTabId: undefined }))
                  return
                }
                onOpenChange(false)
              }}
              aria-label={t('mobileBackToChat')}
            >
              <ArrowLeft className="size-5" />
            </Button>
            <div className="quickforge-mobile-title-pill">
              <div className="max-w-full truncate text-sm font-semibold text-foreground">
                {activePanelTab ? panelTabLabel(activePanelTab, project?.name) : t('workspacePanel')}
              </div>
            </div>
          </header>
        ) : (
          <WorkspaceInspectorHeader
            panelTabs={panelTabs}
            activePanelTab={activePanelTab}
            projectName={project?.name}
            tabListOpen={tabListOpen}
            setTabListOpen={setTabListOpen}
            tabListRef={tabListRef}
            menuRef={menuRef}
            menuOpen={menuOpen}
            setMenuOpen={setMenuOpen}
            draggingPanelTabId={draggingPanelTabId}
            activatePanelTab={handleActivatePanelTab}
            closePanelTab={closePanelTab}
            closeOtherPanelTabs={closeOtherPanelTabs}
            closeAllPanelTabs={closeAllPanelTabs}
            handlePanelTabDragStart={handlePanelTabDragStart}
            finishPanelTabDrag={finishPanelTabDrag}
            handlePanelTabDragEnd={handlePanelTabDragEnd}
            openPanelTab={handleOpenPanelTab}
            onOpenAgentBrowser={sessionId ? () => handleOpenPanelTab('browser', 'browser', { browserSessionId: `agent-browser:${sessionId}`, reuseExistingBrowser: true, focusIfExisting: true }) : undefined}
            agentBrowserActive={activePanelTab?.kind === 'browser' && Boolean(activePanelTab.browserSessionId?.startsWith('agent-browser:'))}
            availablePanelTabItems={availablePanelTabItems}
            fullscreen={fullscreen}
            fullscreenAnimating={fullscreenAnimating}
            globalTerminalOpen={globalTerminalOpen}
            onShowGlobalTerminal={onShowGlobalTerminal}
            onOpenChange={onOpenChange}
            toggleFullscreen={toggleFullscreen}
          />
        )}

        <div className={cn('flex min-h-0 flex-1 transition-opacity duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)', fullscreenAnimating ? 'opacity-0' : 'opacity-100')}>
          {isMobileViewport && activePanelTab && MOBILE_DESKTOP_ONLY_PANEL_KINDS.has(activePanelTab.kind) ? (
            <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {t('mobileDesktopOnlyHint')}
            </div>
          ) : !project?.id && activePanelTab?.kind !== 'goal' && activePanelTab?.kind !== 'subagent' && activePanelTab?.kind !== 'workflow' && activePanelTab?.kind !== 'bot-process' && activePanelTab?.kind !== 'side-chat' && activePanelTab?.kind !== 'background-tasks' && activePanelTab?.kind !== 'browser' ? (
            <div className="p-4 text-sm text-muted-foreground">{t('workspaceSelectProject')}</div>
          ) : !activePanelTab ? (
            <WorkspacePanelLanding
              items={isMobileViewport
                ? availablePanelTabItems.filter((item) => !MOBILE_DESKTOP_ONLY_PANEL_KINDS.has(item.kind))
                : availablePanelTabItems}
              onOpenPanelTab={(kind) => openPanelTab(kind, viewFromPanelKind(kind))}
              onOpenAgentBrowser={sessionId ? () => handleOpenPanelTab('browser', 'browser', { browserSessionId: `agent-browser:${sessionId}`, reuseExistingBrowser: true, focusIfExisting: true }) : undefined}
            />
          ) : activePanelTab.kind === 'goal' ? (
            goalBinding && activePanelTab.goal && workspaceInspectorGoalMatches(activePanelTab.goal, goalBinding) ? (
              <GoalInspectorContent key={`${goalBinding.sessionId}:${goalBinding.goal.id}`} {...goalBinding} active={open} view={activePanelTab.goal.view} onViewChange={(view) => setPanelTabs((current) => current.map((tab) => tab.id === activePanelTab.id && tab.goal ? { ...tab, goal: { ...tab.goal, view } } : tab))} />
            ) : <div className="p-4 text-sm text-muted-foreground">{t('goalUnavailable')}</div>
          ) : activePanelTab.kind === 'subagent' ? (
            <SubagentRunDetailContent payload={activePanelTab.subagentRun} />
          ) : activePanelTab.kind === 'bot-process' ? (
            <BotProcessTabContent payload={activePanelTab.botProcess} agent={botProcessAgent} sessionId={sessionId} />
          ) : activePanelTab.kind === 'workflow' ? (
            <WorkflowRunDetailContent payload={activePanelTab.workflowRun} />
          ) : activePanelTab.kind === 'side-chat' ? (
            <SideChatTabContent
              agent={sideChatAgent}
              inputMemory={sideChatInputMemory}
              revision={sideChatRevision}
            />
          ) : activePanelTab.kind === 'browser' ? (
            <WebPreviewContent
              key={`${activePanelTab.id}:${activePanelTab.browserSessionId || 'user-browser'}`}
              url={activePanelTab.url || ''}
               browserSessionId={activePanelTab.browserSessionId || 'user-browser'}
              onUrlChange={(url) => {
                updatePanelTab(activePanelTab.id, (tab) => ({ ...tab, url }))
              }}
              projectId={project?.id}
              externalReloadToken={activePanelTab.reloadNonce}
            />
          ) : activePanelTab.kind === 'document' && activePanelTab.document && projectId ? (
            <WorkspaceDocumentContent
              key={activePanelTab.id}
              projectId={projectId}
              path={activePanelTab.document.path}
              format={activePanelTab.document.format}
              reloadNonce={activePanelTab.reloadNonce}
            />
          ) : activePanelTab.kind === 'background-tasks' ? (
            <BackgroundTasksTabContent
              tasks={backgroundTasks}
              sessionId={sessionId}
              onStopTask={onStopBackgroundTask}
              onOpenLog={onOpenBackgroundTaskLog}
            />
          ) : activePanelTab.kind === 'terminal' ? (
            <Suspense fallback={null}>
              <TerminalDock
                key={activePanelTab.id}
                project={project}
                worktreePath={worktreePath}
                pendingCommand={pendingTerminalCommand}
                onPendingCommandHandled={onPendingTerminalCommandHandled}
                onCollapse={() => closePanelTab(activePanelTab.id)}
                variant="panel"
                singleSession
                panelInstanceId={activePanelTab.id}
                panelSessionId={activePanelTab.terminalSessionId}
                onPanelSessionReady={(sessionId) => updatePanelTab(activePanelTab.id, (tab) => ({ ...tab, terminalSessionId: sessionId }))}
              />
            </Suspense>
          ) : (
            <WorkspaceInspectorSplitBody
              project={project}
              projectId={projectId}
              worktreePath={worktreePath}
              artifacts={artifacts}
              activeReaderTab={activeReaderTab}
              hasReaderPane={hasReaderPane}
              isFilesLanding={isFilesLanding}
              readerNavigationVisible={readerNavigationVisible}
              setReaderNavigationVisible={handleReaderNavigationVisibleChange}
              showNavigationPanel={showNavigationPanel}
              navView={navView}
              navWidth={leftWidth}
              isNavResizing={isNavResizing}
              startNavResizing={startNavResizing}
              navResize={navResize}
              stopNavResizing={stopNavResizing}
              gitState={gitState}
              git={git}
              tree={tree}
              reviewFilterOpen={reviewFilterOpen}
              setReviewFilterOpen={setReviewFilterOpen}
              reviewFilterRef={reviewFilterRef}
              openFileTabRef={openFileTabRef}
              openFileTab={openFileTab}
              selectDiffInPlace={selectDiffInPlace}
              selectPreviewFile={selectPreviewFile}
              refreshWorkspace={refreshWorkspace}
              refreshActiveReader={refreshActiveReader}
              onRevealInTree={revealFileInTree}
              onOpenCommitPush={onOpenCommitPush}
              onOpenGitWorkbench={onOpenGitWorkbench}
              onOpenProjectInExplorer={onOpenProjectInExplorer}
              onOpenProjectInVSCode={onOpenProjectInVSCode}
              onOpenProjectInIDEA={onOpenProjectInIDEA}
              isMobileViewport={isMobileViewport}
            />
          )}
        </div>
      </aside>
    </>
  )
}
