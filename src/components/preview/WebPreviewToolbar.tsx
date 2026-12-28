import { ArrowLeft, ArrowRight, Bot, ExternalLink, History, RefreshCw, Square } from 'lucide-react'
import type { RefObject } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { WebPreviewMoreMenu } from '@/components/preview/WebPreviewMoreMenu'
import type { BrowserRenderMode } from '@/components/preview/useLiveBrowserSession'

type WebPreviewToolbarProps = {
  useLiveBrowser: boolean
  isAgentBrowser: boolean
  isImagePreview: boolean
  canGoBack: boolean
  canGoForward: boolean
  isLoading: boolean
  effectiveActiveUrl: string
  draftUrl: string
  urlInputRef: RefObject<HTMLInputElement | null>
  menuRef: RefObject<HTMLDivElement | null>
  menuOpen: boolean
  imageZoomMode: 'fit' | 'manual'
  zoom: number
  naturalSize: { width: number; height: number } | null
  liveEligible: boolean
  liveAvailable: boolean
  historyActive: boolean
  historyPanelOpen: boolean
  historyTotalActions: number
  visibleError: string
  fallbackNotice: string
  onSubmitUrl: () => void
  onGoBack: () => void
  onGoForward: () => void
  onRefresh: () => void
  onInputFocus: () => void
  onInputBlur: () => void
  onDraftChange: (value: string) => void
  onToggleHistory: () => void
  onOpenInBrowser: () => void
  onToggleMenu: () => void
  onCloseMenu: () => void
  onStepZoom: (direction: -1 | 1) => void
  onResetOrFitZoom: () => void
  onSetImageFitMode: () => void
  onSetImageActualSize: () => void
  onSelectRenderMode: (mode: BrowserRenderMode) => void
}

/** 浏览器面板顶部导航栏：承载前进/后退/刷新、地址栏、AI 会话徽标、操作记录开关与更多菜单。 */
export function WebPreviewToolbar({
  useLiveBrowser,
  isAgentBrowser,
  isImagePreview,
  canGoBack,
  canGoForward,
  isLoading,
  effectiveActiveUrl,
  draftUrl,
  urlInputRef,
  menuRef,
  menuOpen,
  imageZoomMode,
  zoom,
  naturalSize,
  liveEligible,
  liveAvailable,
  historyActive,
  historyPanelOpen,
  historyTotalActions,
  visibleError,
  fallbackNotice,
  onSubmitUrl,
  onGoBack,
  onGoForward,
  onRefresh,
  onInputFocus,
  onInputBlur,
  onDraftChange,
  onToggleHistory,
  onOpenInBrowser,
  onToggleMenu,
  onCloseMenu,
  onStepZoom,
  onResetOrFitZoom,
  onSetImageFitMode,
  onSetImageActualSize,
  onSelectRenderMode,
}: WebPreviewToolbarProps) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] p-3">
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmitUrl()
        }}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onGoBack}
          disabled={!canGoBack}
          aria-label={t('back')}
          title={t('back')}
        >
          <ArrowLeft className="size-4" />
        </Button>
        {useLiveBrowser ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onGoForward}
            disabled={!canGoForward}
            aria-label={t('forward')}
            title={t('forward')}
          >
            <ArrowRight className="size-4" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRefresh}
          disabled={!effectiveActiveUrl && !isLoading}
          aria-label={useLiveBrowser && isLoading ? t('stopLoading') : t('refreshPreview')}
          title={useLiveBrowser && isLoading ? t('stopLoading') : t('refreshPreview')}
        >
          {useLiveBrowser && isLoading ? <Square className="size-3.5" /> : <RefreshCw className="size-4" />}
        </Button>
        <label className="mx-auto flex h-9 min-w-0 max-w-xl flex-1 items-center gap-2 rounded-full border border-[color-mix(in_oklab,var(--border)_65%,transparent)] bg-muted/30 px-3 text-sm transition-colors focus-within:border-ring focus-within:bg-background">
          <span className="sr-only">{t('previewUrl')}</span>
          {isAgentBrowser ? (
            <span
              data-agent-browser-badge="true"
              title={t('liveBrowserAgentSessionTooltip')}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[color-mix(in_oklab,var(--border)_65%,transparent)] bg-background/90 px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
            >
              <Bot className="size-3 shrink-0" />
              <span>{t('liveBrowserAgentBadge')}</span>
            </span>
          ) : null}
          <input
            ref={urlInputRef}
            value={draftUrl}
            onFocus={onInputFocus}
            onBlur={onInputBlur}
            onChange={(event) => onDraftChange(event.target.value)}
            placeholder={t('previewUrlPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-center text-sm outline-none"
          />
        </label>
        {historyActive ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-browser-history-toggle="true"
            aria-pressed={historyPanelOpen}
            onClick={onToggleHistory}
            title={t('liveBrowserHistoryTitle')}
            className={cn(
              'h-8 shrink-0 gap-1.5 rounded-lg px-2 text-xs',
              historyPanelOpen
                ? 'bg-muted font-medium text-foreground'
                : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
            )}
          >
            <History className="size-3.5 shrink-0" />
            <span className="hidden sm:inline">{t('liveBrowserHistoryToggle')}</span>
            {historyTotalActions > 0 ? (
              <span className="rounded-full bg-background/90 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                {historyTotalActions}
              </span>
            ) : null}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="icon" onClick={onOpenInBrowser} disabled={!effectiveActiveUrl} aria-label={t('openInBrowser')} title={t('openInBrowser')}>
          <ExternalLink className="size-4" />
        </Button>
        <WebPreviewMoreMenu
          menuRef={menuRef}
          menuOpen={menuOpen}
          onToggleMenu={onToggleMenu}
          onCloseMenu={onCloseMenu}
          isImagePreview={isImagePreview}
          imageZoomMode={imageZoomMode}
          zoom={zoom}
          naturalSize={naturalSize}
          liveEligible={liveEligible}
          liveAvailable={liveAvailable}
          useLiveBrowser={useLiveBrowser}
          onStepZoom={onStepZoom}
          onResetOrFitZoom={onResetOrFitZoom}
          onSetImageFitMode={onSetImageFitMode}
          onSetImageActualSize={onSetImageActualSize}
          onSelectRenderMode={onSelectRenderMode}
        />
      </form>
      {visibleError ? <div className="text-xs text-destructive">{visibleError}</div> : null}
      {!visibleError && fallbackNotice ? <div className="text-xs text-muted-foreground">{fallbackNotice}</div> : null}
    </div>
  )
}
