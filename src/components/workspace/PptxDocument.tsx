import type { PPTXViewer } from 'pptxviewjs'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const SLIDE_RENDER_MARGIN = '900px 0px'
const DEFAULT_SLIDE_ASPECT_RATIO = 16 / 9
const SLIDE_ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const
const DEFAULT_ZOOM_INDEX = 2

type SerialRenderQueue = <T>(task: () => Promise<T>) => Promise<T>

type PptxViewerLike = Pick<PPTXViewer, 'getSlideCount' | 'renderSlide' | 'destroy'> & {
  presentation?: {
    slideSize?: {
      cx?: number
      cy?: number
    }
  }
}

/** 创建串行渲染队列，防止同一 PPTXViewer 实例在多页同时进入视口时并发踩踏内部共享状态。 */
function createSerialRenderQueue(): SerialRenderQueue {
  let tail: Promise<void> = Promise.resolve()
  return <T,>(task: () => Promise<T>): Promise<T> => {
    const next = tail.then(task, task)
    tail = next.then(() => undefined, () => undefined)
    return next
  }
}

/** 从已加载的 PPTXViewer 读取幻灯片宽高比，缺失或非法时回退 16:9。 */
function resolveSlideAspectRatio(viewer: PptxViewerLike): number {
  const slideSize = viewer.presentation?.slideSize
  const cx = typeof slideSize?.cx === 'number' ? slideSize.cx : 0
  const cy = typeof slideSize?.cy === 'number' ? slideSize.cy : 0
  if (Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
    return cx / cy
  }
  return DEFAULT_SLIDE_ASPECT_RATIO
}

