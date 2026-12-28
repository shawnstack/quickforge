import { useCallback, useEffect, useRef, useState } from 'react'
import { isAgentBrowserSessionId } from '@/components/preview/web-preview-utils'
import type { PersistedBrowserAction, PersistedBrowserState } from '@/lib/browser-history-client'
import {
  createBrowserStreamClient,
  type BrowserStreamClient,
  type BrowserStreamConnectionStatus,
  type LiveBrowserFrame,
  type LiveBrowserHighlight,
  type LiveBrowserState,
} from '@/lib/browser-stream-client'

const HIGHLIGHT_TTL_MS = 550

export type BrowserRenderMode = 'auto' | 'live' | 'iframe'

type PendingNavigation = {
  targetUrl: string
  previousUrl: string
  baselineGeneration: number
  sawLoading: boolean
}

type UseLiveBrowserSessionOptions = {
  browserSessionId?: string
  enabled: boolean
  previewUrl: string
  url: string
  externalReloadToken: number
  isEditingAddress: () => boolean
  onSyncedUrl: (nextUrl: string) => void
  onHistoryAction?: (payload: { state: PersistedBrowserState | null; action: PersistedBrowserAction | null }) => void
  onHistoryState?: (state: PersistedBrowserState | null) => void
  onHistoryCleared?: () => void
}

