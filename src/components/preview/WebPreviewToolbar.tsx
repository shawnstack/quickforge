import { ArrowLeft, ArrowRight, Bot, ExternalLink, History, RefreshCw, Square } from 'lucide-react'
import type { RefObject } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { BrowserViewportPopover } from '@/components/preview/BrowserViewportPopover'
import { WebPreviewMoreMenu } from '@/components/preview/WebPreviewMoreMenu'
import type { BrowserRenderMode } from '@/components/preview/useLiveBrowserSession'
import type { BrowserViewportMode } from '@/components/preview/web-preview-utils'
import type { InspectorSpaceMode } from '@/components/workspace/useInspectorLayout'

export type BrowserLayoutControl = {
  mode: InspectorSpaceMode
  canWide: boolean
  onSelectMode: (mode: InspectorSpaceMode) => void
}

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
  viewportPopoverRef: RefObject<HTMLDivElement | null>
  viewportMenuOpen: boolean
  viewportMode: BrowserViewportMode
  viewportPresetWidth: number
  viewportScalePercent: number
  hasManualViewportScale: boolean
  layoutControl?: BrowserLayoutControl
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
  onToggleViewportMenu: () => void
  onSelectViewportMode: (mode: BrowserViewportMode) => void
  onSelectViewportPresetWidth: (width: number) => void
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

/** 浏览器面板顶部导航栏：承载前进/后退/刷新、地址栏、视口适配胶囊、空间布局快切与更多菜单。 */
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
  viewportPopoverRef,
  viewportMenuOpen,
  viewportMode,
  viewportPresetWidth,
  viewportScalePercent,
  hasManualViewportScale,
  layoutControl,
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
  onToggleViewportMenu,
  onSelectViewportMode,
  onSelectViewportPresetWidth,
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
  const spaceOptions: Array<{ mode: InspectorSpaceMode; label: string; title: string; disabled?: boolean }> = layoutControl
    ? [
        { mode: 'normal', label: t('liveBrowserSpaceNormal'), title: t('liveBrowserSpaceNormalTooltip') },
        {
          mode: 'wide',
          label: t('liveBrowserSpaceWide'),
          title: layoutControl.canWide ? t('liveBrowserSpaceWideTooltip') : t('liveBrowserSpaceWideDisabledTooltip'),
          disabled: !layoutControl.canWide,
        },
        { mode: 'fullscreen', label: t('liveBrowserSpaceFullscreen'), title: t('liveBrowserSpaceFullscreenTooltip') },
      ]
    : []

  return (
    <div className="quickforge-browser-toolbar shrink-0 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)]">
      <div className="quickforge-browser-toolbar-inner flex flex-col gap-2 p-3">
        <form
          className="quickforge-browser-toolbar-form"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmitUrl()
          }}
        >
          <div className="quickforge-browser-toolbar-nav">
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
            <label className="mx-auto flex h-9 min-w-[80px] max-w-xl flex-1 items-center gap-2 rounded-full border border-[color-mix(in_oklab,var(--border)_65%,transparent)] bg-muted/30 px-3 text-sm transition-colors focus-within:border-ring focus-within:bg-background">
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
          </div>
          <div className="quickforge-browser-toolbar-actions">
            {(!isImagePreview || historyActive) ? (
              <div className="quickforge-browser-toolbar-dynamic">
                {!isImagePreview ? (
                  <BrowserViewportPopover
                    popoverRef={viewportPopoverRef}
                    open={viewportMenuOpen}
                    mode={viewportMode}
                    presetWidth={viewportPresetWidth}
                    scalePercent={viewportScalePercent}
                    hasManualScale={hasManualViewportScale}
                    onToggleOpen={onToggleViewportMenu}
                    onSelectMode={onSelectViewportMode}
                    onSelectPresetWidth={onSelectViewportPresetWidth}
                    onStepZoom={onStepZoom}
                    onResetZoom={onResetOrFitZoom}
                  />
                ) : null}
                {historyActive ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-browser-history-toggle="true"
                    aria-pressed={historyPanelOpen}
                    aria-label={t('liveBrowserHistoryTitle')}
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
                    <span className="quickforge-browser-history-label">{t('liveBrowserHistoryToggle')}</span>
                    {historyTotalActions > 0 ? (
                      <span className="rounded-full bg-background/90 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                        {historyTotalActions}
                      </span>
                    ) : null}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <div className="quickforge-browser-toolbar-tail" data-browser-toolbar-tail="true">
              {layoutControl && spaceOptions.length > 0 ? (
                <div
                  data-browser-space-switcher="true"
                  role="group"
                  aria-label={t('liveBrowserSpaceModeLabel')}
                  className="inline-grid shrink-0 grid-cols-3 items-center gap-0.5 rounded-lg bg-muted p-0.5"
                >
                  {spaceOptions.map((option) => {
                    const active = layoutControl.mode === option.mode
                    return (
                      <button
                        key={option.mode}
                        type="button"
                        data-browser-space-option={option.mode}
                        aria-pressed={active}
                        disabled={option.disabled}
                        title={option.title}
                        onClick={() => {
                          if (!option.disabled) layoutControl.onSelectMode(option.mode)
                        }}
                        className={cn(
                          'quickforge-browser-space-btn inline-flex h-7 min-w-0 items-center justify-center rounded-md border px-2 text-[11.5px] transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40',
                          active
                            ? 'border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background font-medium text-foreground'
                            : 'border-transparent text-muted-foreground enabled:hover:text-foreground',
                        )}
                      >
                        {option.label}
                      </button>
                    )
                  })}
                </div>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="quickforge-browser-tail-icon"
                onClick={onOpenInBrowser}
                disabled={!effectiveActiveUrl}
                aria-label={t('openInBrowser')}
                title={t('openInBrowser')}
              >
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
            </div>
          </div>
        </form>
        {visibleError ? <div className="text-xs text-destructive">{visibleError}</div> : null}
        {!visibleError && fallbackNotice ? <div className="text-xs text-muted-foreground">{fallbackNotice}</div> : null}
      </div>
    </div>
  )
}
