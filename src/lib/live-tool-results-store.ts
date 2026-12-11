import { useCallback, useSyncExternalStore } from 'react'
import type { ToolResultMessage } from '@earendil-works/pi-ai'

const liveResults = new Map<string, ToolResultMessage>()
const listenersByToolCallId = new Map<string, Set<() => void>>()
const toolCallIdsBySession = new Map<string, Set<string>>()
const sessionByToolCallId = new Map<string, string>()

const NOOP_SUBSCRIBE = () => () => {}
const UNDEFINED_SNAPSHOT = () => undefined

function notify(toolCallId: string) {
  const listeners = listenersByToolCallId.get(toolCallId)
  if (!listeners) return
  for (const listener of listeners) {
    listener()
  }
}

function unlinkSession(toolCallId: string) {
  const previousSession = sessionByToolCallId.get(toolCallId)
  if (!previousSession) return
  sessionByToolCallId.delete(toolCallId)
  const ids = toolCallIdsBySession.get(previousSession)
  if (!ids) return
  ids.delete(toolCallId)
  if (ids.size === 0) toolCallIdsBySession.delete(previousSession)
}

/**
 * 写入进行中工具的最新流式结果，仅通知订阅该 `toolCallId` 的卡片，
 * 避免 `tool_execution_update` 每次克隆整份 `messages` 数组触发整表重渲染。
 */
export function setLiveToolResult(toolCallId: string, result: ToolResultMessage, sessionId?: string): void {
  if (!toolCallId) return
  liveResults.set(toolCallId, result)
  if (sessionId) {
    const previousSession = sessionByToolCallId.get(toolCallId)
    if (previousSession && previousSession !== sessionId) unlinkSession(toolCallId)
    sessionByToolCallId.set(toolCallId, sessionId)
    let ids = toolCallIdsBySession.get(sessionId)
    if (!ids) {
      ids = new Set()
      toolCallIdsBySession.set(sessionId, ids)
    }
    ids.add(toolCallId)
  }
  notify(toolCallId)
}

/** 清除单条工具的流式叠加结果，使最终落盘结果立即生效且不被旧局部快照遮盖。 */
export function clearLiveToolResult(toolCallId: string): void {
  if (!toolCallId) return
  unlinkSession(toolCallId)
  if (!liveResults.delete(toolCallId)) return
  notify(toolCallId)
}

/** 清除某会话下全部残留的流式工具结果（回合结束、替换消息或销毁代理时调用）。 */
export function clearSessionLiveToolResults(sessionId: string | undefined): void {
  if (!sessionId) return
  const ids = toolCallIdsBySession.get(sessionId)
  if (!ids) return
  toolCallIdsBySession.delete(sessionId)
  for (const toolCallId of ids) {
    sessionByToolCallId.delete(toolCallId)
    if (liveResults.delete(toolCallId)) notify(toolCallId)
  }
}

/** 读取指定 `toolCallId` 的当前流式工具结果快照。 */
export function getLiveToolResult(toolCallId: string): ToolResultMessage | undefined {
  return toolCallId ? liveResults.get(toolCallId) : undefined
}

/** 订阅单个 `toolCallId` 的流式结果变更。 */
export function subscribeLiveToolResult(toolCallId: string, listener: () => void): () => void {
  if (!toolCallId) return () => {}
  let listeners = listenersByToolCallId.get(toolCallId)
  if (!listeners) {
    listeners = new Set()
    listenersByToolCallId.set(toolCallId, listeners)
  }
  listeners.add(listener)
  return () => {
    const current = listenersByToolCallId.get(toolCallId)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) listenersByToolCallId.delete(toolCallId)
  }
}

/**
 * 仅在工具处于运行中（`active === true`）时订阅对应 `toolCallId` 的流式结果，
 * 已完成的历史工具卡不持有任何外部 store 订阅。
 */
export function useLiveToolResult(toolCallId: string, active: boolean): ToolResultMessage | undefined {
  const subscribe = useCallback(
    (onStoreChange: () => void) => (active && toolCallId ? subscribeLiveToolResult(toolCallId, onStoreChange) : () => {}),
    [active, toolCallId],
  )
  const getSnapshot = useCallback(
    () => (active && toolCallId ? liveResults.get(toolCallId) : undefined),
    [active, toolCallId],
  )
  return useSyncExternalStore(
    active && toolCallId ? subscribe : NOOP_SUBSCRIBE,
    active && toolCallId ? getSnapshot : UNDEFINED_SNAPSHOT,
    UNDEFINED_SNAPSHOT,
  )
}
