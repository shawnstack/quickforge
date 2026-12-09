import {
  loadStoredMessageQueueState,
  removeQueuedMessage,
  saveStoredMessageQueueState,
  queuedMessagePrompt,
} from './message-queue'

export interface QueueDrainAgent {
  readonly state: { isStreaming: boolean }
  /**
   * 发出去返回 `true`；**明确没发出去**（已销毁 / 无写租约 / 已在流式 / HTTP 失败）
   * 返回 `false`。返回 `void` 视为成功仅为兼容既有实现，真实 agent 必须给明确结果。
   */
  prompt(text: string | { role: 'user'; content: string; timestamp: number; details: Record<string, unknown> }): Promise<boolean | void>
}

const activeDrains = new Map<string, Promise<void>>()

async function runStoredQueueDrain(sessionId: string, agent: QueueDrainAgent): Promise<void> {
  for (;;) {
    const state = loadStoredMessageQueueState(sessionId)
    if (state.paused || state.items.length === 0) return
    if (agent.state.isStreaming) return // Turn restarted — wait for the next agent_end.
    const item = state.items[0]
    let accepted: boolean
    try {
      accepted = (await agent.prompt(queuedMessagePrompt(item))) !== false
    } catch {
      accepted = false
    }
    if (!accepted) {
      if (agent.state.isStreaming) return
      saveStoredMessageQueueState(sessionId, { ...loadStoredMessageQueueState(sessionId), paused: true })
      return
    }
    const current = loadStoredMessageQueueState(sessionId)
    saveStoredMessageQueueState(sessionId, { ...current, items: removeQueuedMessage(current.items, item.id) })
  }
}

/**
 * Sequentially auto-sends the persisted queue of one session. Per-session
 * single-flight: concurrent calls share the in-flight drain instead of
 * double-sending. The returned promise never rejects (prompt failures
 * converge into a paused queue).
 */
export function drainStoredMessageQueue(sessionId: string, agent: QueueDrainAgent): Promise<void> {
  const existing = activeDrains.get(sessionId)
  if (existing) return existing
  const drain: Promise<void> = runStoredQueueDrain(sessionId, agent).finally(() => {
    if (activeDrains.get(sessionId) === drain) activeDrains.delete(sessionId)
  })
  activeDrains.set(sessionId, drain)
  return drain
}

/** Pauses a non-empty, running stored queue; a no-op otherwise. */
export function pauseStoredMessageQueue(sessionId: string): void {
  const state = loadStoredMessageQueueState(sessionId)
  if (state.items.length === 0 || state.paused) return
  saveStoredMessageQueueState(sessionId, { ...state, paused: true })
}