function PptxSlide({
  viewer,
  enqueueRender,
  slideIndex,
  totalSlides,
  aspectRatio,
  zoom,
  registerHost,
}: {
  viewer: PptxViewerLike
  enqueueRender: SerialRenderQueue
  slideIndex: number
  totalSlides: number
  aspectRatio: number
  zoom: number
  registerHost: (index: number, node: HTMLDivElement | null) => void
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [renderedTarget, setRenderedTarget] = useState<{ viewer: PptxViewerLike; slideIndex: number; zoom: number } | null>(null)
  const [renderError, setRenderError] = useState<{ viewer: PptxViewerLike; slideIndex: number; zoom: number; message: string } | null>(null)

  const rendered = renderedTarget?.viewer === viewer && renderedTarget.slideIndex === slideIndex && renderedTarget.zoom === zoom
  const error = renderError?.viewer === viewer && renderError.slideIndex === slideIndex && renderError.zoom === zoom ? renderError.message : ''

  const setHostNode = useCallback((node: HTMLDivElement | null) => {
    hostRef.current = node
    registerHost(slideIndex, node)
  }, [registerHost, slideIndex])

  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: SLIDE_RENDER_MARGIN })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || rendered) return undefined
    let cancelled = false
    void enqueueRender(async () => {
      if (cancelled) return
      const canvas = canvasRef.current
      const host = hostRef.current
      if (!canvas || !host) return
      const availableWidth = Math.max(280, Math.min((host.clientWidth || 860) - 24, 1100))
      const displayWidth = Math.max(240, Math.round(availableWidth * zoom))
      const displayHeight = Math.max(135, Math.round(displayWidth / aspectRatio))
      const outputScale = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(displayWidth * outputScale)
      canvas.height = Math.floor(displayHeight * outputScale)
      canvas.style.width = `${displayWidth}px`
      canvas.style.height = `${displayHeight}px`
      await viewer.renderSlide(slideIndex, canvas)
    }).then(() => {
      if (!cancelled) setRenderedTarget({ viewer, slideIndex, zoom })
    }).catch((err) => {
      if (!cancelled) {
        setRenderError({
          viewer,
          slideIndex,
          zoom,
          message: err instanceof Error ? err.message : String(err),
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [aspectRatio, enqueueRender, rendered, slideIndex, viewer, visible, zoom])

  return (
    <div
      ref={setHostNode}
      data-slide-index={slideIndex}
      className="relative flex min-h-48 w-full flex-col items-center rounded-xl border border-[color-mix(in_oklab,var(--border)_42%,transparent)] bg-background p-3 shadow-sm"
    >
      <div className="mb-2 text-[11px] font-medium text-muted-foreground">
        {t('workspaceSlidePage', { page: slideIndex + 1, total: totalSlides })}
      </div>
      {error ? <div className="p-6 text-sm text-destructive">{error}</div> : null}
      {!error ? (
        <div className="w-full overflow-x-auto">
          <canvas ref={canvasRef} className={cn('mx-auto block bg-white', !rendered && 'min-h-40')} />
        </div>
      ) : null}
      {!error && !rendered ? <div className="absolute top-12 text-xs text-muted-foreground">{t('workspaceDocumentLoading')}</div> : null}
    </div>
  )
}

/** 纯前端 PPTX 视觉预览组件，按需动态加载 pptxviewjs 并以 Canvas 串行懒渲染每页幻灯片。 */
export function PptxDocument({ data }: { data: ArrayBuffer }) {
  const docIdRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const slideHostsRef = useRef<Map<number, HTMLDivElement>>(new Map())

  const [parseState, setParseState] = useState<{
    data: ArrayBuffer
    viewer?: PptxViewerLike
    slideCount: number
    aspectRatio: number
    enqueueRender?: SerialRenderQueue
    error: string | null
    docId: number
  }>({
    data,
    slideCount: 0,
    aspectRatio: DEFAULT_SLIDE_ASPECT_RATIO,
    error: null,
    docId: 0,
  })
  const [navState, setNavState] = useState({ data, currentSlide: 0, zoomIndex: DEFAULT_ZOOM_INDEX })

  useEffect(() => {
    let disposed = false
    let activeViewer: PptxViewerLike | undefined
    void import('pptxviewjs').then(async ({ PPTXViewer: ViewerCtor }) => {
      if (disposed) return undefined
      const viewer = new ViewerCtor({
        debug: false,
        enableThumbnails: false,
        autoRenderFirstSlide: false,
        autoExposeGlobals: true,
        autoChartRerenderDelayMs: 0,
        slideSizeMode: 'fit',
        backgroundColor: '#ffffff',
      })
      activeViewer = viewer
      await viewer.loadFile(data.slice(0))
      if (disposed) {
        viewer.destroy()
        return undefined
      }
      return viewer
    }).then((viewer) => {
      if (!disposed && viewer) {
        docIdRef.current += 1
        setParseState({
          data,
          viewer,
          slideCount: Math.max(0, viewer.getSlideCount()),
          aspectRatio: resolveSlideAspectRatio(viewer),
          enqueueRender: createSerialRenderQueue(),
          error: null,
          docId: docIdRef.current,
        })
      }
    }).catch((parseError) => {
      if (!disposed) {
        setParseState({
          data,
          slideCount: 0,
          aspectRatio: DEFAULT_SLIDE_ASPECT_RATIO,
          error: parseError instanceof Error ? parseError.message : String(parseError),
          docId: docIdRef.current,
        })
      }
    })
    return () => {
      disposed = true
      activeViewer?.destroy?.()
    }
  }, [data])

  const activeState = parseState.data === data
    ? parseState
    : {
        data,
        viewer: undefined,
        slideCount: 0,
        aspectRatio: DEFAULT_SLIDE_ASPECT_RATIO,
        enqueueRender: undefined,
        error: null,
        docId: 0,
      }

  const currentSlide = navState.data === data
    ? Math.min(navState.currentSlide, Math.max(0, activeState.slideCount - 1))
    : 0
  const zoomIndex = navState.data === data ? navState.zoomIndex : DEFAULT_ZOOM_INDEX
  const zoom = SLIDE_ZOOM_STEPS[zoomIndex] ?? 1

  const registerHost = useCallback((index: number, node: HTMLDivElement | null) => {
    if (node) slideHostsRef.current.set(index, node)
    else slideHostsRef.current.delete(index)
  }, [])

  const jumpToSlide = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(activeState.slideCount - 1, nextIndex))
    setNavState({ data, currentSlide: clamped, zoomIndex })
    const target = slideHostsRef.current.get(clamped)
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [activeState.slideCount, data, zoomIndex])

  const handleScroll = useCallback(() => {
    const container = scrollRef.current
    if (!container || activeState.slideCount <= 1) return
    const containerTop = container.getBoundingClientRect().top
    let bestIndex = 0
    let bestDistance = Number.POSITIVE_INFINITY
    for (let index = 0; index < activeState.slideCount; index += 1) {
      const host = slideHostsRef.current.get(index)
      if (!host) continue
      const distance = Math.abs(host.getBoundingClientRect().top - containerTop)
      if (distance < bestDistance) {
        bestDistance = distance
        bestIndex = index
      }
    }
    setNavState((prev) => (prev.data === data && prev.currentSlide === bestIndex ? prev : { data, currentSlide: bestIndex, zoomIndex }))
  }, [activeState.slideCount, data, zoomIndex])

  if (activeState.error) return <div className="p-6 text-sm text-destructive">{activeState.error}</div>
  if (!activeState.viewer || !activeState.enqueueRender) {
    return (
      <div className="flex h-full items-center justify-center text-sm">
        <RefreshCw className="mr-2 size-4 animate-spin" />
        {t('workspaceDocumentLoading')}
      </div>
    )
  }
  if (activeState.slideCount === 0) {
    return <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">{t('workspaceSlideEmpty')}</div>
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-auto px-4 py-5">
        <div className="mx-auto flex max-w-[72rem] flex-col gap-5">
          {Array.from({ length: activeState.slideCount }, (_, index) => (
            <PptxSlide
              key={`${activeState.docId}-${index}`}
              viewer={activeState.viewer!}
              enqueueRender={activeState.enqueueRender!}
              slideIndex={index}
              totalSlides={activeState.slideCount}
              aspectRatio={activeState.aspectRatio}
              zoom={zoom}
              registerHost={registerHost}
            />
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[color-mix(in_oklab,var(--border)_42%,transparent)] px-3 py-2 text-xs">
        <div className="min-w-0 truncate text-muted-foreground">
          {t('workspaceSlideCount', { count: activeState.slideCount })}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={zoomIndex <= 0}
              onClick={() => setNavState({ data, currentSlide, zoomIndex: Math.max(0, zoomIndex - 1) })}
              aria-label={t('workspaceSlideZoomOut')}
              title={t('workspaceSlideZoomOut')}
            >
              <ZoomOut className="size-4" />
            </Button>
            <button
              type="button"
              className="min-w-12 rounded-md px-1.5 py-1 text-center font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => setNavState({ data, currentSlide, zoomIndex: DEFAULT_ZOOM_INDEX })}
              aria-label={t('workspaceSlideZoomReset')}
              title={t('workspaceSlideZoomReset')}
            >
              {Math.round(zoom * 100)}%
            </button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={zoomIndex >= SLIDE_ZOOM_STEPS.length - 1}
              onClick={() => setNavState({ data, currentSlide, zoomIndex: Math.min(SLIDE_ZOOM_STEPS.length - 1, zoomIndex + 1) })}
              aria-label={t('workspaceSlideZoomIn')}
              title={t('workspaceSlideZoomIn')}
            >
              <ZoomIn className="size-4" />
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={currentSlide <= 0}
              onClick={() => jumpToSlide(currentSlide - 1)}
              aria-label={t('workspacePreviousPage')}
              title={t('workspacePreviousPage')}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-14 text-center font-mono">{currentSlide + 1} / {activeState.slideCount}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={currentSlide + 1 >= activeState.slideCount}
              onClick={() => jumpToSlide(currentSlide + 1)}
              aria-label={t('workspaceNextPage')}
              title={t('workspaceNextPage')}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
