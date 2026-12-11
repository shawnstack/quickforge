import type { AgentMessage } from './ChatTypes'
import { isRenderableMessage, messageRenderIdentity } from './content-parts'

export type ProcessGroupReleaseGate = {
  messages?: readonly AgentMessage[]
  streamingAssistant?: AgentMessage
}

type RenderableKeyIndex = {
  keys: string[]
  occurrences: Map<string, number>
}

const renderableIndexBySource = new WeakMap<readonly AgentMessage[], RenderableKeyIndex>()

function cachedRenderableIndex(messages: readonly AgentMessage[]): RenderableKeyIndex {
  let entry = renderableIndexBySource.get(messages)
  if (entry === undefined) {
    const occurrences = new Map<string, number>()
    const keys: string[] = []
    for (let i = 0; i < messages.length; i += 1) {
      const message = messages[i]
      if (!isRenderableMessage(message)) continue
      const identity = messageRenderIdentity(message)
      const count = occurrences.get(identity)
      if (count === undefined) {
        occurrences.set(identity, 1)
        keys.push(identity)
      } else {
        occurrences.set(identity, count + 1)
        keys.push(`${identity}#${count}`)
      }
    }
    entry = { keys, occurrences }
    renderableIndexBySource.set(messages, entry)
  }
  return entry
}

function appendStreamingKey(index: RenderableKeyIndex, streamingAssistant: AgentMessage | undefined): string | null {
  if (!streamingAssistant || !isRenderableMessage(streamingAssistant)) return null
  const identity = messageRenderIdentity(streamingAssistant)
  const count = index.occurrences.get(identity)
  return count === undefined ? identity : `${identity}#${count}`
}

function shouldReleaseForMessageStructure(
  prevMessages: readonly AgentMessage[] | undefined,
  prevStreaming: AgentMessage | undefined,
  nextMessages: readonly AgentMessage[] | undefined,
  nextStreaming: AgentMessage | undefined,
): boolean {
  if (prevMessages === undefined || nextMessages === undefined) return true
  if (prevMessages === nextMessages) {
    if (prevStreaming === nextStreaming) return false
    const index = cachedRenderableIndex(prevMessages)
    const prevTail = appendStreamingKey(index, prevStreaming)
    const nextTail = appendStreamingKey(index, nextStreaming)
    if (prevTail === nextTail) return false
    if (prevTail === null && nextTail !== null) return false
    return true
  }
  const prevIndex = cachedRenderableIndex(prevMessages)
  const nextIndex = cachedRenderableIndex(nextMessages)
  const prevTail = appendStreamingKey(prevIndex, prevStreaming)
  const nextTail = appendStreamingKey(nextIndex, nextStreaming)
  const prevLen = prevIndex.keys.length + (prevTail !== null ? 1 : 0)
  const nextLen = nextIndex.keys.length + (nextTail !== null ? 1 : 0)
  if (nextLen < prevLen) return true
  for (let i = 0; i < prevLen; i += 1) {
    const prevKey = i < prevIndex.keys.length ? prevIndex.keys[i] : prevTail
    const nextKey = i < nextIndex.keys.length ? nextIndex.keys[i] : nextTail
    if (prevKey !== nextKey) return true
  }
  return false
}

/**
 * Determines whether folded process groups must be dissolved before React mutates
 * the message list, skipping pure tail appends so active folds stay intact.
 */
export function shouldReleaseProcessGroups(
  prev: ProcessGroupReleaseGate | undefined,
  next: ProcessGroupReleaseGate | undefined,
): boolean {
  if (prev === undefined || next === undefined) return true
  return shouldReleaseForMessageStructure(
    prev.messages,
    prev.streamingAssistant,
    next.messages,
    next.streamingAssistant,
  )
}
