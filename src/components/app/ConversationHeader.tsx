import {
  Activity,
  AlertTriangle,
  Archive,
  ChevronDown,
  Download,
  Ellipsis,
  Folder,
  GitBranch,
  GitFork,
  GitMerge,
  Loader2,
  Menu,
  MessageSquare,
  SquarePen,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Share2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MobileConversationActionSheet, MobileConversationTitlePill } from '@/components/app/MobileConversationHeaderControls'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { WorkbenchPortal } from '@/components/workbench/WorkbenchAnalog'
import { GitBranchMenu } from '@/components/git/GitBranchMenu'
import type { GitWorktreeInfo } from '@/components/workspace/workspace-types'
import { SessionTitleMarquee } from '@/components/sidebar/chat-sidebar/SessionTitleMarquee'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { sessionTitle, type SessionWorktree, type SessionWorktreeRequest, type SshExecutionTarget, type SshRemoteInfo } from '@/lib/types'
import { SessionSshTargetBadge } from '@/components/ssh/SessionSshTargetBadge'
import { useUIStore } from '@/stores/ui-store'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'

type GitBranchMenuCallbacks = React.ComponentProps<typeof GitBranchMenu>

export type AppMainWorktreeControls = {
  activePath?: string
  pendingRequest?: SessionWorktreeRequest | null
  onChangePendingRequest?: (next: SessionWorktreeRequest | null) => void
  onCreate?: () => void
  onStartSession?: (worktree: GitWorktreeInfo) => void
  onOpenSession?: (sessionId: string) => void
  onMerge?: (worktree: GitWorktreeInfo) => void
  onChanged?: () => void
  onDetach?: () => Promise<void> | void
  onRecreate?: () => Promise<void> | void
}

/** 主区顶栏：移动端菜单按钮、会话标题（含小屏项目/分支副行）、项目 chip、Git 分支
 *  菜单、「对话 / 轨迹」视图切换与会话「⋯」菜单（置顶 / 重命名 / 分享 / 归档）。
 *  conversationMenu 开合与「打开移动侧栏」直连 ui-store（原 props 已去除）。 */
