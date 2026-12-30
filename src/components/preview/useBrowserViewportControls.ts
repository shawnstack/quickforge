import { useCallback, useEffect, useState } from 'react'
import {
  clampBrowserPresetWidth,
  FRAME_ZOOM_MAX,
  FRAME_ZOOM_MIN,
  FRAME_ZOOM_STEP,
  readBrowserViewportPrefs,
  writeBrowserViewportPrefs,
  type BrowserViewportMode,
  type BrowserViewportPrefs,
} from '@/components/preview/web-preview-utils'
import type { LiveStageMetrics } from '@/components/preview/LiveBrowserViewport'

type UseBrowserViewportControlsOptions = {
  useLiveBrowser: boolean
  liveZoom: number
  frameZoom: number
  effectiveActiveUrl: string
  onSetFrameZoom: (nextZoom: number) => void
  onSetLiveZoom: (nextZoom: number) => void
}

/** 统一管理右侧浏览器的桌面视口适配模式、预设宽度持久化、手动缩放微调与溢出提醒关闭态。 */
export function useBrowserViewportControls({
  useLiveBrowser,
  liveZoom,
  frameZoom,
  effectiveActiveUrl,
  onSetFrameZoom,
  onSetLiveZoom,
}: UseBrowserViewportControlsOptions) {
  const [viewportPrefs, setViewportPrefs] = useState<BrowserViewportPrefs>(() => readBrowserViewportPrefs())
  const [manualStageScale, setManualStageScale] = useState<number | null>(null)
  const [liveStageMetrics, setLiveStageMetrics] = useState<LiveStageMetrics | null>(null)
  const [iframeScalePercent, setIframeScalePercent] = useState<number | null>(null)
  const [overflowDismissedUrl, setOverflowDismissedUrl] = useState<string | null>(null)

  useEffect(() => {
    writeBrowserViewportPrefs(viewportPrefs)
  }, [viewportPrefs])

  const viewportMode = viewportPrefs.mode
  const viewportPresetWidth = viewportPrefs.presetWidth

  const viewportScalePercent = viewportMode === 'auto'
    ? frameZoom
    : useLiveBrowser
      ? (liveStageMetrics?.scalePercent ?? manualStageScale ?? 100)
      : (iframeScalePercent ?? manualStageScale ?? 100)

  const selectViewportMode = useCallback((nextMode: BrowserViewportMode) => {
    setViewportPrefs((prev) => ({ ...prev, mode: nextMode }))
    setManualStageScale(null)
    if (nextMode !== 'auto' && useLiveBrowser && liveZoom !== 100) {
      onSetLiveZoom(100)
    }
  }, [liveZoom, onSetLiveZoom, useLiveBrowser])

  const selectViewportPresetWidth = useCallback((nextWidth: number) => {
    const clamped = clampBrowserPresetWidth(nextWidth)
    setViewportPrefs((prev) => ({
      mode: prev.mode === 'auto' ? 'fit' : prev.mode,
      presetWidth: clamped,
    }))
    setManualStageScale(null)
    if (useLiveBrowser && liveZoom !== 100) {
      onSetLiveZoom(100)
    }
  }, [liveZoom, onSetLiveZoom, useLiveBrowser])

  const quickFit = useCallback((recommendedPresetWidth: number) => {
    const clamped = clampBrowserPresetWidth(recommendedPresetWidth)
    setViewportPrefs({ mode: 'fit', presetWidth: clamped })
    setManualStageScale(null)
    setOverflowDismissedUrl(null)
    if (useLiveBrowser && liveZoom !== 100) {
      onSetLiveZoom(100)
    }
  }, [liveZoom, onSetLiveZoom, useLiveBrowser])

  const stepFrameZoom = useCallback((direction: -1 | 1) => {
    if (viewportMode !== 'auto') {
      const nextScale = Math.max(FRAME_ZOOM_MIN, Math.min(FRAME_ZOOM_MAX, viewportScalePercent + direction * FRAME_ZOOM_STEP))
      setManualStageScale(nextScale)
      return
    }
    const nextZoom = Math.max(FRAME_ZOOM_MIN, Math.min(FRAME_ZOOM_MAX, frameZoom + direction * FRAME_ZOOM_STEP))
    onSetFrameZoom(nextZoom)
    if (useLiveBrowser) onSetLiveZoom(nextZoom)
  }, [frameZoom, onSetFrameZoom, onSetLiveZoom, useLiveBrowser, viewportMode, viewportScalePercent])

  const resetFrameZoom = useCallback(() => {
    if (viewportMode !== 'auto') {
      setManualStageScale(null)
      return
    }
    onSetFrameZoom(100)
    if (useLiveBrowser) onSetLiveZoom(100)
  }, [onSetFrameZoom, onSetLiveZoom, useLiveBrowser, viewportMode])

  const dismissOverflow = useCallback(() => {
    setOverflowDismissedUrl(effectiveActiveUrl || '')
  }, [effectiveActiveUrl])

  return {
    viewportMode,
    viewportPresetWidth,
    manualStageScale,
    viewportScalePercent,
    overflowDismissed: Boolean(effectiveActiveUrl && overflowDismissedUrl === effectiveActiveUrl),
    setLiveStageMetrics,
    setIframeScalePercent,
    selectViewportMode,
    selectViewportPresetWidth,
    quickFit,
    stepFrameZoom,
    resetFrameZoom,
    dismissOverflow,
  }
}
