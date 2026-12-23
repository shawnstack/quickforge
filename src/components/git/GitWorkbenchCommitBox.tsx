import { Loader2, Sparkles, UploadCloud } from 'lucide-react'
import { t } from '@/lib/i18n'

type GitWorkbenchCommitBoxProps = {
  message: string
  onMessageChange: (value: string) => void
  amend: boolean
  onAmendChange: (value: boolean) => void
  checkedCount: number
  canCommit: boolean
  busyAction?: 'commit' | 'commit-push' | 'push' | 'generate' | 'rollback'
  detached: boolean
  hasConflicts: boolean
  error: string
  pushError: string
  onGenerateMessage: () => void
  onCommit: (andPush: boolean) => void
  onRetryPush: () => void
}

/** IDEA 风格底部一体化 Commit 区域（Amend、AI 生成、快捷键提交、推送失败重试）。 */
export function GitWorkbenchCommitBox({
  message,
  onMessageChange,
  amend,
  onAmendChange,
  checkedCount,
  canCommit,
  busyAction,
  detached,
  hasConflicts,
  error,
  pushError,
  onGenerateMessage,
  onCommit,
  onRetryPush,
}: GitWorkbenchCommitBoxProps) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--muted)_20%,transparent)] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer select-none items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <input
            type="checkbox"
            checked={amend}
            onChange={(event) => onAmendChange(event.target.checked)}
            className="size-3.5 accent-primary"
            disabled={Boolean(busyAction)}
          />
          <span>{t('gitWorkbenchAmend')}</span>
        </label>
        <button
          type="button"
          className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          onClick={onGenerateMessage}
          disabled={Boolean(busyAction) || checkedCount === 0}
        >
          {busyAction === 'generate' ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
          <span>{t('gitWorkbenchAiGenerate')}</span>
        </button>
      </div>

      <textarea
        value={message}
        onChange={(event) => onMessageChange(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canCommit) {
            event.preventDefault()
            onCommit(false)
          }
        }}
        rows={3}
        placeholder={t('gitCommitMessagePlaceholder')}
        aria-label={t('gitCommitMessagePlaceholder')}
        disabled={Boolean(busyAction)}
        className="min-h-[70px] w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />

      {detached ? (
        <div className="text-[11.5px] text-amber-600 dark:text-amber-400">{t('gitDetachedHeadBlocked')}</div>
      ) : hasConflicts ? (
        <div className="text-[11.5px] text-destructive">{t('gitCommitConflictsBlocked')}</div>
      ) : null}
      {error ? <div className="text-[11.5px] text-destructive">{error}</div> : null}
      {pushError ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[color-mix(in_oklab,var(--destructive)_30%,transparent)] bg-[color-mix(in_oklab,var(--destructive)_5%,transparent)] px-2.5 py-1.5 text-[11.5px] text-destructive">
          <span className="min-w-0 truncate">{pushError}</span>
          <button
            type="button"
            className="shrink-0 rounded-md border border-[color-mix(in_oklab,var(--destructive)_30%,transparent)] px-2 py-0.5 text-[11px] font-medium hover:bg-destructive/10"
            onClick={onRetryPush}
            disabled={Boolean(busyAction)}
          >
            {t('gitRetryPush')}
          </button>
        </div>
      ) : null}

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          onClick={() => onCommit(false)}
          disabled={!canCommit}
        >
          {busyAction === 'commit' ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{t('gitWorkbenchCommitCount', { count: checkedCount })}</span>
        </button>
        <button
          type="button"
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] disabled:cursor-not-allowed disabled:opacity-45"
          onClick={() => onCommit(true)}
          disabled={!canCommit}
        >
          {busyAction === 'commit-push' ? <Loader2 className="size-3.5 animate-spin" /> : <UploadCloud className="size-3.5 text-muted-foreground" />}
          <span>{t('gitCommitAndPush')}</span>
        </button>
      </div>
    </div>
  )
}