export function ConversationHeader({
  headerRef,
  mobileActivity,
  sessionId,
  title,
  projectName,
  projectId,
  gitRepository,
  gitBranch,
  gitDirtyCount,
  worktree,
  sshRemote,
  sshExecutionTarget,
  onChangeSshExecutionTarget,
  branchMenuOpen,
  onBranchMenuToggle,
  onCheckout,
  onBranchCreated,
  onOpenGraph,
  onOpenChanges,
  onCreateWorktree,
  onStartWorktreeSession,
  onOpenWorktreeSession,
  onMergeWorktree,
  onWorktreeChanged,
  onDetachWorktree,
  onRecreateWorktree,
  showViewSwitch,
  conversationView,
  onSetConversationView,
  conversationMenuDisabled,
  isBotSession,
  currentSessionPinned,
  onTogglePinned,
  onRename,
  onShare,
  onArchive,
  mobileShell,
  isMobileViewport = false,
  onStartNewChat,
}: {
  headerRef: React.RefObject<HTMLElement | null>
  mobileActivity?: React.ComponentProps<typeof MobileConversationTitlePill>['activity']
  title: string
  sessionId?: string | null
  projectName?: string
  projectId?: string
  gitRepository: boolean
  gitBranch?: string
  gitDirtyCount: number
  worktree?: SessionWorktree | null
  sshRemote?: SshRemoteInfo | null
  sshExecutionTarget?: SshExecutionTarget | null
  onChangeSshExecutionTarget?: (target: SshExecutionTarget | null) => Promise<void> | void
  branchMenuOpen: boolean
  onBranchMenuToggle: () => void
  onCheckout: GitBranchMenuCallbacks['onCheckout']
  onBranchCreated: GitBranchMenuCallbacks['onCreated']
  onOpenGraph: () => void
  onOpenChanges: () => void
  onCreateWorktree?: () => void
  onStartWorktreeSession?: (worktree: GitWorktreeInfo) => void
  onOpenWorktreeSession?: (sessionId: string) => void
  onMergeWorktree?: (worktree: GitWorktreeInfo) => void
  onWorktreeChanged?: () => void
  onDetachWorktree?: () => Promise<void> | void
  onRecreateWorktree?: () => Promise<void> | void
  showViewSwitch: boolean
  conversationView: 'chat' | 'trace'
  onSetConversationView: (view: 'chat' | 'trace') => void
  conversationMenuDisabled: boolean
  isBotSession?: boolean
  currentSessionPinned: boolean
  onTogglePinned: () => void
  onRename: () => void
  onShare: () => void
  onArchive: () => void
  mobileShell: boolean
  isMobileViewport?: boolean
  onStartNewChat?: () => void
}) {
  const conversationMenuOpen = useUIStore((s) => s.conversationMenuOpen)
  const setConversationMenuOpen = useUIStore((s) => s.setConversationMenuOpen)
  const setMobileSidebarOpen = useUIStore((s) => s.setMobileSidebarOpen)
  const toggleConversationMenu = useCallback(() => setConversationMenuOpen((v) => !v), [setConversationMenuOpen])
  const closeConversationMenu = useCallback(() => setConversationMenuOpen(false), [setConversationMenuOpen])
  const workbenchOpen = useUIStore((s) => s.workbenchOpen)
  const setWorkbenchOpen = useUIStore((s) => s.setWorkbenchOpen)
  const [worktreeActionBusy, setWorktreeActionBusy] = useState<'detach' | 'recreate' | null>(null)
  const isWorktreeSession = Boolean(worktree?.path)
  const isWorktreeMissing = worktree?.status === 'missing'
  const activeWorktreePath = isWorktreeSession && !isWorktreeMissing ? worktree?.path : undefined
  const displayedBranch = gitBranch || worktree?.branch

  const handleDetach = useCallback(async () => {
    if (!onDetachWorktree || worktreeActionBusy) return
    setWorktreeActionBusy('detach')
    try {
      await onDetachWorktree()
    } finally {
      setWorktreeActionBusy(null)
    }
  }, [onDetachWorktree, worktreeActionBusy])

  const handleRecreate = useCallback(async () => {
    if (!onRecreateWorktree || worktreeActionBusy) return
    setWorktreeActionBusy('recreate')
    try {
      await onRecreateWorktree()
    } finally {
      setWorktreeActionBusy(null)
    }
  }, [onRecreateWorktree, worktreeActionBusy])

  const exportController = useRef<AbortController | null>(null)
  const [exporting, setExporting] = useState(false)
  useLayoutEffect(() => () => {
    exportController.current?.abort()
    exportController.current = null
  }, [sessionId])

  const handleExport = async () => {
    if (!sessionId || exportController.current) return
    closeConversationMenu()
    const controller = new AbortController()
    exportController.current = controller
    setExporting(true)
    const toast = { sessionId, title: t('exportHtml') }
    try {
      const { downloadTranscript } = await import('../chat/export/download')
      controller.signal.throwIfAborted()
      const result = await downloadTranscript(sessionId, controller.signal)
      if (!controller.signal.aborted) useTaskToastsStore.getState().addToast({ ...toast, status: 'idle', message: t('exportRequested', result) })
    } catch {
      if (!controller.signal.aborted) useTaskToastsStore.getState().addToast({ ...toast, status: 'error', message: t('exportFailed') })
    } finally {
      if (controller === exportController.current) exportController.current = null
      if (!exportController.current) setExporting(false)
    }
  }

  const displayTitle = sessionTitle(title)
  const canOpenMobileWorkspace = isMobileViewport && Boolean(projectId && mobileActivity?.openChanges) && !isBotSession

  return (
    <>
    <header ref={headerRef} className={cn(
      'flex shrink-0 items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)]',
      isMobileViewport ? 'quickforge-mobile-safe-header px-2 py-1.5' : 'h-14 px-3 pr-20',
    )}>
      <WorkbenchPortal open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />
      <Button
        variant="ghost"
        size="icon"
        className={cn('md:hidden shrink-0', isMobileViewport && 'quickforge-mobile-glass-btn size-10')}
        onClick={() => setMobileSidebarOpen(true)}
        aria-label={t('toggleSidebar')}
      >
        <Menu className="size-[18px]" />
      </Button>

      <div className="min-w-0 flex-1">
        <div className="flex max-w-full min-w-0 items-center gap-2">
          {isMobileViewport ? (
            <MobileConversationTitlePill
              key={sessionId}
              activity={mobileActivity}
              title={displayTitle}
              projectName={projectName}
              gitDirtyCount={gitDirtyCount}
              canOpenWorkspace={canOpenMobileWorkspace}
              onOpenChanges={mobileActivity?.openChanges ?? onOpenChanges}
            />
          ) : (
            <div className="min-w-0 max-w-[24rem]">
              <SessionTitleMarquee className="block w-full text-sm font-semibold" title={displayTitle} />
              {projectName || (gitRepository && gitBranch) ? (
                <div className="mt-0.5 flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-[11px] leading-tight text-muted-foreground sm:hidden">
                  {projectName ? (
                    <div className="flex min-w-0 items-center gap-1" title={projectName}>
                      <Folder className="size-3 shrink-0" />
                      <span className="min-w-0 truncate">{projectName}</span>
                    </div>
                  ) : null}
                  {gitRepository && gitBranch ? (
                    <div className="flex min-w-0 items-center gap-1" title={gitBranch}>
                      <GitBranch className="size-3 shrink-0" />
                      <span className="min-w-0 truncate">{gitBranch}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
          {!mobileShell && !isMobileViewport && projectName ? (
            <>
              <span aria-hidden="true" className="hidden select-none text-muted-foreground/50 md:inline">/</span>
              <div
                className="hidden h-7 max-w-[200px] shrink-0 items-center gap-1.5 px-1 text-xs text-[color-mix(in_oklab,var(--foreground)_78%,transparent)] md:inline-flex"
                title={projectName}
              >
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{projectName}</span>
              </div>
            </>
          ) : null}
          {!mobileShell && !isMobileViewport && !isBotSession ? (
            <SessionSshTargetBadge
              remote={sshRemote}
              executionTarget={sshExecutionTarget}
              canSwitch={Boolean(onChangeSshExecutionTarget)}
              onChangeTarget={onChangeSshExecutionTarget}
            />
          ) : null}
          {!mobileShell && !isMobileViewport && projectId && (gitRepository || isWorktreeSession) && displayedBranch ? (
            <div className="relative hidden shrink-0 items-center gap-1 md:flex" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                className={cn(
                  'inline-flex h-7 max-w-[210px] items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2 text-xs text-[color-mix(in_oklab,var(--foreground)_78%,transparent)] transition-[background-color,color,border-color] duration-(--quickforge-dur-fast) hover:border-[color-mix(in_oklab,var(--border)_75%,transparent)] hover:bg-muted hover:text-foreground',
                  branchMenuOpen && 'border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-muted text-foreground',
                  isWorktreeMissing && 'text-amber-600 dark:text-amber-400',
                )}
                onClick={onBranchMenuToggle}
                aria-label={t('gitBranchMenu')}
                aria-expanded={branchMenuOpen}
                title={isWorktreeSession && worktree?.path ? t('gitWorktreeBadgeTitle', { path: worktree.path }) : displayedBranch}
              >
                {isWorktreeSession ? (
                  <GitFork className={cn('size-3.5 shrink-0', isWorktreeMissing ? 'text-amber-600 dark:text-amber-400' : 'text-foreground')} />
                ) : (
                  <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 truncate">{displayedBranch}</span>
                {gitDirtyCount > 0 ? (
                  <span className="shrink-0 rounded-full bg-[color-mix(in_oklab,var(--quickforge-warn-strong)_14%,transparent)] px-1.5 font-mono text-[10.5px] font-semibold leading-4 text-[var(--quickforge-warn-strong)]">
                    {gitDirtyCount}
                  </span>
                ) : null}
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
              {isWorktreeSession && !isWorktreeMissing && worktree?.path && worktree.branch && onMergeWorktree ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground hover:text-foreground"
                  onClick={() => onMergeWorktree({
                    path: worktree.path,
                    head: '',
                    branch: worktree.branch,
                    detached: false,
                    bare: false,
                    locked: false,
                    prunable: false,
                    isMain: false,
                    exists: true,
                    managed: Boolean(worktree.managed),
                    dirtyCount: gitDirtyCount,
                    ahead: 0,
                    behind: 0,
                  })}
                  title={t('gitWorktreeMerge')}
                  aria-label={t('gitWorktreeMerge')}
                >
                  <GitMerge className="size-3.5" />
                </Button>
              ) : null}
              {branchMenuOpen ? (
                <GitBranchMenu
                  projectId={projectId}
                  worktreePath={activeWorktreePath}
                  currentBranch={displayedBranch}
                  dirtyCount={gitDirtyCount}
                  onCheckout={onCheckout}
                  onCreated={onBranchCreated}
                  onOpenGraph={onOpenGraph}
                  onOpenChanges={onOpenChanges}
                  onCreateWorktree={onCreateWorktree}
                  onStartWorktreeSession={onStartWorktreeSession}
                  onOpenWorktreeSession={onOpenWorktreeSession}
                  onMergeWorktree={onMergeWorktree}
                  onWorktreeChanged={onWorktreeChanged}
                />
              ) : null}
            </div>
          ) : null}
          {showViewSwitch && !isMobileViewport ? (
            <div className="quickforge-chat-view-switch hidden md:inline-flex" role="tablist" aria-label={t('trace.title')}>
              <button
                type="button"
                role="tab"
                aria-selected={conversationView === 'chat'}
                onClick={() => onSetConversationView('chat')}
              >
                <MessageSquare className="size-[14px]" />
                <span>{t('trace.viewChat')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={conversationView === 'trace'}
                onClick={() => onSetConversationView('trace')}
              >
                <Activity className="size-[14px]" />
                <span>{t('trace.viewTrace')}</span>
              </button>
            </div>
          ) : null}
          {!isMobileViewport ? (
            <PluginSlot slot="session.header" props={{ projectId, title }} className="shrink-0" />
          ) : null}
          <div className={isMobileViewport ? 'quickforge-mobile-action-island' : 'contents'}>
          {isMobileViewport && !conversationMenuDisabled && !isBotSession && onStartNewChat ? (
            <Button variant="ghost" size="icon"
              className="quickforge-mobile-glass-btn size-10 shrink-0 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={onStartNewChat}
              aria-label={t('mobileNewChat')}
            >
              <SquarePen className="size-[19px]" />
            </Button>
          ) : null}
          {isMobileViewport && conversationMenuDisabled ? null : (
          <div className="relative shrink-0" onClick={(event) => event.stopPropagation()}>
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                isMobileViewport ? 'quickforge-mobile-glass-btn size-10' : 'size-8 rounded-lg',
                'text-muted-foreground hover:bg-muted hover:text-foreground',
                conversationMenuOpen && 'bg-muted text-foreground',
              )}
              onClick={toggleConversationMenu}
              disabled={conversationMenuDisabled}
              aria-label={t('moreOptions')}
              aria-haspopup="menu"
              aria-expanded={conversationMenuOpen}
            >
              {exporting ? <Loader2 aria-label={t('exportBusy')} className="size-[18px] animate-spin" /> : <Ellipsis className="size-[18px]" />}
            </Button>
            {conversationMenuOpen && isMobileViewport ? (
              <MobileConversationActionSheet
                title={displayTitle}
                canOpenWorkspace={canOpenMobileWorkspace}
                gitDirtyCount={gitDirtyCount}
                isBotSession={isBotSession}
                currentSessionPinned={currentSessionPinned}
                onClose={closeConversationMenu}
                onOpenChanges={mobileActivity?.openChanges ?? onOpenChanges}
                onNewChat={!isBotSession ? onStartNewChat : undefined}
                onTogglePinned={onTogglePinned}
                onRename={onRename}
                onShare={onShare}
                exporting={exporting}
                onExport={handleExport}
                onArchive={onArchive}
              />
            ) : conversationMenuOpen ? (
              <div
                className={cn(
                  'fixed inset-x-2 top-14 z-40 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 shadow-quickforge md:absolute md:inset-x-auto md:left-0 md:top-full md:z-30 md:mt-1 md:min-w-44 md:max-h-none md:overflow-visible',
                  mobileShell && 'md:fixed md:inset-x-2 md:left-auto md:top-14 md:z-40 md:mt-0 md:max-h-[calc(100dvh-4rem)] md:min-w-0 md:overflow-y-auto lg:inset-x-2 lg:left-auto lg:top-14',
                )}
                role="menu"
                aria-label={t('moreOptions')}
              >
                {!isBotSession ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm transition-colors hover:bg-muted"
                    onClick={onTogglePinned}
                  >
                    {currentSessionPinned ? <PinOff className="size-[18px]" /> : <Pin className="size-[18px]" />}
                    <span>{currentSessionPinned ? t('unpinSession') : t('pinSession')}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className="flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm transition-colors hover:bg-muted"
                  onClick={onRename}
                >
                  <Pencil className="size-[18px]" />
                  <span>{t('renameSession')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm transition-colors hover:bg-muted"
                  onClick={onShare}
                >
                  <Share2 className="size-[18px]" />
                  <span>{t('shareSession')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm transition-colors hover:bg-muted"
                  onClick={handleExport}
                  disabled={exporting}
                >
                  <Download className="size-[18px]" />
                  <span>{exporting ? t('exportBusy') : t('exportHtml')}</span>
                </button>
                {!isBotSession ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm transition-colors hover:bg-muted"
                    onClick={onArchive}
                  >
                    <Archive className="size-[18px]" />
                    <span>{t('archiveSession')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          )}
          </div>
        </div>
      </div>
    </header>
    {isWorktreeMissing && worktree?.path ? (
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-amber-500/[0.06] px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
        <AlertTriangle className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate" title={worktree.path}>
          {t('gitWorktreeMissingBanner', { path: worktree.path })}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {onRecreateWorktree ? (
            <button
              type="button"
              disabled={worktreeActionBusy !== null}
              onClick={() => void handleRecreate()}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              {worktreeActionBusy === 'recreate' ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />}
              <span>{t('gitWorktreeRecreateAction')}</span>
            </button>
          ) : null}
          {onDetachWorktree ? (
            <button
              type="button"
              disabled={worktreeActionBusy !== null}
              onClick={() => void handleDetach()}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              {worktreeActionBusy === 'detach' ? <Loader2 className="size-3 animate-spin" /> : null}
              <span>{t('gitWorktreeDetachAction')}</span>
            </button>
          ) : null}
        </div>
      </div>
    ) : null}
    </>
  )
}
