import { Minus, MoreVertical, Plus } from 'lucide-react'
import type { RefObject } from 'react'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  FRAME_ZOOM_MAX,
  FRAME_ZOOM_MIN,
  IMAGE_ZOOM_MAX,
  IMAGE_ZOOM_MIN,
} from '@/components/preview/web-preview-utils'
import type { BrowserRenderMode } from '@/components/preview/useLiveBrowserSession'

type WebPreviewMoreMenuProps = {
  menuRef: RefObject<HTMLDivElement | null>
  menuOpen: boolean
  onToggleMenu: () => void
  onCloseMenu: () => void
  isImagePreview: boolean
  imageZoomMode: 'fit' | 'manual'
  zoom: number
  naturalSize?: { width: number; height: number } | null
  liveEligible: boolean
  liveAvailable: boolean
  useLiveBrowser: boolean
  onStepZoom: (direction: -1 | 1) => void
  onResetOrFitZoom: () => void
  onSetImageFitMode: () => void
  onSetImageActualSize: () => void
  onSelectRenderMode: (mode: BrowserRenderMode) => void
}

/** 浏览器/图片预览右上角「更多」弹出菜单：缩放控制与实时 CDP/标准预览切换。 */
export function WebPreviewMoreMenu({
  menuRef,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  isImagePreview,
  imageZoomMode,
  zoom,
  naturalSize,
  liveEligible,
  liveAvailable,
  useLiveBrowser,
  onStepZoom,
  onResetOrFitZoom,
  onSetImageFitMode,
  onSetImageActualSize,
  onSelectRenderMode,
}: WebPreviewMoreMenuProps) {
  return (
    <div ref={menuRef} className="relative shrink-0">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="quickforge-browser-tail-icon"
        onClick={onToggleMenu}
        aria-label={t('more')}
        title={t('more')}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <MoreVertical className="size-4" />
      </Button>
      {menuOpen ? (
        <div className={`absolute right-0 top-10 z-30 rounded-2xl border border-[color-mix(in_oklab,var(--border)_34%,transparent)] bg-popover p-2 shadow-quickforge ${isImagePreview ? 'w-56' : 'w-52'}`} role="menu">
          <div className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs font-medium text-muted-foreground">
            <span>{t('zoom')}</span>
            {isImagePreview && naturalSize ? (
              <span className="tabular-nums">{naturalSize.width} × {naturalSize.height}</span>
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl px-1 py-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={isImagePreview ? (imageZoomMode === 'manual' && zoom <= IMAGE_ZOOM_MIN) : zoom <= FRAME_ZOOM_MIN}
              onClick={() => onStepZoom(-1)}
              aria-label={t('zoomOut')}
              title={t('zoomOut')}
            >
              <Minus className="size-4" />
            </Button>
            <button
              type="button"
              className="min-w-16 rounded-lg px-2 py-1 text-sm font-medium transition-colors hover:bg-muted"
              onClick={onResetOrFitZoom}
              title={isImagePreview ? t('fitToWindow') : t('resetZoom')}
            >
              {isImagePreview && imageZoomMode === 'fit' ? t('fitToWindow') : `${zoom}%`}
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={isImagePreview ? (imageZoomMode === 'manual' && zoom >= IMAGE_ZOOM_MAX) : zoom >= FRAME_ZOOM_MAX}
              onClick={() => onStepZoom(1)}
              aria-label={t('zoomIn')}
              title={t('zoomIn')}
            >
              <Plus className="size-4" />
            </Button>
          </div>
          {liveEligible ? (
            <div className="mt-1 border-t border-border pt-1.5">
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground">{t('liveBrowserModeLabel')}</div>
              <div className="grid grid-cols-2 gap-1">
                <Button
                  type="button"
                  variant={useLiveBrowser ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 rounded-lg px-2 text-xs"
                  disabled={!liveAvailable}
                  onClick={() => {
                    onSelectRenderMode('live')
                    onCloseMenu()
                  }}
                >
                  {t('liveBrowserModeCdp')}
                </Button>
                <Button
                  type="button"
                  variant={!useLiveBrowser ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 rounded-lg px-2 text-xs"
                  onClick={() => {
                    onSelectRenderMode('iframe')
                    onCloseMenu()
                  }}
                >
                  {t('liveBrowserModeIframe')}
                </Button>
              </div>
            </div>
          ) : null}
          {isImagePreview ? (
            <div className="mt-1 grid grid-cols-2 gap-1 border-t border-border pt-1.5">
              <Button type="button" variant={imageZoomMode === 'fit' ? 'secondary' : 'ghost'} size="sm" className="h-7 rounded-lg px-2 text-xs" onClick={onSetImageFitMode}>
                {t('fitToWindow')}
              </Button>
              <Button type="button" variant={imageZoomMode === 'manual' && zoom === 100 ? 'secondary' : 'ghost'} size="sm" className="h-7 rounded-lg px-2 text-xs" onClick={onSetImageActualSize}>
                {t('actualSize')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
