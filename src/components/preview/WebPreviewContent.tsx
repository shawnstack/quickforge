import { Globe, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { AgentBrowserSnapshotStage } from '@/components/preview/AgentBrowserSnapshotStage'
import { BrowserActionHistoryPanel } from '@/components/preview/BrowserActionHistoryPanel'
import { PreviewErrorState } from '@/components/preview/PreviewErrorState'
import { LiveBrowserViewport } from '@/components/preview/LiveBrowserViewport'
import { WebPreviewToolbar } from '@/components/preview/WebPreviewToolbar'
import { classifyPreviewIssue, workspacePreviewCheckUrl, type PreviewIssue } from '@/components/preview/preview-error'
import { useAgentBrowserHistory } from '@/components/preview/useAgentBrowserHistory'
import {
  buildImagePreviewSrc,
  clampImageZoom,
  computeFitZoomPercent,
  FRAME_ZOOM_MAX,
  FRAME_ZOOM_MIN,
  FRAME_ZOOM_STEP,
  IMAGE_ZOOM_STEP,
  isAgentBrowserSessionId,
  isImageContentType,
  isImagePreviewPath,
  normalizePreviewUrl,
} from '@/components/preview/web-preview-utils'
import { useLiveBrowserSession, type BrowserRenderMode } from '@/components/preview/useLiveBrowserSession'
import { artifactFileName, inferArtifactKind, isBrowserPreviewablePath } from '@/components/workspace/artifact-preview-utils'

type WebPreviewContentProps = {
  browserSessionId?: string
  url: string
  onUrlChange: (url: string) => void
  projectId?: string
  externalReloadToken?: number
}

/** 右侧统一浏览器面板：网页默认走全栈实时 CDP 视窗，工作区文件/图片与降级态回退现有 DOM/iframe 预览。 */
export function WebPreviewContent({ browserSessionId = 'user-browser', url, onUrlChange, projectId, externalReloadToken = 0 }: WebPreviewContentProps) {
  const normalized = useMemo(() => normalizePreviewUrl(url, projectId), [projectId, url])
  const [draftState, setDraftState] = useState({ sourceUrl: url, value: normalized.displayUrl, edited: false })
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renderMode, setRenderMode] = useState<BrowserRenderMode>('auto')
  const [zoomState, setZoomState] = useState<{ key: string; mode: 'fit' | 'manual'; zoom: number }>({
    key: '',
    mode: 'fit',
    zoom: 100,
  })
  const [previewCheck, setPreviewCheck] = useState<{ key: string; issue: PreviewIssue | null; contentType?: string } | null>(null)
  const [imageLoadState, setImageLoadState] = useState<{ key: string; naturalWidth: number; naturalHeight: number; failed: boolean } | null>(null)
  const [historyOpenPreference, setHistoryOpenPreference] = useState<boolean | null>(null)
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null)

  const menuRef = useRef<HTMLDivElement | null>(null)
  const urlInputRef = useRef<HTMLInputElement | null>(null)
  const previewFrameRef = useRef<HTMLIFrameElement | null>(null)
  const imageViewportRef = useRef<HTMLDivElement | null>(null)
  const inputFocusedRef = useRef(false)

  const previewUrl = normalized.url
  const isWorkspacePreview = previewUrl.startsWith('/api/workspace/preview/')
  const workspacePreviewPath = isWorkspacePreview ? normalized.displayUrl : ''
  const unsupportedPreviewIssue = useMemo(() => (
    workspacePreviewPath && !isBrowserPreviewablePath(workspacePreviewPath)
      ? classifyPreviewIssue({
          status: 415,
          code: 'PREVIEW_UNSUPPORTED_TYPE',
          path: workspacePreviewPath,
          error: 'Unsupported preview file type',
        })
      : null
  ), [workspacePreviewPath])
  const previewInstanceKey = `${previewUrl}:${reloadToken}:${externalReloadToken}`
  const previewCheckKey = isWorkspacePreview ? previewInstanceKey : ''
  const previewIssue = previewCheck?.key === previewCheckKey ? previewCheck.issue : null
  const checkedContentType = previewCheck?.key === previewCheckKey ? previewCheck.contentType : undefined
  const isImagePreview = isWorkspacePreview
    ? (isImageContentType(checkedContentType) || inferArtifactKind(workspacePreviewPath) === 'image')
    : isImagePreviewPath(previewUrl)
  const isAgentBrowser = isAgentBrowserSessionId(browserSessionId)
  const liveEligible = !isWorkspacePreview && !isImagePreview

  const history = useAgentBrowserHistory({
    browserSessionId,
    enabled: isAgentBrowser,
  })

  const live = useLiveBrowserSession({
    browserSessionId,
    enabled: liveEligible && renderMode !== 'iframe',
    previewUrl,
    url,
    externalReloadToken,
    isEditingAddress: () => inputFocusedRef.current || (typeof document !== 'undefined' && document.activeElement === urlInputRef.current),
    onSyncedUrl: (nextUrl) => {
      setDraftState({ sourceUrl: nextUrl, value: nextUrl, edited: false })
      onUrlChange(nextUrl)
    },
    onHistoryAction: history.handleLiveHistoryAction,
    onHistoryState: history.handleLiveHistoryState,
    onHistoryCleared: () => {
      setSelectedActionId(null)
      history.handleLiveHistoryCleared()
    },
  })

  const liveAvailable = live.liveState ? live.liveState.available : true
  const useLiveBrowser = liveEligible && (renderMode === 'live' || (renderMode === 'auto' && liveAvailable))

  const activeImageLoad = imageLoadState?.key === previewInstanceKey ? imageLoadState : null
  const activeZoomState = zoomState.key === previewUrl
    ? zoomState
    : { key: previewUrl, mode: 'fit' as const, zoom: 100 }
  const imageZoomMode = activeZoomState.mode
  const zoom = useLiveBrowser ? (live.liveState?.zoom ?? activeZoomState.zoom) : activeZoomState.zoom
  const imageLoadIssue = useMemo(() => (
    isImagePreview && activeImageLoad?.failed
      ? classifyPreviewIssue({
          code: 'PREVIEW_SERVICE_FAILED',
          path: workspacePreviewPath || previewUrl,
          error: 'Failed to load image preview',
        })
      : null
  ), [activeImageLoad?.failed, isImagePreview, previewUrl, workspacePreviewPath])
  const activePreviewIssue = unsupportedPreviewIssue ?? previewIssue ?? imageLoadIssue
  const checkingPreview = isWorkspacePreview && !unsupportedPreviewIssue && previewCheck?.key !== previewCheckKey
  const workspacePreviewReady = !isWorkspacePreview || (previewCheck?.key === previewCheckKey && !previewCheck.issue)
  const imageSrc = useMemo(
    () => buildImagePreviewSrc(previewUrl, reloadToken, externalReloadToken),
    [externalReloadToken, previewUrl, reloadToken],
  )
  const imageAlt = workspacePreviewPath ? artifactFileName(workspacePreviewPath) : t('imagePreview')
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
  const iframeSandbox = isWorkspacePreview
    ? 'allow-scripts allow-same-origin allow-forms'
    : 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals allow-pointer-lock'
  const persistedLastUrl = isAgentBrowser ? (history.state?.lastUrl || '') : ''
  const draftUrl = draftState.sourceUrl === url && draftState.edited
    ? draftState.value
    : (normalized.displayUrl || persistedLastUrl)

  useEffect(() => {
    if (!menuOpen) return
    function handlePointerDown(event: PointerEvent) {
      if (menuRef.current?.contains(event.target as Node)) return
      setMenuOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [menuOpen])

  useEffect(() => {
    if (!isWorkspacePreview || !workspacePreviewPath || unsupportedPreviewIssue) return
    const controller = new AbortController()
    void fetch(workspacePreviewCheckUrl(previewUrl), { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return
        const payload = await response.json().catch(() => null)
        if (controller.signal.aborted) return
        if (response.ok) {
          const contentType = typeof payload?.contentType === 'string' ? payload.contentType : undefined
          setPreviewCheck({ key: previewCheckKey, issue: null, contentType })
          return
        }
        setPreviewCheck({
          key: previewCheckKey,
          issue: classifyPreviewIssue({
            status: response.status,
            code: typeof payload?.code === 'string' ? payload.code : undefined,
            path: typeof payload?.path === 'string' ? payload.path : workspacePreviewPath,
            error: typeof payload?.error === 'string' ? payload.error : `${response.status} ${response.statusText}`.trim(),
          }),
        })
      })
      .catch((fetchError) => {
        if (controller.signal.aborted) return
        setPreviewCheck({
          key: previewCheckKey,
          issue: classifyPreviewIssue({
            code: 'PREVIEW_SERVICE_FAILED',
            path: workspacePreviewPath,
            error: fetchError instanceof Error ? fetchError.message : String(fetchError),
          }),
        })
      })
    return () => controller.abort()
  }, [isWorkspacePreview, previewCheckKey, previewUrl, unsupportedPreviewIssue, workspacePreviewPath])

  function stepImageZoom(direction: -1 | 1) {
    const baseZoom = imageZoomMode === 'fit'
      ? computeFitZoomPercent(imageViewportRef.current, activeImageLoad?.naturalWidth ?? 0, activeImageLoad?.naturalHeight ?? 0)
      : zoom
    const snapped = direction > 0
      ? (Math.floor(baseZoom / IMAGE_ZOOM_STEP) + 1) * IMAGE_ZOOM_STEP
      : (Math.ceil(baseZoom / IMAGE_ZOOM_STEP) - 1) * IMAGE_ZOOM_STEP
    setZoomState({ key: previewUrl, mode: 'manual', zoom: clampImageZoom(snapped) })
  }

  function stepFrameZoom(direction: -1 | 1) {
    const nextZoom = Math.max(FRAME_ZOOM_MIN, Math.min(FRAME_ZOOM_MAX, zoom + direction * FRAME_ZOOM_STEP))
    setZoomState({ key: previewUrl, mode: 'manual', zoom: nextZoom })
    if (useLiveBrowser) live.setZoom(nextZoom)
  }

  function resetFrameZoom() {
    setZoomState({ key: previewUrl, mode: 'manual', zoom: 100 })
    if (useLiveBrowser) live.setZoom(100)
  }

  function setImageFitMode() {
    setZoomState({ key: previewUrl, mode: 'fit', zoom: 100 })
  }

  function setImageActualSize() {
    setZoomState({ key: previewUrl, mode: 'manual', zoom: 100 })
  }

  function toggleImageFitMode() {
    setZoomState({ key: previewUrl, mode: imageZoomMode === 'fit' ? 'manual' : 'fit', zoom: 100 })
  }

  function goBack() {
    if (useLiveBrowser) {
      live.goBack()
      return
    }
    try {
      previewFrameRef.current?.contentWindow?.history.back()
    } catch {
      return
    }
  }

  function applyUrl(nextUrl = draftUrl) {
    const result = normalizePreviewUrl(nextUrl, projectId)
    if (result.error) {
      setError(result.error)
      return
    }
    setError('')
    setSelectedActionId(null)
    setDraftState({ sourceUrl: result.displayUrl, value: result.displayUrl, edited: false })
    onUrlChange(result.displayUrl)

    const targetIsWorkspace = result.url.startsWith('/api/workspace/preview/')
    const targetIsImage = targetIsWorkspace
      ? inferArtifactKind(result.displayUrl) === 'image'
      : isImagePreviewPath(result.url)

    if (!targetIsWorkspace && !targetIsImage && useLiveBrowser && result.url) {
      live.submitLiveUrl(result.url)
      return
    }
    if (result.url) setReloadToken((value) => value + 1)
  }

  function refreshPreview() {
    if (useLiveBrowser) {
      if (live.liveState?.isLoading) {
        live.stop()
        return
      }
      if (isAgentBrowser && !live.liveState?.running && (persistedLastUrl || previewUrl)) {
        applyUrl(persistedLastUrl || previewUrl)
        return
      }
      if (!previewUrl && !live.liveState?.url) return
      live.reload()
      return
    }
    if (!previewUrl) return
    setReloadToken((value) => value + 1)
  }

  function openInBrowser() {
    const targetUrl = useLiveBrowser ? (live.liveState?.url || previewUrl || persistedLastUrl) : previewUrl
    if (!targetUrl) return
    window.open(targetUrl, '_blank', 'noopener,noreferrer')
  }

  const effectiveActiveUrl = useLiveBrowser ? (live.liveState?.url || previewUrl || persistedLastUrl) : previewUrl
  const selectedAction = useMemo(
    () => (selectedActionId ? history.actions.find((item) => item.id === selectedActionId) ?? null : null),
    [history.actions, selectedActionId],
  )
  const isLiveRunning = Boolean(live.liveState?.running || live.liveState?.isLoading || live.liveState?.activeAction || live.latestFrame)
  const hasPersistedSnapshot = Boolean(
    history.state && (history.state.lastUrl || history.state.lastScreenshotUrl || history.state.stepCount > 0),
  )
  const hasManualDormantUrl = Boolean(previewUrl && !hasPersistedSnapshot)
  const isDormantSnapshot = Boolean(
    isAgentBrowser
    && useLiveBrowser
    && live.liveState
    && !isLiveRunning
    && (hasPersistedSnapshot || (live.connectionStatus === 'open' && history.loaded && hasManualDormantUrl)),
  )
  const isAgentEmptyState = Boolean(
    isAgentBrowser
    && useLiveBrowser
    && live.connectionStatus === 'open'
    && live.liveState
    && !isLiveRunning
    && history.loaded
    && !hasPersistedSnapshot
    && !previewUrl,
  )
  const showSnapshotStage = Boolean(isAgentBrowser && useLiveBrowser && (selectedAction || isDormantSnapshot))
  const showLiveViewport = useLiveBrowser && !showSnapshotStage && !isAgentEmptyState && Boolean(
    previewUrl
    || live.liveState?.url
    || live.liveState?.running
    || live.liveState?.isLoading
    || live.liveState?.activeAction
    || isAgentBrowser,
  )
  const historyPanelOpen = history.active && (
    historyOpenPreference !== null
      ? historyOpenPreference
      : (isDormantSnapshot && history.totalActions > 0)
  )
  const showHistoryButton = history.active && (history.totalActions > 0 || historyPanelOpen)
  const fallbackNotice = liveEligible && renderMode === 'auto' && live.liveState && !live.liveState.available
    ? (live.liveState.unavailableReason || t('liveBrowserFallbackHint'))
    : ''
  const visibleError = error || (useLiveBrowser ? live.streamError : '')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WebPreviewToolbar
        useLiveBrowser={useLiveBrowser}
        isAgentBrowser={isAgentBrowser}
        isImagePreview={isImagePreview}
        canGoBack={useLiveBrowser ? Boolean(live.liveState?.canGoBack) : Boolean(previewUrl && !isImagePreview)}
        canGoForward={Boolean(live.liveState?.canGoForward)}
        isLoading={Boolean(live.liveState?.isLoading)}
        effectiveActiveUrl={effectiveActiveUrl}
        draftUrl={draftUrl}
        urlInputRef={urlInputRef}
        menuRef={menuRef}
        menuOpen={menuOpen}
        imageZoomMode={imageZoomMode}
        zoom={zoom}
        naturalSize={hasNaturalSize && activeImageLoad ? { width: activeImageLoad.naturalWidth, height: activeImageLoad.naturalHeight } : null}
        liveEligible={liveEligible}
        liveAvailable={liveAvailable}
        historyActive={showHistoryButton}
        historyPanelOpen={historyPanelOpen}
        historyTotalActions={history.totalActions}
        visibleError={visibleError}
        fallbackNotice={fallbackNotice}
        onSubmitUrl={() => applyUrl()}
        onGoBack={goBack}
        onGoForward={live.goForward}
        onRefresh={refreshPreview}
        onInputFocus={() => { inputFocusedRef.current = true }}
        onInputBlur={() => { inputFocusedRef.current = false }}
        onDraftChange={(value) => {
          setDraftState({ sourceUrl: url, value, edited: true })
          if (error) setError('')
        }}
        onToggleHistory={() => setHistoryOpenPreference((prev) => !(prev !== null ? prev : historyPanelOpen))}
        onOpenInBrowser={openInBrowser}
        onToggleMenu={() => setMenuOpen((value) => !value)}
        onCloseMenu={() => setMenuOpen(false)}
        onStepZoom={(direction) => (isImagePreview ? stepImageZoom(direction) : stepFrameZoom(direction))}
        onResetOrFitZoom={() => (isImagePreview ? setImageFitMode() : resetFrameZoom())}
        onSetImageFitMode={setImageFitMode}
        onSetImageActualSize={setImageActualSize}
        onSelectRenderMode={setRenderMode}
      />

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1">
          {activePreviewIssue ? (
            <PreviewErrorState issue={activePreviewIssue} onRetry={refreshPreview} />
          ) : checkingPreview ? (
            <div className="flex h-full items-center justify-center text-sm">
              <RefreshCw className="mr-2 size-4 animate-spin" />
              {t('previewChecking')}
            </div>
          ) : showSnapshotStage ? (
            <AgentBrowserSnapshotStage
              selectedAction={selectedAction}
              persistedState={history.state}
              fallbackUrl={previewUrl}
              isLiveRunning={isLiveRunning}
              onReturnToLive={() => setSelectedActionId(null)}
              onResumeUrl={(targetUrl) => applyUrl(targetUrl)}
            />
          ) : isAgentEmptyState ? (
            <div data-browser-agent-empty="true" className="flex h-full flex-col items-center justify-center px-8 text-center">
              <Globe className="size-12 stroke-[1.5] text-muted-foreground/60" />
              <div className="mt-4 text-base font-medium text-foreground">{t('liveBrowserAgentEmptyTitle')}</div>
              <div className="mt-2 max-w-xs text-xs leading-5 text-muted-foreground">{t('liveBrowserAgentEmptyDescription')}</div>
            </div>
          ) : showLiveViewport ? (
            <LiveBrowserViewport
              isAgentBrowser={isAgentBrowser}
              state={live.liveState}
              connectionStatus={live.connectionStatus}
              latestFrame={live.latestFrame}
              latestHighlight={live.latestHighlight}
              onViewportChange={live.setViewport}
              onMouse={live.sendMouse}
              onWheel={live.sendWheel}
              onKey={live.sendKey}
              onInsertText={live.insertText}
            />
          ) : previewUrl && workspacePreviewReady ? (
          isImagePreview ? (
            <div
              ref={imageViewportRef}
              data-preview-mode={imageZoomMode === 'fit' ? 'image-fit' : 'image-manual'}
              className={imageZoomMode === 'fit'
                ? 'flex h-full w-full items-center justify-center overflow-hidden bg-background p-4'
                : 'h-full w-full overflow-auto bg-background'}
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
                    setImageLoadState({
                      key: previewInstanceKey,
                      naturalWidth: target.naturalWidth,
                      naturalHeight: target.naturalHeight,
                      failed: false,
                    })
                  }}
                  onError={() => {
                    setImageLoadState({
                      key: previewInstanceKey,
                      naturalWidth: 0,
                      naturalHeight: 0,
                      failed: true,
                    })
                  }}
                  onClick={toggleImageFitMode}
                  className={imageZoomMode === 'fit'
                    ? 'max-h-full max-w-full cursor-zoom-in select-none object-contain'
                    : 'm-auto shrink-0 cursor-zoom-out select-none'}
                  style={imageZoomMode === 'fit' ? undefined : manualImageStyle}
                />
              </div>
            </div>
          ) : (
            <div className="h-full w-full overflow-auto bg-background">
              <iframe
                ref={previewFrameRef}
                key={previewInstanceKey}
                title={t('webPreview')}
                src={previewUrl}
                sandbox={iframeSandbox}
                className="origin-top-left border-0 bg-background"
                style={{ width: `${10000 / zoom}%`, height: `${10000 / zoom}%`, transform: `scale(${zoom / 100})` }}
              />
            </div>
          )
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <Globe className="size-20 stroke-[1.55]" />
            <div className="mt-8 text-xl font-semibold tracking-tight">{t('noPreviewUrlTitle')}</div>
            <div className="mt-4 max-w-xs text-base leading-6">{t('noPreviewUrlDescription')}</div>
          </div>
        )}
        </div>
        {historyPanelOpen ? (
          <BrowserActionHistoryPanel
            actions={history.actions}
            totalActions={history.totalActions}
            hasMore={history.hasMore}
            loading={history.loading}
            loadingMore={history.loadingMore}
            clearing={history.clearing}
            selectedActionId={selectedActionId}
            onSelectAction={(action) => setSelectedActionId(action ? action.id : null)}
            onOpenUrl={(targetUrl) => applyUrl(targetUrl)}
            onLoadMore={() => { void history.loadMore() }}
            onClear={() => {
              setSelectedActionId(null)
              void history.clearHistory()
            }}
            onClose={() => {
              setSelectedActionId(null)
              setHistoryOpenPreference(false)
            }}
          />
        ) : null}
      </div>
    </div>
  )
}
