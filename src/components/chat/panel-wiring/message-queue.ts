import { loadStoredMessageQueueState, saveStoredMessageQueueState } from '@/lib/message-queue'
import { attachQueuePanel, drainStoredMessageQueue, sendingQueueItem, sendQueueItem } from '@/lib/message-queue-drainer'
import type { ServerAgent } from '@/lib/server-agent'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import { createMessageQueuePanelController } from '../panel-decoration/message-queue'

type MessageQueueAgent = {
  state: { isStreaming: boolean }
}

export type MessageQueueWiringDeps = {
  panel: HTMLElement
  sessionId: string
  agent: MessageQueueAgent
  sideChatMode: boolean
  readOnly: boolean
  isDisposed: () => boolean
  getCapabilities: () => ChatCapabilities
  isAskPending: () => boolean
  submitAskText: (text: string) => boolean
  onComposerCleared: () => void
}

export type MessageQueueWiring = {
  controller: ReturnType<typeof createMessageQueuePanelController>
  isActive: () => boolean
  hydrate: () => void
  onAgentEnd: (status?: string) => void
  cleanup: () => void
}

export function setupMessageQueueWiring(deps: MessageQueueWiringDeps): MessageQueueWiring {
  const { panel, sessionId, agent } = deps
  const serverAgent = agent as unknown as ServerAgent
  const messageQueueActive = () => (
    !deps.sideChatMode
    && !deps.readOnly
    && typeof serverAgent.prompt === 'function'
  )
  let queuedPromptTimer: number | undefined
  let detachPanel: (() => void) | undefined
  const cancelQueuedPrompt = () => {
    if (queuedPromptTimer === undefined) return
    window.clearTimeout(queuedPromptTimer)
    queuedPromptTimer = undefined
  }
  const submitHead = (resume: boolean) => {
    if (deps.isDisposed() || !detachPanel || agent.state.isStreaming || sendingQueueItem(sessionId)) return
    const { items, paused } = messageQueue.getState()
    if (paused !== resume || !items.length) return
    cancelQueuedPrompt()
    if (resume) messageQueue.setPaused(false)
    void sendQueueItem(sessionId, serverAgent, items[0])
  }
  const scheduleNext = () => {
    const { items, paused } = messageQueue.getState()
    if (paused || !items.length || agent.state.isStreaming || queuedPromptTimer !== undefined) return
    queuedPromptTimer = window.setTimeout(() => {
      queuedPromptTimer = undefined
      submitHead(false)
    }, 250)
  }
  let messageQueuePersistTimer: number | undefined
  const cancelMessageQueuePersist = () => {
    if (messageQueuePersistTimer === undefined) return
    window.clearTimeout(messageQueuePersistTimer)
    messageQueuePersistTimer = undefined
  }
  const schedulePersistMessageQueue = () => {
    if (!messageQueueActive()) return
    cancelMessageQueuePersist()
    messageQueuePersistTimer = window.setTimeout(() => {
      messageQueuePersistTimer = undefined
      saveStoredMessageQueueState(sessionId, messageQueue.getState())
    }, 300)
  }
  const messageQueue = createMessageQueuePanelController({
    panel,
    enabled: messageQueueActive(),
    isStreaming: () => agent.state.isStreaming,
    getSendingId: () => sendingQueueItem(sessionId)?.id,
    steeringEnabled: () => deps.getCapabilities().messageSteering
      && typeof serverAgent.steer === 'function',
    isAskPending: () => deps.isAskPending(),
    submitAskText: (text) => deps.submitAskText(text),
    onChange: () => schedulePersistMessageQueue(),
    onComposerCleared: () => deps.onComposerCleared(),
    submitJump: async (item) => {
      if (deps.isAskPending()) {
        if (deps.submitAskText(item.text)) messageQueue.removeItem(item.id)
        return
      }
      if (!deps.getCapabilities().messageSteering || typeof (agent as ServerAgent).steer !== 'function' || !agent.state.isStreaming) {
        if (messageQueue.getState().paused) return
        messageQueue.moveItemToHead(item.id)
        submitHead(false)
        return
      }
      await sendQueueItem(sessionId, serverAgent, item, () => serverAgent.steer({
        role: 'user', content: item.text, timestamp: Date.now(), ...(item.details ? { details: item.details } : {}),
      }))
    },
    resumeQueue: () => submitHead(true),
  })

  return {
    controller: messageQueue,
    isActive: messageQueueActive,

    hydrate() {
      if (deps.isDisposed() || !messageQueueActive()) return
      detachPanel = attachQueuePanel(sessionId, { ...messageQueue, scheduleNext })
      const storedQueue = loadStoredMessageQueueState(sessionId)
      if (storedQueue.items.length > 0) messageQueue.hydrate(storedQueue)
      scheduleNext()
    },

    onAgentEnd(status) {
      if (!messageQueueActive()) return
      const { items, paused } = messageQueue.getState()
      if (status === 'aborted' || status === 'error') {
        cancelQueuedPrompt()
        if (!paused && items.length > 0) messageQueue.setPaused(true, status === 'error' ? 'error' : undefined)
      } else {
        scheduleNext()
      }
      messageQueue.update()
    },

    cleanup() {
      cancelMessageQueuePersist()
      cancelQueuedPrompt()
      if (detachPanel) {
        detachPanel()
        detachPanel = undefined
        const savedQueue = messageQueue.getState()
        saveStoredMessageQueueState(sessionId, savedQueue)
        if (savedQueue.items.length > 0 && !savedQueue.paused && !agent.state.isStreaming && !sendingQueueItem(sessionId)) {
          void drainStoredMessageQueue(sessionId, serverAgent)
        }
      }
      messageQueue.cleanup()
    },
  }
}
