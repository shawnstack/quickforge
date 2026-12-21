import { logger } from '@/lib/logger'
import {
  queuedMessagePrompt,
  loadStoredMessageQueueState,
  saveStoredMessageQueueState,
  type QueuedMessage,
} from '@/lib/message-queue'
import { drainStoredMessageQueue } from '@/lib/message-queue-drainer'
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
  let queuedPromptInFlight: QueuedMessage | undefined
  let hydrated = false
  const cancelQueuedPrompt = () => {
    if (queuedPromptTimer === undefined) return
    window.clearTimeout(queuedPromptTimer)
    queuedPromptTimer = undefined
  }
  const submitQueuedPrompt = (item: QueuedMessage) => {
    queuedPromptTimer = undefined
    if (deps.isDisposed()) return
    if (agent.state.isStreaming) {
      return
    }
    queuedPromptInFlight = item
    void Promise.resolve()
      .then(() => serverAgent.prompt(queuedMessagePrompt(item)))
      .then((accepted: boolean) => {
        if (deps.isDisposed()) return
        queuedPromptInFlight = undefined
        if (accepted === false) {
          messageQueue.restoreHead(item)
          if (agent.state.isStreaming) {
            saveStoredMessageQueueState(sessionId, messageQueue.getState())
            return
          }
          logger.warn('Queued message was not accepted by the agent; keeping it in the queue')
          messageQueue.setPaused(true)
          saveStoredMessageQueueState(sessionId, messageQueue.getState())
          return
        }
        messageQueue.removeItem(item.id)
        saveStoredMessageQueueState(sessionId, messageQueue.getState())
      })
      .catch((error) => {
        if (deps.isDisposed()) return
        queuedPromptInFlight = undefined
        logger.warn('Failed to auto-send queued message:', error)
        messageQueue.restoreHead(item)
        messageQueue.setPaused(true)
        saveStoredMessageQueueState(sessionId, messageQueue.getState())
      })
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
        messageQueue.moveItemToHead(item.id)
        messageQueue.setPaused(false)
        const head = messageQueue.consumeHead()
        if (head) submitQueuedPrompt(head)
        return
      }
      try {
        const accepted = await serverAgent.steer({ role: 'user', content: item.text, timestamp: Date.now(), ...(item.details ? { details: item.details } : {}) })
        if (deps.isDisposed()) return
        if (accepted === false) {
          logger.warn('Queued message was not accepted for steering; keeping it in the queue')
          messageQueue.setPaused(true)
          saveStoredMessageQueueState(sessionId, messageQueue.getState())
          return
        }
        messageQueue.removeItem(item.id)
      } catch (error) {
        logger.warn('Failed to steer queued message:', error)
      }
    },
    resumeQueue: () => {
      const head = messageQueue.consumeHead()
      if (head) submitQueuedPrompt(head)
    },
  })

  return {
    controller: messageQueue,
    isActive: messageQueueActive,

    hydrate() {
      if (deps.isDisposed()) return
      const storedQueue = loadStoredMessageQueueState(sessionId)
      hydrated = true
      if (storedQueue.items.length > 0 || storedQueue.paused) {
        messageQueue.hydrate(storedQueue)
      }
      if (messageQueueActive() && !agent.state.isStreaming
        && storedQueue.items.length > 0 && !storedQueue.paused
        && queuedPromptTimer === undefined && queuedPromptInFlight === undefined) {
        queuedPromptTimer = window.setTimeout(() => {
          const head = messageQueue.getState().items[0]
          if (head) submitQueuedPrompt(head)
        }, 250)
      }
    },

    onAgentEnd(status) {
      if (!messageQueueActive()) return
      const endedStatus = status
      const queueSnapshot = messageQueue.getState()
      if ((endedStatus === 'aborted' || endedStatus === 'error') && queueSnapshot.items.length > 0) {
        if (!queueSnapshot.paused) messageQueue.setPaused(true)
      } else if (!queueSnapshot.paused && queueSnapshot.items.length > 0 && queuedPromptTimer === undefined && queuedPromptInFlight === undefined) {
        queuedPromptTimer = window.setTimeout(() => {
          const head = messageQueue.getState().items[0]
          if (head) submitQueuedPrompt(head)
        }, 250)
      }
    },

    cleanup() {
      cancelMessageQueuePersist()
      cancelQueuedPrompt()
      if (messageQueueActive()) {
        if (queuedPromptInFlight) messageQueue.restoreHead(queuedPromptInFlight)
        queuedPromptInFlight = undefined
        if (hydrated) {
          saveStoredMessageQueueState(sessionId, messageQueue.getState())
        } else {
          const stored = loadStoredMessageQueueState(sessionId)
          saveStoredMessageQueueState(sessionId, {
            items: stored.items,
            paused: stored.paused || messageQueue.getState().paused,
          })
        }
        const savedQueue = messageQueue.getState()
        if (hydrated && savedQueue.items.length > 0 && !savedQueue.paused && !agent.state.isStreaming) {
          void drainStoredMessageQueue(sessionId, serverAgent)
        }
      }
      messageQueue.cleanup()
    },
  }
}
