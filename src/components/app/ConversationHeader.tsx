import {
  Activity,
  Archive,
  ChevronDown,
  Ellipsis,
  Folder,
  GitBranch,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  Share2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { WorkbenchPortal } from '@/components/workbench/WorkbenchAnalog'
import { GitBranchMenu } from '@/components/git/GitBranchMenu'
import { SessionTitleMarquee } from '@/components/sidebar/chat-sidebar/SessionTitleMarquee'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { sessionTitle } from '@/lib/types'
import { useUIStore } from '@/stores/ui-store'
import { useCallback } from 'react'

type GitBranchMenuCallbacks = React.ComponentProps<typeof GitBranchMenu>

/** 主区顶栏：移动端菜单按钮、会话标题（含小屏项目/分支副行）、项目 chip、Git 分支
 *  菜单、「对话 / 轨迹」视图切换与会话「⋯」菜单（置顶 / 重命名 / 分享 / 归档）。
 *  conversationMenu 开合与「打开移动侧栏」直连 ui-store（原 props 已去除）。 */
export function ConversationHeader({
  headerRef,
  title,
  projectName,
  projectId,
  gitRepository,
  gitBranch,
  gitDirtyCount,
  branchMenuOpen,
  onBranchMenuToggle,
  onCheckout,
  onBranchCreated,
  onOpenGraph,
  onOpenChanges,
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
  title: string
  projectName?: string
  projectId?: string
  gitRepository: boolean
  gitBranch?: string
  gitDirtyCount: number
  branchMenuOpen: boolean
  onBranchMenuToggle: () => void
  onCheckout: GitBranchMenuCallbacks['onCheckout']
  onBranchCreated: GitBranchMenuCallbacks['onCreated']
  onOpenGraph: () => void
  onOpenChanges: () => void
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

  const displayTitle = sessionTitle(title)

  const handleMobileAction = (action: () => void) => {
    closeConversationMenu()
    action()
  }

  return (
    <header ref={headerRef} className={cn(
      'flex shrink-0 items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)]',
      isMobileViewport ? 'quickforge-mobile-safe-header px-2 py-1.5' : 'h-14 px-3 pr-20',
    )}>
      <WorkbenchPortal open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />
      <Button
        variant="ghost"
        size="icon"
        className={cn('md:hidden shrink-0', isMobileViewport && 'size-10 rounded-xl')}
        onClick={() => setMobileSidebarOpen(true)}
        aria-label={t('toggleSidebar')}
      >
        <Menu className="size-[18px]" />
      </Button>

      <div className="min-w-0 flex-1">
        <div className="flex max-w-full min-w-0 items-center gap-2">
          <div className={cn(isMobileViewport ? 'min-w-0 flex-1' : 'min-w-0 max-w-[24rem]')}>
            {isMobileViewport ? (
              <div className="truncate text-sm font-semibold leading-snug text-foreground">{displayTitle}</div>
            ) : (
              <SessionTitleMarquee className="block w-full text-sm font-semibold" title={displayTitle} />
            )}
            {isMobileViewport ? (
              projectName ? (
                <div className="mt-0.5 flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[11px] leading-tight text-muted-foreground" title={projectName}>
                  <Folder className="size-3 shrink-0" />
                  <span className="min-w-0 truncate">{projectName}</span>
                </div>
              ) : null
            ) : projectName || (gitRepository && gitBranch) ? (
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
          {!mobileShell && !isMobileViewport && projectId && gitRepository && gitBranch ? (
            <div className="relative hidden shrink-0 md:block" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                className={cn(
                  'inline-flex h-7 max-w-[210px] items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2 text-xs text-[color-mix(in_oklab,var(--foreground)_78%,transparent)] transition-[background-color,color,border-color] duration-(--quickforge-dur-fast) hover:border-[color-mix(in_oklab,var(--border)_75%,transparent)] hover:bg-muted hover:text-foreground',
                  branchMenuOpen && 'border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-muted text-foreground',
                )}
                onClick={onBranchMenuToggle}
                aria-label={t('gitBranchMenu')}
                aria-expanded={branchMenuOpen}
              >
                <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{gitBranch}</span>
                {gitDirtyCount > 0 ? (
                  <span className="shrink-0 rounded-full bg-[color-mix(in_oklab,var(--quickforge-warn-strong)_14%,transparent)] px-1.5 font-mono text-[10.5px] font-semibold leading-4 text-[var(--quickforge-warn-strong)]">
                    {gitDirtyCount}
                  </span>
                ) : null}
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
              {branchMenuOpen ? (
                <GitBranchMenu
                  projectId={projectId}
                  currentBranch={gitBranch}
                  dirtyCount={gitDirtyCount}
                  onCheckout={onCheckout}
                  onCreated={onBranchCreated}
                  onOpenGraph={onOpenGraph}
                  onOpenChanges={onOpenChanges}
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
          {isMobileViewport && !conversationMenuDisabled && !isBotSession && onStartNewChat ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-10 shrink-0 rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={onStartNewChat}
              aria-label={t('mobileNewChat')}
            >
              <MessageSquarePlus className="size-[18px]" />
            </Button>
          ) : null}
          {isMobileViewport && conversationMenuDisabled ? null : (
          <div className="relative shrink-0" onClick={(event) => event.stopPropagation()}>
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                isMobileViewport ? 'size-10 rounded-xl' : 'size-8 rounded-lg',
                'text-muted-foreground hover:bg-muted hover:text-foreground',
                conversationMenuOpen && 'bg-muted text-foreground',
              )}
              onClick={toggleConversationMenu}
              disabled={conversationMenuDisabled}
              aria-label={t('moreOptions')}
              aria-haspopup="menu"
              aria-expanded={conversationMenuOpen}
            >
              <Ellipsis className="size-[18px]" />
            </Button>
            {conversationMenuOpen && isMobileViewport ? (
              <MobileBottomSheet
                open
                title={displayTitle}
                ariaLabel={t('moreOptions')}
                onClose={closeConversationMenu}
              >
                <div className="flex flex-col gap-0.5 py-1" role="menu" aria-label={t('moreOptions')}>
                  {!isBotSession ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-muted"
                      onClick={() => handleMobileAction(onTogglePinned)}
                    >
                      {currentSessionPinned ? <PinOff className="size-[18px] text-muted-foreground" /> : <Pin className="size-[18px] text-muted-foreground" />}
                      <span>{currentSessionPinned ? t('unpinSession') : t('pinSession')}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-muted"
                    onClick={() => handleMobileAction(onRename)}
                  >
                    <Pencil className="size-[18px] text-muted-foreground" />
                    <span>{t('renameSession')}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-muted"
                    onClick={() => handleMobileAction(onShare)}
                  >
                    <Share2 className="size-[18px] text-muted-foreground" />
                    <span>{t('shareSession')}</span>
                  </button>
                  {!isBotSession ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-muted"
                      onClick={() => handleMobileAction(onArchive)}
                    >
                      <Archive className="size-[18px] text-muted-foreground" />
                      <span>{t('archiveSession')}</span>
                    </button>
                  ) : null}
                </div>
              </MobileBottomSheet>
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
    </header>
  )
}
