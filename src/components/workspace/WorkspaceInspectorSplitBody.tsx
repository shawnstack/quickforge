import type { Dispatch, PointerEvent, RefObject, SetStateAction } from 'react'
import type { ProjectInfo } from '@/lib/types'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { showAlert } from '@/components/ui/confirm-dialog'
import { openWorkspaceExternal } from './workspace-api'
import { NAV_PANEL_MAX_WIDTH, NAV_PANEL_MIN_WIDTH } from './useInspectorLayout'
import type { useInspectorGit, useInspectorGitState } from './useInspectorGit'
import type { useWorkspaceTree } from './useWorkspaceTree'
import type { ReaderTab } from './workspace-inspector-tabs'
import { WorkspaceOverview } from './WorkspaceOverview'
import { WorkspaceReaderPane } from './WorkspaceReaderPanel'
import { WorkspaceTreePanel } from './WorkspaceTreePanel'
import { WorkspaceReviewPanel } from './WorkspaceReviewPanel'

type InspectorGitViewState = Pick<
  ReturnType<typeof useInspectorGitState>,
  | 'changes'
  | 'gitBranch'
  | 'isGitRepository'
  | 'gitLoadStatus'
  | 'gitError'
  | 'reviewFilter'
  | 'setReviewFilter'
  | 'expandedDiffPath'
  | 'expandedDiff'
  | 'expandedDiffLoading'
  | 'expandedDiffError'
  | 'expandedDiffNoChanges'
  | 'pendingGitAction'
>

type WorkspaceInspectorSplitBodyProps = {
  project?: ProjectInfo
  projectId?: string
  worktreePath?: string
  artifacts: AiTurnArtifact[]
  activeReaderTab?: ReaderTab
  hasReaderPane: boolean
  isFilesLanding: boolean
  readerNavigationVisible: boolean
  setReaderNavigationVisible: (visible: boolean) => void
  showNavigationPanel: boolean
  navView: 'overview' | 'files' | 'changes'
  navWidth: number
  isNavResizing: boolean
  startNavResizing: (event: PointerEvent<HTMLDivElement>) => void
  navResize: (event: PointerEvent<HTMLDivElement>) => void
  stopNavResizing: (event: PointerEvent<HTMLDivElement>) => void
  gitState: InspectorGitViewState
  git: ReturnType<typeof useInspectorGit>
  tree: ReturnType<typeof useWorkspaceTree>
  reviewFilterOpen: boolean
  setReviewFilterOpen: Dispatch<SetStateAction<boolean>>
  reviewFilterRef: RefObject<HTMLDivElement | null>
  openFileTabRef: RefObject<((path: string, line?: number) => void) | undefined>
  openFileTab: (path: string, line?: number) => void | Promise<void>
  selectDiffInPlace: (path: string) => void
  selectPreviewFile: (path: string) => void
  refreshWorkspace: () => void
  refreshActiveReader: () => void
  onRevealInTree: (path: string) => void
  onOpenCommitPush?: () => void
  onOpenGitWorkbench?: () => void
  onOpenProjectInExplorer?: (project: ProjectInfo) => void
  onOpenProjectInVSCode?: (project: ProjectInfo) => void
  onOpenProjectInIDEA?: (project: ProjectInfo) => void
  isMobileViewport?: boolean
}

