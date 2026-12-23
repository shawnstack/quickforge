import {
  loadStoredMessageQueueState,
  moveQueuedMessageToHead,
  removeQueuedMessage,
  saveStoredMessageQueueState,
  queuedMessagePrompt,
  type MessageQueueState,
  type QueuedMessage,
} from './message-queue'

export interface QueueDrainAgent {
  readonly state: { isStreaming: boolean }
  prompt(text: string | { role: 'user'; content: string; timestamp: number; details: Record<string, unknown> }): Promise<boolean | void>
}

type QueuePanel = {
  getState: () => MessageQueueState
  removeItem: (id: string) => void
  moveItemToHead: (id: string) => void
  scheduleNext: () => void
  setPaused: (paused: boolean, reason?: MessageQueueState['pauseReason']) => void
  update: () => void
}

const panels = new Map<string, QueuePanel>()
const sending = new Map<string, QueuedMessage>()
const activeDrains = new Map<string, Promise<void>>()

/** Route a late delivery result to the currently mounted panel, not its disposed predecessor. */
export function attachQueuePanel(sessionId: string, panel: QueuePanel) {
  panels.set(sessionId, panel)
  return () => {
    if (panels.get(sessionId) === panel) panels.delete(sessionId)
  }
}

export function sendingQueueItem(sessionId: string) {
  return sending.get(sessionId)
}

/** Keep the item visible until the server accepts it, even across panel remounts. */
export async function sendQueueItem(
  sessionId: string,
  agent: QueueDrainAgent,
  item: QueuedMessage,
  steer?: () => Promise<boolean>,
): Promise<boolean> {
  if (sending.has(sessionId) || (!steer && agent.state.isStreaming)) return false
  sending.set(sessionId, item)
  panels.get(sessionId)?.update()
  let accepted: boolean
  try {
    accepted = steer ? await steer() : (await agent.prompt(queuedMessagePrompt(item))) === true
  } catch {
    accepted = false
  } finally {
    sending.delete(sessionId)
  }
  const panel = panels.get(sessionId)
  const state = panel?.getState() ?? loadStoredMessageQueueState(sessionId)
  const current = state.items.find((entry) => entry.id === item.id)
  if (!current || current.text !== item.text || (!accepted && !steer && agent.state.isStreaming)) {
    panel?.update()
    return false
  }
  if (panel) {
    if (accepted) {
      panel.removeItem(item.id)
      panel.scheduleNext()
    } else {
      if (steer) panel.moveItemToHead(item.id)
      panel.setPaused(true, 'send-failed')
      panel.update()
    }
    saveStoredMessageQueueState(sessionId, panel.getState())
  } else if (accepted) {
    const items = removeQueuedMessage(state.items, item.id)
    saveStoredMessageQueueState(sessionId, items.length ? { ...state, items } : { items, paused: false })
  } else {
    const items = steer ? moveQueuedMessageToHead(state.items, item.id) : state.items
    saveStoredMessageQueueState(sessionId, { items, paused: true, pauseReason: 'send-failed' })
  }
  return accepted
}

async function runStoredQueueDrain(sessionId: string, agent: QueueDrainAgent): Promise<void> {
  while (!panels.has(sessionId)) {
    const state = loadStoredMessageQueueState(sessionId)
    if (state.paused || state.items.length === 0) return
    if (!await sendQueueItem(sessionId, agent, state.items[0])) return
  }
}

/** Share one background drain per session. */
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
export function pauseStoredMessageQueue(sessionId: string, status: 'aborted' | 'error' = 'aborted'): void {
  const state = loadStoredMessageQueueState(sessionId)
  if (state.items.length === 0 || state.paused) return
  saveStoredMessageQueueState(sessionId, { ...state, paused: true, pauseReason: status === 'error' ? 'error' : undefined })
}
