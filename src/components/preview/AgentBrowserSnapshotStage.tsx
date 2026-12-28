import { ArrowLeft, ExternalLink, Globe, ImageOff, Play } from 'lucide-react'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { formatBrowserStepLabel } from '@/components/preview/browser-history-utils'
import {
  resolveBrowserAssetUrl,
  type PersistedBrowserAction,
  type PersistedBrowserHighlight,
  type PersistedBrowserState,
} from '@/lib/browser-history-client'

function formatSnapshotTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  try {
    return new Date(timestamp).toLocaleString([], {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

function SnapshotImageFrame({
  src,
  alt,
  highlight,
}: {
  src: string | null
  alt: string
  highlight?: PersistedBrowserHighlight | null
}) {
  if (!src) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
        <ImageOff className="size-8 stroke-[1.5] opacity-60" />
        <div className="text-xs">{t('liveBrowserHistoryNoStepScreenshot')}</div>
      </div>
    )
  }

  const highlightLeft = highlight && highlight.viewportWidth > 0
    ? `${Math.max(0, Math.min(100, (highlight.x / highlight.viewportWidth) * 100))}%`
    : null
  const highlightTop = highlight && highlight.viewportHeight > 0
    ? `${Math.max(0, Math.min(100, (highlight.y / highlight.viewportHeight) * 100))}%`
    : null

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background p-4">
      <div className="relative inline-flex max-h-full max-w-full items-center justify-center">
        <img
          src={src}
          alt={alt}
          className="max-h-full max-w-full rounded-md border border-[color-mix(in_oklab,var(--border)_60%,transparent)] object-contain select-none"
        />
        {highlightLeft && highlightTop ? (
          <div
            data-snapshot-highlight="true"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: highlightLeft, top: highlightTop }}
          >
            <div className="size-7 rounded-full border-2 border-primary bg-primary/10" />
          </div>
        ) : null}
      </div>
    </div>
  )
}

type AgentBrowserSnapshotStageProps = {
  selectedAction: PersistedBrowserAction | null
  persistedState: PersistedBrowserState | null
  fallbackUrl?: string
  isLiveRunning: boolean
  onReturnToLive: () => void
  onResumeUrl: (url: string) => void
}

/** 展示会话浏览器的历史步骤快照或休眠后的最后保存状态，并支持一键恢复实时页面。 */
export function AgentBrowserSnapshotStage({
  selectedAction,
  persistedState,
  fallbackUrl = '',
  isLiveRunning,
  onReturnToLive,
  onResumeUrl,
}: AgentBrowserSnapshotStageProps) {
  if (selectedAction) {
    const imageSrc = resolveBrowserAssetUrl(selectedAction.screenshotUrl)
    const stepLabel = formatBrowserStepLabel(selectedAction.toolName)
    return (
      <div data-browser-step-preview="true" className="flex h-full w-full flex-col bg-background">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 font-medium text-foreground">
              {t('liveBrowserHistoryViewingStep', { seq: selectedAction.seq })}
            </span>
            <span className="shrink-0 text-muted-foreground">· {stepLabel}</span>
            {selectedAction.url ? (
              <span className="min-w-0 truncate text-muted-foreground" title={selectedAction.url}>
                · {selectedAction.url}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {selectedAction.url ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-browser-step-open-url="true"
                onClick={() => onResumeUrl(selectedAction.url)}
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <ExternalLink className="size-3.5" />
                <span>{t('liveBrowserHistoryReopenUrl')}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-browser-step-return="true"
              onClick={onReturnToLive}
              className="h-7 gap-1 px-2 text-xs font-medium text-foreground hover:bg-muted"
            >
              <ArrowLeft className="size-3.5" />
              <span>{isLiveRunning ? t('liveBrowserHistoryReturnLive') : t('liveBrowserHistoryReturnLatest')}</span>
            </Button>
          </div>
        </div>
        <SnapshotImageFrame
          src={imageSrc}
          alt={selectedAction.title || stepLabel}
          highlight={selectedAction.highlight}
        />
      </div>
    )
  }

  const imageSrc = resolveBrowserAssetUrl(persistedState?.lastScreenshotUrl)
  const timestamp = formatSnapshotTimestamp(persistedState?.updatedAt ?? 0)
  const resumeUrl = persistedState?.lastUrl || fallbackUrl

  return (
    <div data-browser-dormant-snapshot="true" className="flex h-full w-full flex-col bg-background">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium text-foreground">{t('liveBrowserDormantTitle')}</span>
          {timestamp ? (
            <span className="min-w-0 truncate text-muted-foreground">
              · {t('liveBrowserDormantSubtitle', { time: timestamp })}
            </span>
          ) : null}
        </div>
        {resumeUrl ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-browser-dormant-resume="true"
            onClick={() => onResumeUrl(resumeUrl)}
            className="h-7 gap-1 px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Play className="size-3" />
            <span>{t('liveBrowserDormantResume')}</span>
          </Button>
        ) : null}
      </div>
      {imageSrc || persistedState ? (
        <SnapshotImageFrame
          src={imageSrc}
          alt={persistedState?.lastTitle || resumeUrl || t('rightPanelBrowser')}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Globe className="size-10 stroke-[1.5] text-muted-foreground/60" />
          {resumeUrl ? (
            <div className="max-w-md truncate text-xs text-muted-foreground" title={resumeUrl}>
              {resumeUrl}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
