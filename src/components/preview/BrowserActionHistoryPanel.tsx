import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Code2,
  ExternalLink,
  Eye,
  Globe,
  History,
  Image as ImageIcon,
  Keyboard,
  MousePointerClick,
  ScrollText,
  Trash2,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  formatBrowserStepArgSummary,
  formatBrowserStepLabel,
  matchesBrowserHistoryFilter,
  type BrowserHistoryFilter,
} from '@/components/preview/browser-history-utils'
import type { PersistedBrowserAction } from '@/lib/browser-history-client'

function formatStepClock(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  try {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  } catch {
    return ''
  }
}

function formatDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return ''
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`
  return `${(durationMs / 1000).toFixed(1)}s`
}

function StepToolIcon({ toolName }: { toolName: string }) {
  const className = 'size-3.5 shrink-0 text-muted-foreground'
  switch (toolName) {
    case 'navigate': return <Globe className={className} />
    case 'snapshot': return <Eye className={className} />
    case 'click': return <MousePointerClick className={className} />
    case 'type':
    case 'press_key': return <Keyboard className={className} />
    case 'scroll': return <ScrollText className={className} />
    case 'wait_for': return <Clock className={className} />
    case 'screenshot': return <Camera className={className} />
    case 'evaluate': return <Code2 className={className} />
    default: return <History className={className} />
  }
}

type BrowserActionHistoryPanelProps = {
  actions: PersistedBrowserAction[]
  totalActions: number
  hasMore: boolean
  loading: boolean
  loadingMore: boolean
  clearing: boolean
  selectedActionId: string | null
  onSelectAction: (action: PersistedBrowserAction | null) => void
  onOpenUrl: (url: string) => void
  onLoadMore: () => void
  onClear: () => void
  onClose: () => void
}

/** AI 浏览器独立操作轨迹抽屉：展示按会话持久化的步骤时间线、筛选与截图回看切换。 */
export function BrowserActionHistoryPanel({
  actions,
  totalActions,
  hasMore,
  loading,
  loadingMore,
  clearing,
  selectedActionId,
  onSelectAction,
  onOpenUrl,
  onLoadMore,
  onClear,
  onClose,
}: BrowserActionHistoryPanelProps) {
  const [filter, setFilter] = useState<BrowserHistoryFilter>('all')
  const [confirmClear, setConfirmClear] = useState(false)

  const filteredActions = useMemo(
    () => actions.filter((action) => matchesBrowserHistoryFilter(action, filter)),
    [actions, filter],
  )

  const filterItems: Array<{ id: BrowserHistoryFilter; label: string }> = [
    { id: 'all', label: t('liveBrowserHistoryFilterAll') },
    { id: 'nav', label: t('liveBrowserHistoryFilterNav') },
    { id: 'interact', label: t('liveBrowserHistoryFilterInteract') },
    { id: 'capture', label: t('liveBrowserHistoryFilterCapture') },
    { id: 'error', label: t('liveBrowserHistoryFilterError') },
  ]

  return (
    <section
      data-browser-history-panel="true"
      aria-label={t('liveBrowserHistoryTitle')}
      className="flex h-[260px] shrink-0 flex-col border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <History className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium text-foreground">{t('liveBrowserHistoryTitle')}</span>
          {totalActions > 0 ? (
            <span className="text-[11px] text-muted-foreground">
              {t('liveBrowserHistoryStepCount', { count: totalActions })}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {totalActions > 0 ? (
            confirmClear ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-browser-history-clear-confirm="true"
                  disabled={clearing}
                  onClick={() => {
                    setConfirmClear(false)
                    onClear()
                  }}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-destructive transition-colors duration-(--quickforge-dur-fast) hover:bg-destructive/10 disabled:opacity-50"
                >
                  {t('liveBrowserHistoryClearConfirm')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground"
                >
                  {t('cancel')}
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-browser-history-clear="true"
                disabled={clearing}
                onClick={() => setConfirmClear(true)}
                aria-label={t('liveBrowserHistoryClear')}
                title={t('liveBrowserHistoryClear')}
                className="size-7 rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </Button>
            )
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t('close')}
            title={t('close')}
            className="size-7 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {actions.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-1.5">
          {filterItems.map((item) => {
            const active = filter === item.id
            return (
              <button
                key={item.id}
                type="button"
                data-browser-history-filter={item.id}
                onClick={() => setFilter(item.id)}
                className={cn(
                  'shrink-0 rounded-md px-2 py-0.5 text-[11px] transition-colors duration-(--quickforge-dur-fast)',
                  active
                    ? 'bg-muted font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
        {loading && actions.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            {t('liveBrowserHistoryLoading')}
          </div>
        ) : filteredActions.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="text-xs font-medium text-muted-foreground">{t('liveBrowserHistoryEmpty')}</div>
            {actions.length === 0 ? (
              <div className="mt-1 max-w-xs text-[11px] leading-4 text-muted-foreground">
                {t('liveBrowserHistoryEmptyHint')}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filteredActions.map((action) => {
              const selected = selectedActionId === action.id
              const argSummary = formatBrowserStepArgSummary(action)
              const duration = formatDuration(action.durationMs)
              const clock = formatStepClock(action.createdAt)
              return (
                <div
                  key={action.id}
                  data-browser-history-item={action.id}
                  data-selected={selected ? 'true' : undefined}
                  className={cn(
                    'rounded-lg transition-colors duration-(--quickforge-dur-fast)',
                    selected ? 'bg-muted' : 'bg-transparent hover:bg-muted/60',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectAction(selected ? null : action)}
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs"
                  >
                    <span className="w-6 shrink-0 font-mono text-[11px] text-muted-foreground/60">#{action.seq}</span>
                    <StepToolIcon toolName={action.toolName} />
                    <span className={cn('shrink-0 text-foreground', selected && 'font-medium')}>
                      {formatBrowserStepLabel(action.toolName)}
                    </span>
                    {argSummary ? (
                      <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                        {argSummary}
                      </span>
                    ) : (
                      <span className="min-w-0 flex-1" />
                    )}
                    {action.screenshotUrl ? (
                      <ImageIcon className="size-3 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                    ) : null}
                    {action.status === 'error' ? (
                      <AlertCircle className="size-3 shrink-0 text-destructive" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="size-3 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                    )}
                    {duration ? (
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground/60">{duration}</span>
                    ) : null}
                    {clock ? (
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground/60">{clock}</span>
                    ) : null}
                  </button>
                  {selected ? (
                    <div className="space-y-1.5 border-t border-[color-mix(in_oklab,var(--border)_50%,transparent)] px-2.5 py-2 text-[11px]">
                      {action.url ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate text-muted-foreground" title={action.url}>
                            {action.title ? `${action.title} · ${action.url}` : action.url}
                          </span>
                          <button
                            type="button"
                            data-browser-history-reopen-url="true"
                            onClick={() => onOpenUrl(action.url)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                          >
                            <ExternalLink className="size-3" />
                            <span>{t('liveBrowserHistoryReopenUrl')}</span>
                          </button>
                        </div>
                      ) : null}
                      {action.resultSummary ? (
                        <div className={cn(
                          'break-words leading-4',
                          action.status === 'error' ? 'text-destructive' : 'text-muted-foreground',
                        )}>
                          {action.resultSummary}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
            {hasMore ? (
              <div className="flex justify-center pt-1.5">
                <button
                  type="button"
                  data-browser-history-load-more="true"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <ChevronDown className="size-3" />
                  <span>{t('liveBrowserHistoryLoadMore')}</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}
