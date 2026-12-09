import { normalizeGoalState } from '@/lib/goal'
import type { ServerAgentCore } from './core'

/**
 * SSE `goal_updated`（原 `case 'goal_updated'`，逐字迁出）。
 *
 * 返回是否继续把原始帧转发给订阅者：同值回显或被更新帧取代时不转发
 * （避免无意义的重渲染），真实变更才转发一次。
 */
export function handleGoalUpdated(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const goalEvent = event as { goal?: unknown }
  if (Object.prototype.hasOwnProperty.call(goalEvent, 'goal')) {
    if (!core.goalStateController.adopt(normalizeGoalState(goalEvent.goal)).changed) return false
  }
  return true
}
