import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { computeCanvasStageSize, formatLiveBrowserActionLabel } from '@/components/preview/web-preview-utils'
import type {
  BrowserStreamClient,
  BrowserStreamConnectionStatus,
  LiveBrowserFrame,
  LiveBrowserHighlight,
  LiveBrowserState,
} from '@/lib/browser-stream-client'

const VIEWPORT_SYNC_DEBOUNCE_MS = 80
const MOUSE_MOVE_THROTTLE_MS = 32

const MOUSE_BUTTON_NAMES: Record<number, 'left' | 'middle' | 'right'> = {
  0: 'left',
  1: 'middle',
  2: 'right',
}

function modifierBitmask(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  return (event.altKey ? 1 : 0)
    | (event.ctrlKey ? 2 : 0)
    | (event.metaKey ? 4 : 0)
    | (event.shiftKey ? 8 : 0)
}

function mapCanvasPoint(
  event: { clientX: number; clientY: number },
  element: HTMLElement | null,
  logicalWidth: number,
  logicalHeight: number,
) {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const ratioX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const ratioY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
  return {
    x: Math.round(ratioX * logicalWidth),
    y: Math.round(ratioY * logicalHeight),
  }
}

type LiveBrowserViewportProps = {
  isAgentBrowser?: boolean
  state: LiveBrowserState | null
  connectionStatus: BrowserStreamConnectionStatus
  latestFrame: LiveBrowserFrame | null
  latestHighlight: LiveBrowserHighlight | null
  onViewportChange: (width: number, height: number, deviceScaleFactor: number) => void
  onMouse: BrowserStreamClient['sendMouse']
  onWheel: BrowserStreamClient['sendWheel']
  onKey: BrowserStreamClient['sendKey']
  onInsertText: (text: string) => void
}

