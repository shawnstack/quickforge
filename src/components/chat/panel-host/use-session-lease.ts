import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { SessionLeaseSnapshot } from '@/lib/session-lease-client'
import type { AgentLike, AgentWithCapabilityPrompt } from './types'

/**
 * 订阅会话写租约状态，暴露观察者/降级状态与接管回调。
 *
 * 多窗口并发保护由服务端按操作同步互斥锁兜底，打开会话不再主动抢占排他租约，
 * 避免空闲窗口或未关闭标签页把其他窗口锁成只读；仅当外部/旧版客户端显式持有租约时，
 * 仍通过订阅感知并展示接管入口。
 */
export function useSessionLease(
  agent: AgentLike | null,
  readOnly: boolean,
  sideChatMode: boolean,
) {
  const leaseSupported = !readOnly && !sideChatMode
    && typeof (agent as { enableSessionLease?: unknown } | null)?.enableSessionLease === 'function'
  const agentWithLease = agent as unknown as { subscribeSessionLease?: (listener: () => void) => () => void } | null
  const sessionLease = useSyncExternalStore(
    useCallback((listener: () => void) => agentWithLease?.subscribeSessionLease?.(listener) ?? (() => {}), [agentWithLease]),
    () => (agent?.state as { sessionLease?: SessionLeaseSnapshot } | undefined)?.sessionLease,
    () => undefined,
  )
  const leaseObserver = leaseSupported && sessionLease !== undefined && sessionLease.isOwner === false
  const leaseDegraded = leaseSupported && sessionLease?.degraded === true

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
