import { Archive, Download, Folder, Pencil, Pin, PinOff, Share2 } from 'lucide-react'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { t } from '@/lib/i18n'

/** 移动端顶栏居中磨玻璃标题胶囊，存在关联项目时点击直达工作区文件与变更视图。 */
export function MobileConversationTitlePill({
  title,
  projectName,
  gitDirtyCount,
  canOpenWorkspace,
  onOpenChanges,
}: {
  title: string
  projectName?: string
  gitDirtyCount: number
  canOpenWorkspace: boolean
  onOpenChanges: () => void
}) {
  const subtitle = projectName ? (
    <span className="mt-0.5 flex max-w-full items-center justify-center gap-1.5 text-[11px] leading-tight text-muted-foreground" title={projectName}>
      <span className="quickforge-mobile-title-status-dot" aria-hidden="true" />
      <span className="min-w-0 truncate">{projectName}</span>
      {canOpenWorkspace && gitDirtyCount > 0 ? (
        <span className="quickforge-mobile-title-dirty-badge">{gitDirtyCount}</span>
      ) : null}
    </span>
  ) : null

  if (canOpenWorkspace) {
    return (
      <button
        type="button"
        className="quickforge-mobile-title-pill"
        onClick={onOpenChanges}
        aria-label={t('workspaceFiles')}
      >
        <span className="max-w-full truncate text-[13.5px] font-semibold leading-tight text-foreground">
          {title}
        </span>
        {subtitle}
      </button>
    )
  }

  return (
    <div className="quickforge-mobile-title-pill">
      <div className="max-w-full truncate text-[13.5px] font-semibold leading-tight text-foreground">
        {title}
      </div>
      {subtitle}
    </div>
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
        {canOpenWorkspace ? (
          <button
            type="button"
            role="menuitem"
            className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground"
            onClick={() => runAction(onOpenChanges)}
          >
            <Folder className="size-[18px] text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t('workspaceFiles')}</span>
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
