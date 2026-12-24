import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Archive, ChevronDown, ChevronRight, Download, FileDiff, Loader2, Pencil, Pin, PinOff, Share2, ShieldAlert, SquarePen } from 'lucide-react'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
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
  activity, title, projectName, gitDirtyCount, canOpenWorkspace, onOpenChanges,
}: {
  activity?: MobileActivity
  title: string
  projectName?: string
  gitDirtyCount: number
  canOpenWorkspace: boolean
  onOpenChanges: (path?: string) => void
}) {
  const agent = activity?.agent ?? null
  const subscribe = useCallback((notify: () => void) => agent?.subscribe(notify) ?? (() => {}), [agent])
  const status = useSyncExternalStore(subscribe, () => readStatus(agent), () => readStatus(agent))
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDialogFocusTrap(dialog, { enabled: open })
  useEffect(() => {
    if (!open) return
    const anchor = trigger.current
    dialog.current?.querySelector('button')?.focus({ preventScroll: true })
    return () => { anchor?.focus({ preventScroll: true }) }
  }, [open])
  useEffect(() => {
    const header = trigger.current?.closest('header')
    const shell = header?.closest('main')
    if (!shell || !header) return
    const selector = activePanel + ' > .qf-scroll-container'
    const sync = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement) || !target.matches(selector)) return
      if (target.scrollTop > 34) header.dataset.compact = 'true'
      else if (target.scrollTop < 10) delete header.dataset.compact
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
  const completed = todos.filter(todo => todo.status === 'completed').length
  const label = waiting ? t(status === 'ask' ? 'askUserTitle' : 'botMascotStateWaiting') : running ? t('taskRunning') : title
  const subtitle = waiting || running ? title : projectName
  const locate = () => {
    close()
    const selector = status === 'ask' ? '.quickforge-ask-card' : '.quickforge-approval-card'
    const panel = trigger.current?.closest('main')?.querySelector(activePanel)
    const target = panel?.querySelector(selector)
    if (!target) return
    emitReadingIntent(target)
    target.scrollIntoView({ block: 'center' })
  }
  return (
    <>
      <button ref={trigger} type="button" className="quickforge-mobile-title-pill" data-status={status}
        aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="flex max-w-full items-center gap-1 text-sm font-semibold">
          {running ? <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" /> : null}
          {waiting ? <ShieldAlert className="size-4 shrink-0" /> : null}
          <span className="truncate">{label}</span>
          {running && todos.length > completed ? <span className="shrink-0 tabular-nums">{completed}/{todos.length}</span> : null}
        </span>
        {subtitle ? <span className="quickforge-island-subtitle">
          <span className="truncate">{subtitle}</span>
          {status === 'idle' && canOpenWorkspace && gitDirtyCount > 0 ? <span className="shrink-0">· {t('mobileChangesCount', { count: gitDirtyCount })}</span> : null}
          <ChevronDown className="size-3 shrink-0" />
        </span> : null}
      </button>
      {open ? (
        <MobileBottomSheet open title={title} ariaLabel={title} contentRef={dialog} onClose={close}>
          <div className="quickforge-task-island">
            {projectName ? <div className="break-all px-2 text-xs text-muted-foreground">{projectName}</div> : null}
            {waiting ? <button type="button" className="quickforge-island-row text-amber-700 dark:text-amber-300" onClick={locate}>
              <ShieldAlert />{label}<ChevronRight className="ml-auto" />
            </button> : null}
            {running ? <div className="quickforge-island-row"><Loader2 className="motion-safe:animate-spin" />{label}</div> : null}
            {!running && !waiting && !todos.length && !canOpenWorkspace ? <div className="break-words px-2 py-3">{title}</div> : null}
            {todos.length ? <ol aria-label={t('todoWriteTitle')}>
              {todos.map(({ content, status }, index) => (
                <li key={index} className="quickforge-island-row" data-status={status}>
                  <TodoStatusIcon status={status} /><span className="sr-only">{t(TODO_STATUS_LABEL_KEY[status])}</span>{content}
                </li>
              ))}
            </ol> : null}
            {canOpenWorkspace ? <>
              <button type="button" className="quickforge-island-row border-t border-border font-medium" onClick={() => { close(); onOpenChanges() }}>
                <FileDiff />{t('gitWorkbenchTabLocal')} · {gitDirtyCount}<ChevronRight className="ml-auto" />
              </button>
              {activity?.files?.map(file => (
                <button key={file.path} type="button" className="quickforge-island-row" onClick={() => { close(); onOpenChanges(file.path) }}>
                  <span className="min-w-0 flex-1 break-all">{file.path}</span>
                  {file.additions != null ? <span className="text-xs text-emerald-700 dark:text-emerald-300">+{file.additions}</span> : null}
                  {file.deletions != null ? <span className="text-xs text-muted-foreground">−{file.deletions}</span> : null}
                  <ChevronRight />
                </button>
              ))}
            </> : null}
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
  exporting: boolean
  onExport: () => void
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
        <button
          type="button"
          role="menuitem"
          className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
          onClick={onExport}
          disabled={exporting}
        >
          <Download className="size-[18px] text-muted-foreground" />
          <span>{exporting ? t('exportBusy') : t('exportHtml')}</span>
        </button>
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
