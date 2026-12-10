import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { SessionLeaseSnapshot } from '@/lib/session-lease-client'
import type { AgentLike, AgentWithCapabilityPrompt } from './types'

/**
 * 订阅并启用会话写租约，暴露观察者/降级状态与接管回调。
 */
export function useSessionLease(
  agent: AgentLike | null,
  readOnly: boolean,
  sideChatMode: boolean,
) {
  const leaseSupported = typeof (agent as { enableSessionLease?: unknown } | null)?.enableSessionLease === 'function'
  const agentWithLease = agent as unknown as { subscribeSessionLease?: (listener: () => void) => () => void } | null
  const sessionLease = useSyncExternalStore(
    useCallback((listener: () => void) => agentWithLease?.subscribeSessionLease?.(listener) ?? (() => {}), [agentWithLease]),
    () => (agent?.state as { sessionLease?: SessionLeaseSnapshot } | undefined)?.sessionLease,
    () => undefined,
  )
  const leaseObserver = leaseSupported && sessionLease !== undefined && sessionLease.isOwner === false
  const leaseDegraded = leaseSupported && sessionLease?.degraded === true

  useEffect(() => {
    if (!leaseSupported || readOnly || sideChatMode) return
    ;(agent as unknown as { enableSessionLease: () => void }).enableSessionLease()
  }, [agent, leaseSupported, readOnly, sideChatMode])

  const takeOverLease = useCallback(async (): Promise<boolean> => {
    const withLease = agent as unknown as { takeOverSessionLease?: () => Promise<boolean> }
    if (typeof withLease.takeOverSessionLease !== 'function') return false
    return withLease.takeOverSessionLease()
  }, [agent])

  return { leaseObserver, leaseDegraded, takeOverLease }
}

/**
 * 维护 Plan Mode 开关并同步到当前 agent 的下一次请求提示词。
 */
export function usePlanModeControl(agent: AgentLike | null, planModeCapability: boolean) {
  const [planMode, setPlanMode] = useState(false)
  const togglePlanMode = useCallback(() => setPlanMode((mode) => !mode), [])
  const clearPlanMode = useCallback(() => setPlanMode(false), [])

  useEffect(() => {
    const promptAgent = agent as AgentWithCapabilityPrompt | null
    const enabled = planModeCapability && planMode
    promptAgent?.setPlanMode?.(enabled, enabled ? clearPlanMode : undefined)
    if (!planModeCapability && planMode) queueMicrotask(clearPlanMode)
  }, [agent, planMode, clearPlanMode, planModeCapability])

  return { planMode, setPlanMode, togglePlanMode }
}
