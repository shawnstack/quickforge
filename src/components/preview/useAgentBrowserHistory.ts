import { useCallback, useEffect, useRef, useState } from 'react'
import {
  clearBrowserHistory,
  extractMainAgentBrowserSessionId,
  fetchBrowserHistory,
  mergeBrowserActions,
  pickNewerBrowserState,
  type PersistedBrowserAction,
  type PersistedBrowserState,
} from '@/lib/browser-history-client'

const PAGE_SIZE = 80

type HistoryStoreState = {
  browserSessionId: string
  state: PersistedBrowserState | null
  actions: PersistedBrowserAction[]
  totalActions: number
  hasMore: boolean
  loading: boolean
  loadingMore: boolean
  clearing: boolean
  loaded: boolean
}

function emptyHistoryState(browserSessionId: string, loading: boolean): HistoryStoreState {
  return {
    browserSessionId,
    state: null,
    actions: [],
    totalActions: 0,
    hasMore: false,
    loading,
    loadingMore: false,
    clearing: false,
    loaded: false,
  }
}

function baseForSession(prev: HistoryStoreState, browserSessionId: string, loading = false): HistoryStoreState {
  return prev.browserSessionId === browserSessionId ? prev : emptyHistoryState(browserSessionId, loading)
}

/** 管理主会话 AI 浏览器的持久化状态与操作轨迹，兼顾异步拉取防覆盖与实时推送无损合并。 */
export function useAgentBrowserHistory({
  browserSessionId,
  enabled,
}: {
  browserSessionId: string
  enabled: boolean
}) {
  const mainSessionId = enabled ? extractMainAgentBrowserSessionId(browserSessionId) : null
  const active = Boolean(mainSessionId)
  const [store, setStore] = useState<HistoryStoreState>(() => emptyHistoryState(browserSessionId, active))
  const generationRef = useRef(0)
  const browserSessionIdRef = useRef(browserSessionId)

  useEffect(() => {
    browserSessionIdRef.current = browserSessionId
    generationRef.current += 1
    const generation = generationRef.current
    if (!active) return undefined

    const controller = new AbortController()
    void fetchBrowserHistory(browserSessionId, { limit: PAGE_SIZE, offset: 0, signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted || generationRef.current !== generation) return
        if (!payload) {
          setStore((prev) => ({ ...baseForSession(prev, browserSessionId, false), loading: false, loaded: true }))
          return
        }
        setStore((prev) => {
          const base = baseForSession(prev, browserSessionId, false)
          const mergedActions = mergeBrowserActions(base.actions, payload.actions)
          const mergedState = pickNewerBrowserState(base.state, payload.state)
          const totalActions = Math.max(payload.totalActions, mergedActions.length)
          return {
            ...base,
            state: mergedState,
            actions: mergedActions,
            totalActions,
            hasMore: payload.hasMore && mergedActions.length < totalActions,
            loading: false,
            loaded: true,
          }
        })
      })
      .catch(() => {
        if (controller.signal.aborted || generationRef.current !== generation) return
        setStore((prev) => ({ ...baseForSession(prev, browserSessionId, false), loading: false, loaded: true }))
      })

    return () => {
      controller.abort()
    }
  }, [active, browserSessionId])

  const handleLiveHistoryAction = useCallback((payload: { state: PersistedBrowserState | null; action: PersistedBrowserAction | null }) => {
    const currentId = browserSessionIdRef.current
    setStore((prev) => {
      const base = baseForSession(prev, currentId, false)
      const nextActions = payload.action
        ? mergeBrowserActions(base.actions, [payload.action])
        : base.actions
      const nextState = pickNewerBrowserState(base.state, payload.state)
      const nextTotal = Math.max(
        base.totalActions + (payload.action && !base.actions.some((item) => item.id === payload.action?.id) ? 1 : 0),
        nextActions.length,
        nextState?.stepCount ?? 0,
      )
      return {
        ...base,
        state: nextState,
        actions: nextActions,
        totalActions: nextTotal,
        loaded: true,
      }
    })
  }, [])

  const handleLiveHistoryState = useCallback((nextHistoryState: PersistedBrowserState | null) => {
    const currentId = browserSessionIdRef.current
    setStore((prev) => {
      const base = baseForSession(prev, currentId, false)
      return {
        ...base,
        state: pickNewerBrowserState(base.state, nextHistoryState),
        loaded: true,
      }
    })
  }, [])

  const handleLiveHistoryCleared = useCallback(() => {
    const currentId = browserSessionIdRef.current
    generationRef.current += 1
    setStore({
      ...emptyHistoryState(currentId, false),
      loaded: true,
    })
  }, [])

  const visibleStore = store.browserSessionId === browserSessionId
    ? store
    : emptyHistoryState(browserSessionId, active)

  const loadMore = useCallback(async () => {
    if (!active || visibleStore.loadingMore || !visibleStore.hasMore) return
    const targetSessionId = browserSessionId
    const generation = generationRef.current
    const offset = visibleStore.actions.length
    setStore((prev) => ({ ...baseForSession(prev, targetSessionId, false), loadingMore: true }))
    try {
      const payload = await fetchBrowserHistory(targetSessionId, { limit: PAGE_SIZE, offset })
      if (generationRef.current !== generation) return
      setStore((prev) => {
        const base = baseForSession(prev, targetSessionId, false)
        if (!payload) return { ...base, loadingMore: false }
        const mergedActions = mergeBrowserActions(base.actions, payload.actions)
        const totalActions = Math.max(payload.totalActions, mergedActions.length)
        return {
          ...base,
          state: pickNewerBrowserState(base.state, payload.state),
          actions: mergedActions,
          totalActions,
          hasMore: payload.hasMore && mergedActions.length < totalActions,
          loadingMore: false,
        }
      })
    } catch {
      if (generationRef.current !== generation) return
      setStore((prev) => ({ ...baseForSession(prev, targetSessionId, false), loadingMore: false }))
    }
  }, [active, browserSessionId, visibleStore.actions.length, visibleStore.hasMore, visibleStore.loadingMore])

  const clearHistory = useCallback(async () => {
    if (!active || visibleStore.clearing) return false
    const targetSessionId = browserSessionId
    generationRef.current += 1
    const generation = generationRef.current
    setStore((prev) => ({ ...baseForSession(prev, targetSessionId, false), clearing: true }))
    try {
      const ok = await clearBrowserHistory(targetSessionId)
      if (generationRef.current !== generation) return ok
      if (ok) {
        setStore({
          ...emptyHistoryState(targetSessionId, false),
          loaded: true,
        })
      } else {
        setStore((prev) => ({ ...baseForSession(prev, targetSessionId, false), clearing: false }))
      }
      return ok
    } catch {
      if (generationRef.current !== generation) return false
      setStore((prev) => ({ ...baseForSession(prev, targetSessionId, false), clearing: false }))
      return false
    }
  }, [active, browserSessionId, visibleStore.clearing])

  return {
    active,
    state: visibleStore.state,
    actions: visibleStore.actions,
    totalActions: visibleStore.totalActions,
    hasMore: visibleStore.hasMore,
    loading: visibleStore.loading,
    loadingMore: visibleStore.loadingMore,
    clearing: visibleStore.clearing,
    loaded: visibleStore.loaded,
    handleLiveHistoryAction,
    handleLiveHistoryState,
    handleLiveHistoryCleared,
    loadMore,
    clearHistory,
  }
}
