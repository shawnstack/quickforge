import { useCallback, useMemo, useRef } from 'react'
import type { ChatDecorateMode } from '../panel-decoration/decorate-scheduler'
import type { createScrollSync } from '../scroll-sync'
import type { TurnSummaryHandoffController } from '../panel-wiring/turn-summary-handoff'
import type { SurfaceSendHooks } from './types'

/**
 * 集中管理面板宿主运行时使用的非渲染 refs 及触发装饰回调。
 */
export function useHostRuntimeRefs() {
  const surfaceSendHooksRef = useRef<SurfaceSendHooks | null>(null)
  const artifactsSignatureRef = useRef('')
  const artifactsInputKeyRef = useRef('')
  const turnSummaryControllerRef = useRef<TurnSummaryHandoffController | null>(null)
  const decorateFnRef = useRef<(() => void) | null>(null)
  const restoreSideChatDraftRef = useRef<(() => void) | null>(null)
  const scrollSyncRef = useRef<ReturnType<typeof createScrollSync> | null>(null)
  const scheduleDecorateRef = useRef<((mode?: ChatDecorateMode) => void) | null>(null)
  const decorateInFlightRef = useRef(false)

  const requestSurfaceDecorate = useCallback(() => scheduleDecorateRef.current?.(), [])
  const requestSurfaceDecorateNow = useCallback(() => {
    const decorateNow = decorateFnRef.current
    if (!decorateNow || decorateInFlightRef.current) {
      scheduleDecorateRef.current?.()
      return
    }
    decorateNow()
  }, [])
  const refreshTurnSummary = useCallback(() => {
    turnSummaryControllerRef.current?.refresh()
  }, [])
  const confirmTurnSummary = useCallback(() => {
    void turnSummaryControllerRef.current?.confirm()
  }, [])
  const snoozeTurnSummary = useCallback(() => {
    turnSummaryControllerRef.current?.snooze()
  }, [])
  const runDecorateAndRestoreSideChat = useCallback((sideChatMode: boolean) => {
    decorateFnRef.current?.()
    if (sideChatMode) restoreSideChatDraftRef.current?.()
  }, [])
  const setScrollSync = useCallback((next: ReturnType<typeof createScrollSync> | null) => {
    scrollSyncRef.current = next
  }, [])
  const getInternalRefs = useCallback(() => ({
    surfaceSendHooksRef,
    artifactsSignatureRef,
    artifactsInputKeyRef,
    turnSummaryControllerRef,
    decorateFnRef,
    restoreSideChatDraftRef,
    scrollSyncRef,
    scheduleDecorateRef,
    decorateInFlightRef,
  }), [])

  return useMemo(() => ({
    decorateFnRef,
    scheduleDecorateRef,
    surfaceSendHooksRef,
    requestSurfaceDecorate,
    requestSurfaceDecorateNow,
    refreshTurnSummary,
    confirmTurnSummary,
    snoozeTurnSummary,
    runDecorateAndRestoreSideChat,
    setScrollSync,
    getInternalRefs,
  }), [
    requestSurfaceDecorate,
    requestSurfaceDecorateNow,
    refreshTurnSummary,
    confirmTurnSummary,
    snoozeTurnSummary,
    runDecorateAndRestoreSideChat,
    setScrollSync,
    getInternalRefs,
  ])
}

export type HostRuntimeRefs = ReturnType<typeof useHostRuntimeRefs>
