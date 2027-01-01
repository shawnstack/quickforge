import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Archive, ChevronRight, FileDiff, Loader2, Pencil, Pin, PinOff, Share2, ShieldAlert, SquarePen } from 'lucide-react'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { ExportMenuAccordionItem } from '@/components/chat/export/ExportMenuPopover'
import type { TodoWriteItem } from '@/components/chat/panel-decoration/todo-write-summary'
import type { GitChangedFile } from '@/components/workspace/workspace-types'
import { TodoStatusIcon } from '@/lib/todo-status-icon'
import { emitReadingIntent } from '@/components/chat/scroll-sync'
import { TODO_STATUS_LABEL_KEY } from '@/lib/todo-status'
import { t } from '@/lib/i18n'

type MobileActivity = {
  agent: {
    sessionId: string
    state: {
      isStreaming: boolean
      pendingToolApproval?: { sessionId?: string } | null
      pendingAsk?: { sessionId?: string } | null
    }
    subscribe: (listener: () => void) => () => void
  } | null
  todos: readonly TodoWriteItem[]
  files?: readonly GitChangedFile[]
  openChanges?: (path?: string) => void
}

const activePanel = '[data-quickforge-view-active="true"] .qf-chat-panel'

function readStatus(agent: MobileActivity['agent']) {
  if (!agent) return 'idle'
  const { pendingToolApproval, pendingAsk, isStreaming } = agent.state
  if (pendingToolApproval && (pendingToolApproval.sessionId ?? agent.sessionId) === agent.sessionId) return 'approval'
  if (pendingAsk && (pendingAsk.sessionId ?? agent.sessionId) === agent.sessionId) return 'ask'
  return isStreaming ? 'running' : 'idle'
}