/** 实时 CDP 浏览器视窗：绘制 Screencast 画面、转发键鼠与中文 IME 输入，并叠加无侵入点击高亮。 */
export function LiveBrowserViewport({
  isAgentBrowser = false,
  state,
  connectionStatus,
  latestFrame,
  latestHighlight,
  onViewportChange,
  onMouse,
  onWheel,
  onKey,
  onInsertText,
}: LiveBrowserViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const inputProxyRef = useRef<HTMLTextAreaElement | null>(null)
  const composingRef = useRef(false)
  const lastMoveAtRef = useRef(0)
  const decodingRef = useRef(false)
  const queuedFrameRef = useRef<LiveBrowserFrame | null>(null)
  const lastViewportKeyRef = useRef('')
  const [hasRenderedFrame, setHasRenderedFrame] = useState(false)
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null)

  const logicalWidth = state?.viewportWidth || 1024
  const logicalHeight = state?.viewportHeight || 768
  const isAiControlling = Boolean(state?.activeAction)
  const stageSize = containerSize
    ? computeCanvasStageSize(containerSize.width, containerSize.height, logicalWidth, logicalHeight)
    : null

  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined
    let timer: ReturnType<typeof setTimeout> | null = null

    const syncNow = () => {
      timer = null
      const rect = container.getBoundingClientRect()
      const width = Math.round(rect.width)
      const height = Math.round(rect.height)
      if (width < 60 || height < 60) return
      setContainerSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }))
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const key = `${width}x${height}@${dpr}`
      if (key === lastViewportKeyRef.current) return
      lastViewportKeyRef.current = key
      onViewportChange(width, height, dpr)
    }

    const schedule = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(syncNow, VIEWPORT_SYNC_DEBOUNCE_MS)
    }

    syncNow()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    observer?.observe(container)
    window.addEventListener('resize', schedule)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
      if (timer !== null) clearTimeout(timer)
    }
  }, [onViewportChange])

  useEffect(() => {
    if (!latestFrame) return
    queuedFrameRef.current = latestFrame
    if (decodingRef.current) return

    let cancelled = false
    const pump = () => {
      const next = queuedFrameRef.current
      if (!next || cancelled) {
        decodingRef.current = false
        return
      }
      queuedFrameRef.current = null
      decodingRef.current = true
      const img = new Image()
      img.onload = () => {
        if (!cancelled) {
          const canvas = canvasRef.current
          if (canvas) {
            if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
              canvas.width = img.naturalWidth
              canvas.height = img.naturalHeight
            }
            const ctx = canvas.getContext('2d')
            if (ctx) {
              ctx.imageSmoothingEnabled = true
              ctx.imageSmoothingQuality = 'high'
              ctx.clearRect(0, 0, canvas.width, canvas.height)
              ctx.drawImage(img, 0, 0)
            }
          }
          setHasRenderedFrame(true)
        }
        pump()
      }
      img.onerror = () => {
        pump()
      }
      const mimeFormat = next.format === 'png' ? 'png' : 'jpeg'
      img.src = `data:image/${mimeFormat};base64,${next.data}`
    }

    pump()
    return () => {
      cancelled = true
      decodingRef.current = false
    }
  }, [latestFrame])

  function focusInputProxy() {
    inputProxyRef.current?.focus({ preventScroll: true })
  }

  function handleMouseDown(event: React.MouseEvent<HTMLCanvasElement>) {
    event.preventDefault()
    if (isAiControlling) return
    focusInputProxy()
    const point = mapCanvasPoint(event, canvasRef.current, logicalWidth, logicalHeight)
    if (!point) return
    onMouse({
      eventType: 'mousePressed',
      x: point.x,
      y: point.y,
      button: MOUSE_BUTTON_NAMES[event.button] ?? 'left',
      buttons: event.buttons,
      clickCount: event.detail || 1,
      modifiers: modifierBitmask(event),
    })
  }

  function handleMouseUp(event: React.MouseEvent<HTMLCanvasElement>) {
    event.preventDefault()
    if (isAiControlling) return
    const point = mapCanvasPoint(event, canvasRef.current, logicalWidth, logicalHeight)
    if (!point) return
    onMouse({
      eventType: 'mouseReleased',
      x: point.x,
      y: point.y,
      button: MOUSE_BUTTON_NAMES[event.button] ?? 'left',
      buttons: event.buttons,
      clickCount: event.detail || 1,
      modifiers: modifierBitmask(event),
    })
  }

  function handleMouseMove(event: React.MouseEvent<HTMLCanvasElement>) {
    if (isAiControlling) return
    const now = Date.now()
    if (event.buttons === 0 && now - lastMoveAtRef.current < MOUSE_MOVE_THROTTLE_MS) return
    lastMoveAtRef.current = now
    const point = mapCanvasPoint(event, canvasRef.current, logicalWidth, logicalHeight)
    if (!point) return
    onMouse({
      eventType: 'mouseMoved',
      x: point.x,
      y: point.y,
      button: 'none',
      buttons: event.buttons,
      clickCount: 0,
      modifiers: modifierBitmask(event),
    })
  }

  function handleWheel(event: React.WheelEvent<HTMLCanvasElement>) {
    if (isAiControlling) return
    const point = mapCanvasPoint(event, canvasRef.current, logicalWidth, logicalHeight)
    if (!point) return
    onWheel({
      x: point.x,
      y: point.y,
      deltaX: Math.round(event.deltaX),
      deltaY: Math.round(event.deltaY),
    })
  }

  function handleProxyKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (isAiControlling) return
    if (composingRef.current || event.nativeEvent.isComposing || event.key === 'Process') return
    const modifiers = modifierBitmask(event)
    const isPrintable = event.key.length === 1 && modifiers === 0
    if (isPrintable) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return
    event.preventDefault()
    onKey({
      eventType: event.key === 'Enter' ? 'keyDown' : 'rawKeyDown',
      key: event.key,
      code: event.code,
      text: event.key === 'Enter' ? '\r' : undefined,
      modifiers,
      windowsVirtualKeyCode: event.keyCode,
      nativeVirtualKeyCode: event.keyCode,
    })
  }

  function handleProxyKeyUp(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (isAiControlling) return
    if (composingRef.current || event.nativeEvent.isComposing || event.key === 'Process') return
    const modifiers = modifierBitmask(event)
    if (event.key.length === 1 && modifiers === 0) return
    onKey({
      eventType: 'keyUp',
      key: event.key,
      code: event.code,
      modifiers,
      windowsVirtualKeyCode: event.keyCode,
      nativeVirtualKeyCode: event.keyCode,
    })
  }

  function handleProxyChange(event: React.ChangeEvent<HTMLTextAreaElement>) {
    if (composingRef.current || isAiControlling) {
      event.target.value = ''
      return
    }
    const text = event.target.value
    if (!text) return
    event.target.value = ''
    onInsertText(text)
  }

  function handleCompositionEnd(event: React.CompositionEvent<HTMLTextAreaElement>) {
    composingRef.current = false
    const text = event.currentTarget.value || event.data
    event.currentTarget.value = ''
    if (text && !isAiControlling) onInsertText(text)
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (isAiControlling) {
      event.preventDefault()
      return
    }
    const text = event.clipboardData?.getData('text/plain')
    if (!text) return
    event.preventDefault()
    onInsertText(text)
  }

  const highlightLeft = latestHighlight && latestHighlight.viewportWidth > 0
    ? `${Math.max(0, Math.min(100, (latestHighlight.x / latestHighlight.viewportWidth) * 100))}%`
    : null
  const highlightTop = latestHighlight && latestHighlight.viewportHeight > 0
    ? `${Math.max(0, Math.min(100, (latestHighlight.y / latestHighlight.viewportHeight) * 100))}%`
    : null
  const activeActionLabel = state?.activeAction ? formatLiveBrowserActionLabel(state.activeAction) : null
  const showConnectingOverlay = !hasRenderedFrame && (
    Boolean(state?.isLoading)
    || Boolean(state?.activeAction)
    || (isAgentBrowser && (!state || state.running))
    || connectionStatus === 'connecting'
    || connectionStatus === 'reconnecting'
  )

  return (
    <div
      ref={containerRef}
      data-live-browser-viewport="true"
      data-ai-controlling={isAiControlling ? 'true' : undefined}
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-background select-none"
    >
      <textarea
        ref={inputProxyRef}
        aria-label={t('webPreview')}
        tabIndex={-1}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={handleProxyKeyDown}
        onKeyUp={handleProxyKeyUp}
        onChange={handleProxyChange}
        onCompositionStart={() => { composingRef.current = true }}
        onCompositionEnd={handleCompositionEnd}
        onPaste={handlePaste}
        className="pointer-events-none fixed -left-[9999px] top-0 h-1 w-1 opacity-0"
      />

      <div
        data-live-browser-stage="true"
        className={stageSize ? 'relative shrink-0' : 'relative h-full w-full'}
        style={stageSize ? { width: `${stageSize.width}px`, height: `${stageSize.height}px` } : undefined}
      >
        <canvas
          ref={canvasRef}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseMove={handleMouseMove}
          onWheel={handleWheel}
          onContextMenu={(event) => event.preventDefault()}
          className={`block h-full w-full bg-background ${isAiControlling ? 'cursor-progress' : 'cursor-default'}`}
        />

        {latestHighlight && highlightLeft && highlightTop ? (
          <div
            aria-hidden="true"
            data-live-browser-highlight={latestHighlight.kind}
            style={{ left: highlightLeft, top: highlightTop }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          >
            <span className="block size-7 animate-ping rounded-full border-2 border-[color-mix(in_oklab,var(--primary)_80%,transparent)] bg-[color-mix(in_oklab,var(--primary)_15%,transparent)]" />
            <span className="absolute left-1/2 top-1/2 block size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-sm" />
          </div>
        ) : null}
      </div>

      {activeActionLabel ? (
        <div
          data-live-browser-action-pill="true"
          className="pointer-events-none absolute right-3 top-3 flex items-center gap-1.5 rounded-full border border-[color-mix(in_oklab,var(--border)_70%,transparent)] bg-background/90 px-2.5 py-1 text-xs font-medium text-foreground shadow-sm backdrop-blur-sm"
        >
          <Loader2 className="size-3 animate-spin text-primary" />
          <span>{activeActionLabel}</span>
        </div>
      ) : null}

      {showConnectingOverlay ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[color-mix(in_oklab,var(--background)_70%,transparent)] text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          <span>{connectionStatus === 'reconnecting' ? t('liveBrowserReconnecting') : t('liveBrowserConnecting')}</span>
        </div>
      ) : null}
    </div>
  )
}
