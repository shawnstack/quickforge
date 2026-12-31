import { Minus, Monitor, Plus } from 'lucide-react'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { t, type AppTextKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  BROWSER_VIEWPORT_PRESETS,
  FRAME_ZOOM_MAX,
  FRAME_ZOOM_MIN,
  type BrowserViewportMode,
  type BrowserViewportPresetWidth,
} from '@/components/preview/web-preview-utils'

const PRESET_LABEL_KEYS: Record<BrowserViewportPresetWidth, AppTextKey> = {
  1280: 'liveBrowserViewportPresetStandard',
  1440: 'liveBrowserViewportPresetWide',
  1920: 'liveBrowserViewportPresetFhd',
  390: 'liveBrowserViewportPresetMobile',
}

type BrowserViewportPopoverProps = {
  popoverRef: RefObject<HTMLDivElement | null>
  open: boolean
  mode: BrowserViewportMode
  presetWidth: number
  scalePercent: number
  hasManualScale: boolean
  onToggleOpen: () => void
  onSelectMode: (mode: BrowserViewportMode) => void
  onSelectPresetWidth: (width: number) => void
  onStepZoom: (direction: -1 | 1) => void
  onResetZoom: () => void
}

/** 浏览器地址栏视口适配胶囊与浮层：解耦页面逻辑宽度与面板宽度，支持跟随/桌面适配/1:1与缩放微调。 */
export function BrowserViewportPopover({
  popoverRef,
  open,
  mode,
  presetWidth,
  scalePercent,
  hasManualScale,
  onToggleOpen,
  onSelectMode,
  onSelectPresetWidth,
  onStepZoom,
  onResetZoom,
}: BrowserViewportPopoverProps) {
  const isAdapted = mode !== 'auto'
  const pillLabel = mode === 'auto'
    ? t('liveBrowserViewportModeAutoShort')
    : mode === 'fit'
      ? `${presetWidth} · ${scalePercent}%`
      : `${presetWidth} · ${t('liveBrowserViewportModeActualShort')}`

  const modeHint = mode === 'auto'
    ? t('liveBrowserViewportHintAuto')
    : mode === 'fit'
      ? t('liveBrowserViewportHintFit', { width: presetWidth, percent: scalePercent })
      : t('liveBrowserViewportHintActual', { width: presetWidth })

  const zoomResetLabel = mode === 'fit' && !hasManualScale
    ? t('liveBrowserViewportZoomAuto', { percent: scalePercent })
    : hasManualScale || (mode === 'auto' && scalePercent !== 100) || (mode === 'actual' && scalePercent !== 100)
      ? t('liveBrowserViewportZoomReset', { percent: scalePercent })
      : `${scalePercent}%`

  return (
    <div ref={popoverRef} className="relative min-w-0 shrink-0">
      <button
        type="button"
        data-browser-viewport-pill="true"
        data-viewport-mode={mode}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('liveBrowserViewportButtonTooltip')}
        onClick={onToggleOpen}
        className={cn(
          'quickforge-browser-viewport-pill inline-flex h-8 max-w-full shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors',
          isAdapted
            ? 'border-[color-mix(in_oklab,var(--info)_45%,var(--border))] bg-[color-mix(in_oklab,var(--info)_8%,var(--background))] font-medium text-foreground hover:bg-[color-mix(in_oklab,var(--info)_12%,var(--background))]'
            : 'border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
        )}
      >
        {isAdapted ? (
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--info)]" />
        ) : null}
        <Monitor className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate tabular-nums whitespace-nowrap">{pillLabel}</span>
      </button>

      {open ? (
        <div
          data-browser-viewport-popover="true"
          role="dialog"
          aria-label={t('liveBrowserViewportButtonTooltip')}
          className="quickforge-browser-viewport-popover quickforge-dialog-panel-in absolute right-0 top-10 z-30 flex w-68 flex-col gap-2.5 rounded-2xl border border-[color-mix(in_oklab,var(--border)_55%,transparent)] bg-popover p-2.5 text-popover-foreground shadow-quickforge"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-muted-foreground">
              <span>{t('liveBrowserViewportModeLabel')}</span>
              <span className="font-mono tabular-nums text-foreground">{scalePercent}%</span>
            </div>
            <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-muted p-1" role="group" aria-label={t('liveBrowserViewportModeLabel')}>
              {([
                { value: 'auto' as const, label: t('liveBrowserViewportModeAuto') },
                { value: 'fit' as const, label: t('liveBrowserViewportModeFit') },
                { value: 'actual' as const, label: t('liveBrowserViewportModeActual') },
              ]).map((option) => {
                const active = mode === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-viewport-mode-option={option.value}
                    aria-pressed={active}
                    onClick={() => onSelectMode(option.value)}
                    className={cn(
                      'rounded-md border px-1.5 py-1 text-[11.5px] transition-colors whitespace-nowrap',
                      active
                        ? 'border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background font-medium text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className={cn('flex flex-col gap-1.5 transition-opacity', mode === 'auto' ? 'opacity-55' : 'opacity-100')}>
            <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-muted-foreground">
              <span>{t('liveBrowserViewportWidthLabel')}</span>
              <span className="font-mono tabular-nums text-foreground">{presetWidth}px</span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {BROWSER_VIEWPORT_PRESETS.map((widthOption) => {
                const active = presetWidth === widthOption && mode !== 'auto'
                return (
                  <button
                    key={widthOption}
                    type="button"
                    data-viewport-preset={widthOption}
                    aria-pressed={active}
                    onClick={() => onSelectPresetWidth(widthOption)}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-lg border px-1 py-1.5 text-[11px] transition-colors',
                      active
                        ? 'border-ring bg-muted font-medium text-foreground'
                        : 'border-[color-mix(in_oklab,var(--border)_60%,transparent)] text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
                    )}
                  >
                    <span>{t(PRESET_LABEL_KEYS[widthOption])}</span>
                    <span className="font-mono text-[10px] opacity-75">{widthOption}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-muted-foreground">
              <span>{t('liveBrowserViewportZoomLabel')}</span>
              <span className="tabular-nums">{FRAME_ZOOM_MIN}% ~ {FRAME_ZOOM_MAX}%</span>
            </div>
            <div className="flex items-center justify-between gap-1 rounded-lg border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--background)_92%,var(--muted))] p-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 rounded-md"
                disabled={scalePercent <= FRAME_ZOOM_MIN}
                onClick={() => onStepZoom(-1)}
                aria-label={t('zoomOut')}
                title={t('zoomOut')}
              >
                <Minus className="size-3.5" />
              </Button>
              <button
                type="button"
                onClick={onResetZoom}
                className="min-w-0 flex-1 rounded-md px-2 py-1 text-center font-mono text-xs font-medium text-foreground transition-colors hover:bg-muted"
                title={t('resetZoom')}
              >
                {zoomResetLabel}
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 rounded-md"
                disabled={scalePercent >= FRAME_ZOOM_MAX}
                onClick={() => onStepZoom(1)}
                aria-label={t('zoomIn')}
                title={t('zoomIn')}
              >
                <Plus className="size-3.5" />
              </Button>
            </div>
          </div>

          <div className="rounded-lg bg-muted/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
            {modeHint}
          </div>
        </div>
      ) : null}
    </div>
  )
}
