import { useState } from 'react'
import { ChevronDown, ChevronUp, Loader2, X } from 'lucide-react'
import { MonacoDiffViewer } from '@/components/workspace/MonacoDiffViewer'
import type { GitFileStatus } from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { gitStatusTextClass } from './git-workbench-tree'

export type WorkbenchDiffPayload = {
  path: string
  oldPath?: string
  status: GitFileStatus
  oldContent: string
  newContent: string
  language: string
  additions?: number
  deletions?: number
  leftLabel?: string
  rightLabel?: string
}

type GitWorkbenchDiffPaneProps = {
  projectId: string
  diff?: WorkbenchDiffPayload
  loading?: boolean
  error?: string
  emptyHint?: string
  readonlyBadge?: string
  onClose?: () => void
  className?: string
}

function statusLabel(status: GitFileStatus): string {
  if (status === 'added') return t('workspaceStatusAdded')
  if (status === 'deleted') return t('workspaceStatusDeleted')
  if (status === 'renamed') return t('workspaceStatusRenamed')
  if (status === 'untracked') return t('workspaceStatusUntracked')
  if (status === 'conflicted') return t('workspaceStatusConflict')
  return t('workspaceStatusModified')
}

/** IDEA 风格常驻联动 Diff 窗格（默认左右并排、支持切换行内与变更块上下跳转）。 */
export function GitWorkbenchDiffPane({
  projectId,
  diff,
  loading = false,
  error,
  emptyHint,
  readonlyBadge,
  onClose,
  className,
}: GitWorkbenchDiffPaneProps) {
  const [sideBySide, setSideBySide] = useState(true)
  const [navigateDiffRequest, setNavigateDiffRequest] = useState<{ direction: 'next' | 'previous'; nonce: number }>()

  const triggerNavigate = (direction: 'next' | 'previous') => {
    setNavigateDiffRequest((current) => ({ direction, nonce: (current?.nonce ?? 0) + 1 }))
  }

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col bg-background', className)}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3">
        {diff ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            <span className={cn('shrink-0 rounded border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-none', gitStatusTextClass(diff.status))}>
              {statusLabel(diff.status)}
            </span>
            <span className="min-w-0 truncate font-mono text-xs text-foreground" title={diff.path}>
              {diff.path}
            </span>
            {diff.oldPath ? (
              <span className="hidden shrink-0 truncate font-mono text-[11px] text-muted-foreground xl:inline" title={diff.oldPath}>
                ← {diff.oldPath}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="min-w-0 flex-1 text-xs text-muted-foreground">{emptyHint || t('gitWorkbenchSelectFileHint')}</div>
        )}

        {readonlyBadge ? (
          <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{readonlyBadge}</span>
        ) : null}

        {diff ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
              onClick={() => triggerNavigate('previous')}
              aria-label={t('gitWorkbenchPrevChange')}
              title={t('gitWorkbenchPrevChange')}
            >
              <ChevronUp className="size-3.5" />
            </button>
            <button
              type="button"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
              onClick={() => triggerNavigate('next')}
              aria-label={t('gitWorkbenchNextChange')}
              title={t('gitWorkbenchNextChange')}
            >
              <ChevronDown className="size-3.5" />
            </button>
            <div className="ml-1 inline-flex items-center rounded-lg bg-muted p-0.5" role="group">
              <button
                type="button"
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors',
                  sideBySide ? 'border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
                aria-pressed={sideBySide}
                onClick={() => setSideBySide(true)}
              >
                {t('gitWorkbenchDiffSideBySide')}
              </button>
              <button
                type="button"
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors',
                  !sideBySide ? 'border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
                aria-pressed={!sideBySide}
                onClick={() => setSideBySide(false)}
              >
                {t('gitWorkbenchDiffInline')}
              </button>
            </div>
          </div>
        ) : null}

        {onClose ? (
          <button
            type="button"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
            onClick={onClose}
            aria-label={t('close')}
            title={t('close')}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      {diff ? (
        <div className="flex h-7 shrink-0 items-center border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 text-[11px] text-muted-foreground">
          {sideBySide ? (
            <div className="grid w-full grid-cols-2 font-mono">
              <div className="flex items-center justify-between border-r border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3">
                <span className="truncate">{diff.leftLabel || t('gitWorkbenchHeadLabel')}</span>
                {typeof diff.deletions === 'number' && diff.deletions > 0 ? (
                  <span className="text-red-600 dark:text-red-400">-{diff.deletions}</span>
                ) : null}
              </div>
              <div className="flex items-center justify-between px-3">
                <span className="truncate">{diff.rightLabel || t('gitWorkbenchWorkingTreeLabel')}</span>
                {typeof diff.additions === 'number' && diff.additions > 0 ? (
                  <span className="text-emerald-600 dark:text-emerald-400">+{diff.additions}</span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex w-full items-center justify-between px-3 font-mono">
              <span className="truncate">
                {diff.leftLabel || t('gitWorkbenchHeadLabel')} → {diff.rightLabel || t('gitWorkbenchWorkingTreeLabel')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                {typeof diff.additions === 'number' && diff.additions > 0 ? (
                  <span className="text-emerald-600 dark:text-emerald-400">+{diff.additions}</span>
                ) : null}
                {typeof diff.deletions === 'number' && diff.deletions > 0 ? (
                  <span className="text-red-600 dark:text-red-400">-{diff.deletions}</span>
                ) : null}
              </span>
            </div>
          )}
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>{t('workspaceLoadingDiff')}</span>
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-destructive">{error}</div>
        ) : diff ? (
          <MonacoDiffViewer
            projectId={projectId}
            path={diff.path}
            oldContent={diff.oldContent}
            newContent={diff.newContent}
            language={diff.language}
            status={diff.status}
            sideBySide={sideBySide}
            showOriginalLineNumbers
            navigateDiffRequest={navigateDiffRequest}
          />
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-muted-foreground">
            {emptyHint || t('gitWorkbenchSelectFileHint')}
          </div>
        )}
      </div>
    </div>
  )
}
