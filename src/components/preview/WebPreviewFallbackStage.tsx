import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  FRAME_ZOOM_MAX,
  FRAME_ZOOM_MIN,
  type BrowserViewportMode,
} from '@/components/preview/web-preview-utils'

export type ImageLoadSnapshot = {
  key: string
  naturalWidth: number
  naturalHeight: number
  failed: boolean
}

type WebPreviewFallbackStageProps = {
  isImagePreview: boolean
  previewUrl: string
  previewInstanceKey: string
  imageSrc: string
  imageAlt: string
  imageZoomMode: 'fit' | 'manual'
  zoom: number
  activeImageLoad: ImageLoadSnapshot | null
  imageViewportRef: RefObject<HTMLDivElement | null>
  previewFrameRef: RefObject<HTMLIFrameElement | null>
  iframeSandbox: string
  viewportMode: BrowserViewportMode
  viewportPresetWidth: number
  manualStageScale: number | null
  onImageLoadChange: (state: ImageLoadSnapshot) => void
  onToggleImageFitMode: () => void
  onIframeScaleChange?: (scalePercent: number | null) => void
}

/** 工作区图片与标准 iframe 降级舞台：支持图片自适应/原尺寸以及 iframe 的桌面视口等比适配与 1:1 滚动。 */
export function WebPreviewFallbackStage({
  isImagePreview,
  previewUrl,
  previewInstanceKey,
  imageSrc,
  imageAlt,
  imageZoomMode,
  zoom,
  activeImageLoad,
  imageViewportRef,
  previewFrameRef,
  iframeSandbox,
  viewportMode,
  viewportPresetWidth,
  manualStageScale,
  onImageLoadChange,
  onToggleImageFitMode,
  onIframeScaleChange,
}: WebPreviewFallbackStageProps) {
  const iframeViewportRef = useRef<HTMLDivElement | null>(null)
  const [iframeContainerSize, setIframeContainerSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    if (isImagePreview) return undefined
    const container = iframeViewportRef.current
    if (!container) return undefined
    const measure = () => {
      const rect = container.getBoundingClientRect()
      const width = Math.round(rect.width)
      const height = Math.round(rect.height)
      if (width < 60 || height < 60) return
      setIframeContainerSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }))
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(container)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [isImagePreview])

  const iframeAdaptedLayout = useMemo(() => {
    if (isImagePreview || viewportMode === 'auto') return null
    const padding = viewportMode === 'fit' ? 16 : 0
    const availableWidth = Math.max(120, (iframeContainerSize?.width ?? viewportPresetWidth) - padding)
    const availableHeight = Math.max(240, (iframeContainerSize?.height ?? 680) - padding)
    const autoFitScale = Math.min(1, availableWidth / viewportPresetWidth)
    const scale = manualStageScale !== null
      ? Math.max(FRAME_ZOOM_MIN, Math.min(FRAME_ZOOM_MAX, manualStageScale)) / 100
      : (viewportMode === 'fit' ? autoFitScale : 1)
    const logicalHeight = Math.max(360, Math.round(availableHeight / scale))
    const stageWidth = Math.max(1, Math.round(viewportPresetWidth * scale))
    const stageHeight = Math.max(1, Math.round(logicalHeight * scale))
    const isOverflowingX = stageWidth > availableWidth + 2
    const isFramedFit = viewportMode === 'fit' && !isOverflowingX && scale < 0.995
    return {
      scale,
      scalePercent: Math.max(1, Math.round(scale * 100)),
      logicalWidth: viewportPresetWidth,
      logicalHeight,
      stageWidth,
      stageHeight,
      isFramedFit,
    }
  }, [iframeContainerSize, isImagePreview, manualStageScale, viewportMode, viewportPresetWidth])

  useEffect(() => {
    onIframeScaleChange?.(iframeAdaptedLayout?.scalePercent ?? null)
  }, [iframeAdaptedLayout?.scalePercent, onIframeScaleChange])

  if (isImagePreview) {
    const hasNaturalSize = Boolean(activeImageLoad && activeImageLoad.naturalWidth > 0 && activeImageLoad.naturalHeight > 0)
    const manualImageStyle = hasNaturalSize && activeImageLoad
      ? {
          width: `${Math.round((activeImageLoad.naturalWidth * zoom) / 100)}px`,
          height: `${Math.round((activeImageLoad.naturalHeight * zoom) / 100)}px`,
          maxWidth: 'none' as const,
        }
      : {
          width: `${zoom}%`,
          height: 'auto',
          maxWidth: 'none' as const,
        }

    return (
      <div
        ref={imageViewportRef}
        data-preview-mode={imageZoomMode === 'fit' ? 'image-fit' : 'image-manual'}
        className={imageZoomMode === 'fit'
          ? 'flex h-full w-full min-w-0 items-center justify-center overflow-hidden bg-background p-4'
          : 'h-full w-full min-w-0 overflow-auto bg-background'}
      >
        <div
          className={imageZoomMode === 'fit'
            ? 'flex h-full w-full min-h-0 min-w-0 items-center justify-center'
            : 'flex min-h-full min-w-full p-4'}
        >
          <img
            key={previewInstanceKey}
            src={imageSrc}
            alt={imageAlt}
            onLoad={(event) => {
              const target = event.currentTarget
              onImageLoadChange({
                key: previewInstanceKey,
                naturalWidth: target.naturalWidth,
                naturalHeight: target.naturalHeight,
                failed: false,
              })
            }}
            onError={() => {
              onImageLoadChange({
                key: previewInstanceKey,
                naturalWidth: 0,
                naturalHeight: 0,
                failed: true,
              })
            }}
            onClick={onToggleImageFitMode}
            className={imageZoomMode === 'fit'
              ? 'max-h-full max-w-full cursor-zoom-in select-none object-contain'
              : 'm-auto shrink-0 cursor-zoom-out select-none'}
            style={imageZoomMode === 'fit' ? undefined : manualImageStyle}
          />
        </div>
      </div>
    )
  }

  return (
    <div
      ref={iframeViewportRef}
      data-iframe-viewport-mode={viewportMode}
      className={cn(
        'h-full w-full min-w-0 overflow-auto',
        iframeAdaptedLayout?.isFramedFit
          ? 'flex items-start justify-center bg-muted/35 p-2'
          : 'bg-background',
      )}
    >
      {iframeAdaptedLayout ? (
        <div
          className={cn(
            'relative shrink-0 overflow-hidden bg-background',
            iframeAdaptedLayout.isFramedFit && 'rounded-lg ring-1 ring-[color-mix(in_oklab,var(--border)_65%,transparent)]',
          )}
          style={{ width: `${iframeAdaptedLayout.stageWidth}px`, height: `${iframeAdaptedLayout.stageHeight}px` }}
        >
          <iframe
            ref={previewFrameRef}
            key={previewInstanceKey}
            title={t('webPreview')}
            src={previewUrl}
            sandbox={iframeSandbox}
            className="origin-top-left border-0 bg-background"
            style={{
              width: `${iframeAdaptedLayout.logicalWidth}px`,
              height: `${iframeAdaptedLayout.logicalHeight}px`,
              transform: `scale(${iframeAdaptedLayout.scale})`,
            }}
          />
        </div>
      ) : (
        <iframe
          ref={previewFrameRef}
          key={previewInstanceKey}
          title={t('webPreview')}
          src={previewUrl}
          sandbox={iframeSandbox}
          className="origin-top-left border-0 bg-background"
          style={{ width: `${10000 / zoom}%`, height: `${10000 / zoom}%`, transform: `scale(${zoom / 100})` }}
        />
      )}
    </div>
  )
}
