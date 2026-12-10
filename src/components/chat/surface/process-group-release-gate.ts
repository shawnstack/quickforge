import type { AgentMessage } from './ChatTypes'
import { isRenderableMessage, messageRenderKeys } from './content-parts'

export type ProcessGroupReleaseGate = {
  messages?: readonly AgentMessage[]
}

const renderableRowKeysBySource = new WeakMap<readonly AgentMessage[], string[]>()

function cachedRenderableRowKeys(messages: readonly AgentMessage[]): string[] {
  let keys = renderableRowKeysBySource.get(messages)
  if (keys === undefined) {
    keys = messageRenderKeys(messages.filter(isRenderableMessage))
    renderableRowKeysBySource.set(messages, keys)
  }
  return keys
}

function shouldReleaseForMessageStructure(
  prevMessages: readonly AgentMessage[] | undefined,
  nextMessages: readonly AgentMessage[] | undefined,
): boolean {
  if (prevMessages === undefined || nextMessages === undefined) return true
  if (prevMessages === nextMessages) return false
  const prevKeys = cachedRenderableRowKeys(prevMessages)
  const nextKeys = cachedRenderableRowKeys(nextMessages)
  if (prevKeys.length === nextKeys.length) {
    return prevKeys.some((key, index) => key !== nextKeys[index])
  }
  if (nextKeys.length > prevKeys.length) {
    return !prevKeys.every((key, index) => key === nextKeys[index])
  }
  return true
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
  return shouldReleaseForMessageStructure(prev.messages, next.messages)
}
