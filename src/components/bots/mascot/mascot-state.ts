import type { MascotStateId } from './mascot-geometry'

export type MascotSignals = {
  error?: string | null
  waitingForUser?: boolean
  toolRunning?: boolean
  streaming?: boolean
  justCompleted?: boolean
  paused?: boolean
}

/**
 * 纯函数：状态信号 → 动作。优先级从上到下，
 * 越靠上越「需要人知道」，所以出错和等审批压过正在干活。
 */
export function resolveMascotState(signals: MascotSignals): MascotStateId {
  if (signals.error) return 'alert'
  if (signals.waitingForUser) return 'alert'
  if (signals.toolRunning) return 'working'
  if (signals.streaming) return 'thinking'
  if (signals.justCompleted) return 'happy'
  if (signals.paused) return 'sleepy'
  return 'idle'
}