export function MobileConversationTitlePill({
  activity,
  title,
  projectName,
  gitDirtyCount,
  canOpenWorkspace,
  onOpenChanges,
  isBotSession,
  currentSessionPinned = false,
  onTogglePinned,
  onRename,
  onShare,
  exporting,
  onExport,
  onArchive,
}: {
  activity?: MobileActivity
  title: string
  projectName?: string
  gitDirtyCount: number
  canOpenWorkspace: boolean
  onOpenChanges: (path?: string) => void
  isBotSession?: boolean
  currentSessionPinned?: boolean
  onTogglePinned?: () => void
  onRename?: () => void
  onShare?: () => void
  exporting?: boolean
  onExport?: (options?: { includeQuestions?: boolean }) => void
  onArchive?: () => void
}) {
  const agent = activity?.agent ?? null
  const subscribe = useCallback((notify: () => void) => agent?.subscribe(notify) ?? (() => {}), [agent])
  const status = useSyncExternalStore(subscribe, () => readStatus(agent), () => readStatus(agent))
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    const header = trigger.current?.closest('header')
    const shell = header?.closest('main')
    if (!shell || !header) return
    const selector = activePanel + ' > .qf-scroll-container'
    const sync = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement) || !target.matches(selector)) return
      if (target.scrollTop > 12) header.dataset.compact = 'true'
      else if (target.scrollTop < 6) delete header.dataset.compact
    }
    const scroll = (event: Event) => sync(event.target)
    sync(shell.querySelector(selector))
    shell.addEventListener('scroll', scroll, true)
    return () => {
      shell.removeEventListener('scroll', scroll, true)
      delete header.dataset.compact
    }
  }, [agent])
  const todos = activity?.todos ?? []
  const running = status === 'running'
  const waiting = status === 'ask' || status === 'approval'
  const label = waiting ? t(status === 'ask' ? 'askUserTitle' : 'botMascotStateWaiting') : running ? t('taskRunning') : title
  const locate = () => {
    close()
    const selector = status === 'ask' ? '.quickforge-ask-card' : '.quickforge-approval-card'
    const panel = trigger.current?.closest('main')?.querySelector(activePanel)
    const target = panel?.querySelector(selector)
    if (!target) return
    emitReadingIntent(target)
    target.scrollIntoView({ block: 'center' })
  }
  const runAction = (action: () => void) => {
    close()
    action()
  }
  const hasQuickActions = Boolean((!isBotSession && onTogglePinned) || onRename || onShare || (!isBotSession && onArchive))
  return (
    <>
      <button ref={trigger} type="button" className="quickforge-mobile-title-pill" data-status={status}
        aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="flex max-w-full items-center gap-1.5 text-sm font-semibold">
          {running || waiting ? (
            <span
              className={`quickforge-mobile-pulse-dot${waiting ? ' quickforge-mobile-pulse-dot--warn' : ''}`}
              aria-hidden="true"
            />
          ) : null}
          <span className="truncate">{label}</span>
        </span>
      </button>
      {open ? (
        <MobileBottomSheet open ariaLabel={title} onClose={close}>
          <div className="quickforge-task-island">
            <div className="px-1.5 pt-0.5 pb-2">
              <div className="truncate text-[16px] font-semibold leading-snug text-foreground">{title}</div>
              {projectName ? <div className="mt-0.5 truncate text-xs text-muted-foreground">{projectName}</div> : null}
            </div>
            {waiting ? (
              <button type="button" className="quickforge-island-row text-amber-700 dark:text-amber-300" onClick={locate}>
                <ShieldAlert /><span className="min-w-0 flex-1 truncate">{label}</span><ChevronRight className="ml-auto opacity-60" />
              </button>
            ) : null}
            {running && !todos.length ? (
              <div className="quickforge-island-row"><Loader2 className="motion-safe:animate-spin" />{label}</div>
            ) : null}
            {todos.length ? (
              <ol aria-label={t('todoWriteTitle')} className="mb-1">
                {todos.map(({ content, status: todoStatus }, index) => (
                  <li key={index} className="quickforge-island-row" data-status={todoStatus}>
                    <TodoStatusIcon status={todoStatus} /><span className="sr-only">{t(TODO_STATUS_LABEL_KEY[todoStatus])}</span><span className="min-w-0 flex-1">{content}</span>
                  </li>
                ))}
              </ol>
            ) : null}
            {canOpenWorkspace ? (
              <button type="button" className="quickforge-island-row quickforge-island-row-sep font-medium" onClick={() => { close(); onOpenChanges() }}>
                <FileDiff />
                <span className="min-w-0 flex-1 truncate">{t('gitWorkbenchTabLocal')}</span>
                {gitDirtyCount > 0 ? <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{t('mobileChangesCount', { count: gitDirtyCount })}</span> : null}
                <ChevronRight className="opacity-60" />
              </button>
            ) : null}
            {hasQuickActions ? (
              <div className="quickforge-mobile-icon-strip" role="menu" aria-label={t('moreOptions')}>
                {!isBotSession && onTogglePinned ? (
                  <button type="button" role="menuitem" className="quickforge-mobile-strip-btn" onClick={() => runAction(onTogglePinned)}>
                    {currentSessionPinned ? <PinOff className="size-[18px]" /> : <Pin className="size-[18px]" />}
                    <span>{currentSessionPinned ? t('mobileActionUnpin') : t('mobileActionPin')}</span>
                  </button>
                ) : null}
                {onRename ? (
                  <button type="button" role="menuitem" className="quickforge-mobile-strip-btn" onClick={() => runAction(onRename)}>
                    <Pencil className="size-[18px]" />
                    <span>{t('mobileActionRename')}</span>
                  </button>
                ) : null}
                {onShare ? (
                  <button type="button" role="menuitem" className="quickforge-mobile-strip-btn" onClick={() => runAction(onShare)}>
                    <Share2 className="size-[18px]" />
                    <span>{t('mobileActionShare')}</span>
                  </button>
                ) : null}
                {!isBotSession && onArchive ? (
                  <button type="button" role="menuitem" className="quickforge-mobile-strip-btn" onClick={() => runAction(onArchive)}>
                    <Archive className="size-[18px]" />
                    <span>{t('mobileActionArchive')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {onExport ? (
              <div className="mt-2">
                <ExportMenuAccordionItem
                  mobile
                  exporting={exporting}
                  onSelect={(includeQuestions) => {
                    close()
                    onExport({ includeQuestions })
                  }}
                />
              </div>
            ) : null}
          </div>
        </MobileBottomSheet>
      ) : null}
    </>
  )
}

/** 移动端会话「⋯」磨玻璃底部操作抽屉。 */
export function MobileConversationActionSheet({
  title,
  canOpenWorkspace,
  gitDirtyCount,
  isBotSession,
  currentSessionPinned,
  onClose,
  onNewChat,
  onOpenChanges,
  onTogglePinned,
  onRename,
  onShare,
  exporting,
  onExport,
  onArchive,
}: {
  title: string
  canOpenWorkspace: boolean
  gitDirtyCount: number
  isBotSession?: boolean
  currentSessionPinned: boolean
  onClose: () => void
  onNewChat?: () => void
  onOpenChanges: () => void
  onTogglePinned: () => void
  onRename: () => void
  onShare: () => void
  exporting?: boolean
  onExport?: (options?: { includeQuestions?: boolean }) => void
  onArchive: () => void
}) {
  const runAction = (action: () => void) => {
    onClose()
    action()
  }

  return (
    <MobileBottomSheet open title={title} ariaLabel={t('moreOptions')} onClose={onClose}>
      <div className="flex flex-col gap-1.5 py-1" role="menu" aria-label={t('moreOptions')}>
        {onNewChat ? (
          <button type="button" role="menuitem" className="quickforge-mobile-sheet-action flex min-h-12 items-center gap-3 px-3.5 text-sm" onClick={() => runAction(onNewChat)}>
            <SquarePen className="size-[18px] text-muted-foreground" />{t('mobileNewChat')}
          </button>
        ) : null}
        {canOpenWorkspace ? (
          <button
            type="button"
            role="menuitem"
            className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
            onClick={() => runAction(onOpenChanges)}
          >
            <FileDiff className="size-[18px] text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t('gitWorkbenchTabLocal')}</span>
            {gitDirtyCount > 0 ? (
              <span className="quickforge-mobile-title-dirty-badge">{gitDirtyCount}</span>
            ) : null}
          </button>
        ) : null}
        {!isBotSession ? (
          <button
            type="button"
            role="menuitem"
            className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
            onClick={() => runAction(onTogglePinned)}
          >
            {currentSessionPinned ? <PinOff className="size-[18px] text-muted-foreground" /> : <Pin className="size-[18px] text-muted-foreground" />}
            <span>{currentSessionPinned ? t('unpinSession') : t('pinSession')}</span>
          </button>
        ) : null}
        <button
          type="button"
          role="menuitem"
          className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
          onClick={() => runAction(onRename)}
        >
          <Pencil className="size-[18px] text-muted-foreground" />
          <span>{t('renameSession')}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
          onClick={() => runAction(onShare)}
        >
          <Share2 className="size-[18px] text-muted-foreground" />
          <span>{t('shareSession')}</span>
        </button>
        {onExport ? (
          <ExportMenuAccordionItem
            mobile
            exporting={exporting}
            onSelect={(includeQuestions) => onExport({ includeQuestions })}
          />
        ) : null}
        {!isBotSession ? (
          <button
            type="button"
            role="menuitem"
            className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
            onClick={() => runAction(onArchive)}
          >
            <Archive className="size-[18px] text-muted-foreground" />
            <span>{t('archiveSession')}</span>
          </button>
        ) : null}
      </div>
    </MobileBottomSheet>
  )
}