/** 管理右侧实时 CDP 浏览器的 WebSocket 生命周期、状态同步与防回环/防覆盖守卫。 */
export function useLiveBrowserSession({
  browserSessionId = 'user-browser',
  enabled,
  previewUrl,
  url,
  externalReloadToken,
  isEditingAddress,
  onSyncedUrl,
  onHistoryAction,
  onHistoryState,
  onHistoryCleared,
}: UseLiveBrowserSessionOptions) {
  const [liveState, setLiveState] = useState<LiveBrowserState | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<BrowserStreamConnectionStatus>('idle')
  const [latestFrame, setLatestFrame] = useState<LiveBrowserFrame | null>(null)
  const [latestHighlight, setLatestHighlight] = useState<LiveBrowserHighlight | null>(null)
  const [streamError, setStreamError] = useState('')

  const clientRef = useRef<BrowserStreamClient | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSyncedLiveUrlRef = useRef('')
  const pendingNavigationRef = useRef<PendingNavigation | null>(null)
  const liveStateRef = useRef<LiveBrowserState | null>(null)
  const prevExternalReloadRef = useRef(externalReloadToken)
  const isEditingAddressRef = useRef(isEditingAddress)
  const onSyncedUrlRef = useRef(onSyncedUrl)
  const onHistoryActionRef = useRef(onHistoryAction)
  const onHistoryStateRef = useRef(onHistoryState)
  const onHistoryClearedRef = useRef(onHistoryCleared)
  const urlRef = useRef(url)
  const isAgentBrowser = isAgentBrowserSessionId(browserSessionId)

  useEffect(() => {
    isEditingAddressRef.current = isEditingAddress
    onSyncedUrlRef.current = onSyncedUrl
    onHistoryActionRef.current = onHistoryAction
    onHistoryStateRef.current = onHistoryState
    onHistoryClearedRef.current = onHistoryCleared
    urlRef.current = url
  }, [isEditingAddress, onHistoryAction, onHistoryCleared, onHistoryState, onSyncedUrl, url])

  useEffect(() => {
    lastSyncedLiveUrlRef.current = ''
    pendingNavigationRef.current = null
    liveStateRef.current = null
    if (!enabled) {
      clientRef.current?.disconnect()
      clientRef.current = null
      return undefined
    }

    const nextClient = createBrowserStreamClient({
      browserSessionId,
      onState(nextState) {
        liveStateRef.current = nextState
        setLiveState(nextState)
        setStreamError(nextState.error || '')

        const pending = pendingNavigationRef.current
        if (pending) {
          if (nextState.isLoading) pending.sawLoading = true
          if (nextState.error) pendingNavigationRef.current = null
        }

        const incomingUrl = nextState.url || ''
        if (!incomingUrl) return
        const activePending = pendingNavigationRef.current
        if (activePending) {
          const reachedTarget = incomingUrl === activePending.targetUrl
          const advancedGeneration = nextState.generation > activePending.baselineGeneration
          const finishedRedirect = activePending.sawLoading && !nextState.isLoading
          const drivenByAgent = Boolean(nextState.activeAction) && incomingUrl !== activePending.previousUrl
          if (reachedTarget || advancedGeneration || finishedRedirect || drivenByAgent) {
            pendingNavigationRef.current = null
          } else {
            return
          }
        }
        if (incomingUrl === lastSyncedLiveUrlRef.current) return
        lastSyncedLiveUrlRef.current = incomingUrl
        if (!isEditingAddressRef.current() && incomingUrl !== urlRef.current) {
          onSyncedUrlRef.current(incomingUrl)
        }
      },
      onFrame(frame) {
        setLatestFrame(frame)
      },
      onHighlight(highlight) {
        if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current)
        setLatestHighlight(highlight)
        highlightTimerRef.current = setTimeout(() => {
          highlightTimerRef.current = null
          setLatestHighlight(null)
        }, HIGHLIGHT_TTL_MS)
      },
      onHistoryAction(payload) {
        onHistoryActionRef.current?.(payload)
      },
      onHistoryState(nextHistoryState) {
        onHistoryStateRef.current?.(nextHistoryState)
      },
      onHistoryCleared() {
        onHistoryClearedRef.current?.()
      },
      onError(message) {
        pendingNavigationRef.current = null
        setStreamError(message)
      },
      onConnectionChange(status) {
        setConnectionStatus(status)
      },
    })
    clientRef.current = nextClient
    nextClient.connect()

    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current)
        highlightTimerRef.current = null
      }
      if (clientRef.current === nextClient) clientRef.current = null
      nextClient.disconnect()
    }
  }, [browserSessionId, enabled])

  useEffect(() => {
    if (!enabled || !previewUrl || isAgentBrowser) return
    if (previewUrl === lastSyncedLiveUrlRef.current) return
    if (liveState?.url === previewUrl) {
      lastSyncedLiveUrlRef.current = previewUrl
      return
    }
    const current = clientRef.current
    if (!current) return
    pendingNavigationRef.current = {
      targetUrl: previewUrl,
      previousUrl: liveStateRef.current?.url || urlRef.current || '',
      baselineGeneration: liveStateRef.current?.generation ?? 0,
      sawLoading: false,
    }
    lastSyncedLiveUrlRef.current = previewUrl
    current.navigate(previewUrl)
  }, [enabled, isAgentBrowser, liveState?.url, previewUrl])

  useEffect(() => {
    if (externalReloadToken === prevExternalReloadRef.current) return
    prevExternalReloadRef.current = externalReloadToken
    if (enabled && (previewUrl || liveState?.url)) {
      clientRef.current?.reload()
    }
  }, [enabled, externalReloadToken, liveState?.url, previewUrl])

  const submitLiveUrl = useCallback((targetUrl: string) => {
    setStreamError('')
    pendingNavigationRef.current = {
      targetUrl,
      previousUrl: liveStateRef.current?.url || urlRef.current || '',
      baselineGeneration: liveStateRef.current?.generation ?? 0,
      sawLoading: false,
    }
    lastSyncedLiveUrlRef.current = targetUrl
    clientRef.current?.navigate(targetUrl)
  }, [])

  const goBack = useCallback(() => {
    clientRef.current?.goBack()
  }, [])

  const goForward = useCallback(() => {
    clientRef.current?.goForward()
  }, [])

  const reload = useCallback(() => {
    clientRef.current?.reload()
  }, [])

  const stop = useCallback(() => {
    clientRef.current?.stop()
  }, [])

  const setZoom = useCallback((zoom: number) => {
    clientRef.current?.setZoom(zoom)
  }, [])

  const setViewport = useCallback((width: number, height: number, deviceScaleFactor: number) => {
    clientRef.current?.setViewport(width, height, deviceScaleFactor)
  }, [])

  const sendMouse = useCallback<BrowserStreamClient['sendMouse']>((payload) => {
    clientRef.current?.sendMouse(payload)
  }, [])

  const sendWheel = useCallback<BrowserStreamClient['sendWheel']>((payload) => {
    clientRef.current?.sendWheel(payload)
  }, [])

  const sendKey = useCallback<BrowserStreamClient['sendKey']>((payload) => {
    clientRef.current?.sendKey(payload)
  }, [])

  const insertText = useCallback((text: string) => {
    clientRef.current?.insertText(text)
  }, [])

  return {
    liveState,
    connectionStatus,
    latestFrame,
    latestHighlight,
    streamError,
    submitLiveUrl,
    goBack,
    goForward,
    reload,
    stop,
    setZoom,
    setViewport,
    sendMouse,
    sendWheel,
    sendKey,
    insertText,
  }
}
