import { useCallback, useEffect, useRef, useState } from 'react'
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

type UseLiveBrowserSessionOptions = {
  browserSessionId?: string
  enabled: boolean
  previewUrl: string
  url: string
  externalReloadToken: number
  isEditingAddress: () => boolean
  onSyncedUrl: (nextUrl: string) => void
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
}: UseLiveBrowserSessionOptions) {
  const [liveState, setLiveState] = useState<LiveBrowserState | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<BrowserStreamConnectionStatus>('idle')
  const [latestFrame, setLatestFrame] = useState<LiveBrowserFrame | null>(null)
  const [latestHighlight, setLatestHighlight] = useState<LiveBrowserHighlight | null>(null)
  const [streamError, setStreamError] = useState('')

  const clientRef = useRef<BrowserStreamClient | null>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSyncedLiveUrlRef = useRef('')
  const pendingSubmittedUrlRef = useRef<string | null>(null)
  const prevExternalReloadRef = useRef(externalReloadToken)
  const isEditingAddressRef = useRef(isEditingAddress)
  const onSyncedUrlRef = useRef(onSyncedUrl)
  const urlRef = useRef(url)

  useEffect(() => {
    isEditingAddressRef.current = isEditingAddress
    onSyncedUrlRef.current = onSyncedUrl
    urlRef.current = url
  }, [isEditingAddress, onSyncedUrl, url])

  useEffect(() => {
    lastSyncedLiveUrlRef.current = ''
    pendingSubmittedUrlRef.current = null
    if (!enabled) {
      clientRef.current?.disconnect()
      clientRef.current = null
      return undefined
    }

    const nextClient = createBrowserStreamClient({
       browserSessionId,
onState(nextState) {
        setLiveState(nextState)
        setStreamError(nextState.error || '')

        const incomingUrl = nextState.url || ''
        if (!incomingUrl) return
        if (pendingSubmittedUrlRef.current) {
          if (incomingUrl === pendingSubmittedUrlRef.current) {
            pendingSubmittedUrlRef.current = null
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
      onError(message) {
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
    if (!enabled || !previewUrl) return
    if (previewUrl === lastSyncedLiveUrlRef.current) return
    if (liveState?.url === previewUrl) {
      lastSyncedLiveUrlRef.current = previewUrl
      return
    }
    const current = clientRef.current
    if (!current) return
    pendingSubmittedUrlRef.current = previewUrl
    lastSyncedLiveUrlRef.current = previewUrl
    current.navigate(previewUrl)
  }, [enabled, liveState?.url, previewUrl])

  useEffect(() => {
    if (externalReloadToken === prevExternalReloadRef.current) return
    prevExternalReloadRef.current = externalReloadToken
    if (enabled && (previewUrl || liveState?.url)) {
      clientRef.current?.reload()
    }
  }, [enabled, externalReloadToken, liveState?.url, previewUrl])

  const submitLiveUrl = useCallback((targetUrl: string) => {
    setStreamError('')
    pendingSubmittedUrlRef.current = targetUrl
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