/** 文件/审阅工作区双栏主体：渲染 Reader 窗格、可拖拽导航分隔条与右侧导航视图。 */
export function WorkspaceInspectorSplitBody({
  project,
  projectId,
  worktreePath,
  artifacts,
  activeReaderTab,
  hasReaderPane,
  isFilesLanding,
  readerNavigationVisible,
  setReaderNavigationVisible,
  showNavigationPanel,
  navView,
  navWidth,
  isNavResizing,
  startNavResizing,
  navResize,
  stopNavResizing,
  gitState,
  git,
  tree,
  reviewFilterOpen,
  setReviewFilterOpen,
  reviewFilterRef,
  openFileTabRef,
  openFileTab,
  selectDiffInPlace,
  selectPreviewFile,
  refreshWorkspace,
  refreshActiveReader,
  onRevealInTree,
  onOpenCommitPush,
  onOpenGitWorkbench,
  onOpenProjectInExplorer,
  onOpenProjectInVSCode,
  onOpenProjectInIDEA,
  isMobileViewport = false,
}: WorkspaceInspectorSplitBodyProps) {
  const showExternalOpen = !isMobileViewport && Boolean(onOpenProjectInExplorer || onOpenProjectInVSCode || onOpenProjectInIDEA)
  const mobileShowingReader = isMobileViewport && Boolean(activeReaderTab) && hasReaderPane
  const renderReaderPane = isMobileViewport ? mobileShowingReader : hasReaderPane
  const renderNavigationPanel = isMobileViewport ? !mobileShowingReader : showNavigationPanel

  function handleOpenChangedFile(file: { path: string; status: string }) {
    if (file.status === 'deleted') return
    void openFileTab(file.path)
  }

  async function handleOpenSelectedChangeExternally(target: 'explorer' | 'vscode' | 'idea') {
    if (!project) return
    if (!git.selectedReviewFile) {
      if (target === 'explorer') onOpenProjectInExplorer?.(project)
      else if (target === 'idea') onOpenProjectInIDEA?.(project)
      else onOpenProjectInVSCode?.(project)
      return
    }
    if (!projectId) return
    try {
      await openWorkspaceExternal(projectId, git.selectedReviewFile.path, target, worktreePath)
    } catch (err) {
      const fallback = target === 'explorer'
        ? t('openInExplorerFailed')
        : target === 'idea'
          ? t('openInIDEAFailed')
          : t('openInVSCodeFailed')
      await showAlert(err instanceof Error ? err.message : fallback)
    }
  }

  return (
    <>
      {renderReaderPane ? (
        <WorkspaceReaderPane
          project={project}
          activeReaderTab={activeReaderTab}
          isFilesLanding={isFilesLanding}
          navigationVisible={readerNavigationVisible}
          onNavigationVisibleChange={setReaderNavigationVisible}
          allowExternalOpen={Boolean(activeReaderTab && activeReaderTab.source !== 'command-log' && showExternalOpen)}
          titleLabel={activeReaderTab?.source === 'command-log'
            ? (activeReaderTab.label ? t('commandLogTabLabel', { command: activeReaderTab.label }) : t('commandLogTabFallback'))
            : undefined}
          openFileTabRef={openFileTabRef}
          onRefresh={refreshActiveReader}
          onRevealInTree={onRevealInTree}
          isMobileViewport={isMobileViewport}
        />
      ) : null}

      {!isMobileViewport && renderReaderPane && (isFilesLanding || readerNavigationVisible) ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-valuemin={NAV_PANEL_MIN_WIDTH}
          aria-valuemax={NAV_PANEL_MAX_WIDTH}
          aria-valuenow={navWidth}
          className={cn(
            'group relative z-10 w-1.5 shrink-0 cursor-col-resize bg-transparent transition-colors',
            isNavResizing ? '' : 'hover:bg-[color-mix(in_oklab,var(--border)_52%,transparent)]',
          )}
          onPointerDown={startNavResizing}
          onPointerMove={navResize}
          onPointerUp={stopNavResizing}
          onPointerCancel={stopNavResizing}
        />
      ) : null}

      {renderNavigationPanel ? (
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-col',
            !isMobileViewport && renderReaderPane ? 'shrink-0 border-l border-[color-mix(in_oklab,var(--border)_60%,transparent)]' : 'flex-1',
          )}
          style={!isMobileViewport && renderReaderPane ? { width: navWidth, minWidth: NAV_PANEL_MIN_WIDTH, maxWidth: NAV_PANEL_MAX_WIDTH } : undefined}
        >
          <div className={cn('min-h-0 min-w-0 flex-1 p-2', navView === 'changes' ? 'flex flex-col overflow-hidden' : 'overflow-auto')}>
            {navView === 'overview' ? (
              <WorkspaceOverview
                project={project}
                artifacts={artifacts}
                changesCount={gitState.changes.length}
                changedPaths={git.changedPaths}
                isGitRepository={gitState.isGitRepository}
                gitBranch={gitState.gitBranch}
                onSelectFile={openFileTab}
                onSelectDiff={selectDiffInPlace}
                onPreviewFile={selectPreviewFile}
              />
            ) : null}
            {navView === 'files' ? (
              <WorkspaceTreePanel
                projectId={projectId}
                filter={tree.filter}
                setFilter={tree.setFilter}
                trimmedFilter={tree.trimmedFilter}
                treeState={tree.treeState}
                expandedPaths={tree.expandedPaths}
                displayedEntries={tree.displayedEntries}
                searchState={tree.searchState}
                treeRefreshing={tree.treeRefreshing}
                selectedPath={activeReaderTab?.mode === 'file' ? activeReaderTab.path : undefined}
                gitStatuses={git.gitStatuses}
                runWorkspaceSearch={tree.runWorkspaceSearch}
                refreshWorkspace={refreshWorkspace}
                toggleTreeDirectory={tree.toggleTreeDirectory}
                loadTreeDirectory={tree.loadTreeDirectory}
                onOpenFile={openFileTab}
                onPreviewFile={selectPreviewFile}
              />
            ) : null}
            {navView === 'changes' ? (
              <WorkspaceReviewPanel
                project={project}
                gitLoadStatus={gitState.gitLoadStatus}
                gitError={gitState.gitError}
                gitLoading={git.gitLoading}
                isGitRepository={gitState.isGitRepository}
                loadGitStatus={git.loadGitStatus}
                reviewFilter={gitState.reviewFilter}
                setReviewFilter={gitState.setReviewFilter}
                reviewFilterOpen={reviewFilterOpen}
                setReviewFilterOpen={setReviewFilterOpen}
                reviewFilterRef={reviewFilterRef}
                selectedReviewFile={git.selectedReviewFile}
                showExternalOpen={showExternalOpen}
                onOpenSelectedChangeExternally={(target) => { void handleOpenSelectedChangeExternally(target) }}
                onOpenCommitPush={onOpenCommitPush}
                onOpenGitWorkbench={onOpenGitWorkbench}
                reviewFiles={git.reviewFiles}
                expandedDiffPath={gitState.expandedDiffPath}
                expandedDiff={gitState.expandedDiff}
                expandedDiffLoading={gitState.expandedDiffLoading}
                expandedDiffError={gitState.expandedDiffError}
                expandedDiffNoChanges={gitState.expandedDiffNoChanges}
                toggleReviewDiff={git.toggleReviewDiff}
                onOpenChangedFile={handleOpenChangedFile}
                onRestoreFile={git.handleRestoreFile}
                onStageFile={git.handleStageFile}
                onUnstageFile={git.handleUnstageFile}
                onRestoreAll={git.handleRestoreAll}
                onStageAll={git.handleStageAll}
                onUnstageAll={git.handleUnstageAll}
                pendingGitAction={gitState.pendingGitAction}
                isMobileViewport={isMobileViewport}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  )
}
