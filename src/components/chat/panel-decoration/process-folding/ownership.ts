import {
  assistantContentContainer,
  groupedProcessNodes,
  isProcessNodeKind,
  processDetailIsInAssistantScope,
  processGroupsOwnedByAssistant,
  processNodeKind,
} from './dom-queries'
import {
  type AssistantMessageElement,
  type GroupedProcessNode,
  PROCESS_FINAL_SUMMARY_ATTR,
  PROCESS_FOLDED_ATTR,
  PROCESS_GROUP_SELECTOR,
  PROCESS_NODE_SELECTOR,
  type ProcessGroupElement,
  type ProcessGroupReleaseStats,
  type ToolMessageElement,
  groupedProcessNodeSequences,
  processThinkingSources,
  setProcessFlag,
} from './state'

/**
 * Nodes of a group in the order they must be re-inserted so folded nodes
 * return ahead of content React inserted later without reversing siblings.
 */
function groupedProcessRestoreOrder(group: ProcessGroupElement): GroupedProcessNode[] {
  const tracked = groupedProcessNodeSequences.get(group)
  return tracked ? [...tracked].reverse() : groupedProcessNodes(group)
}

function restoreInsertionAnchor(parent: HTMLElement, sibling: ChildNode | null) {
  if (sibling?.parentNode !== parent) return null
  let anchor: ChildNode = sibling
  let previous = anchor.previousSibling
  while (previous) {
    anchor = previous
    previous = anchor.previousSibling
  }
  return anchor
}

function restoreGroupedProcessNode(item: GroupedProcessNode, group: ProcessGroupElement) {
  const { node, sourceParent, sourceNextSibling } = item
  setProcessFlag(node, PROCESS_FOLDED_ATTR, false)
  setProcessFlag(node, PROCESS_FINAL_SUMMARY_ATTR, false)

  if (sourceParent?.isConnected) {
    const anchor = restoreInsertionAnchor(sourceParent, sourceNextSibling)
      ?? (group.parentNode === sourceParent ? group : null)
    if (anchor) sourceParent.insertBefore(node, anchor)
    else sourceParent.append(node)
    return
  }

  const container = assistantContentContainer(item.sourceAssistant)
  if (container) container.insertBefore(node, container.querySelector(PROCESS_GROUP_SELECTOR))
  else group.parentElement?.insertBefore(node, group)
}

export function shouldDiscardGroupedProcessNode(sourceStillCurrent: boolean, hasCurrentReplacement: boolean) {
  return !sourceStillCurrent || hasCurrentReplacement
}

export function groupedProcessNodeHasCurrentReplacement(item: GroupedProcessNode) {
  if (!item.sourceAssistant.isConnected) return false
  const nodeKind = processNodeKind(item.node)
  const toolCallId = nodeKind === 'tool-message'
    ? (item.node as ToolMessageElement).toolCall?.id
    : undefined
  const currentNodes = Array.from(item.sourceAssistant.querySelectorAll<HTMLElement>(PROCESS_NODE_SELECTOR))
    .filter((node) => !node.closest(PROCESS_GROUP_SELECTOR))
    .filter((node) => processDetailIsInAssistantScope(node, item.sourceAssistant))
  if (nodeKind === 'thinking-block') {
    const source = processThinkingSources.get(item.node)
    if (!source) return false
    const thinkingNodes = currentNodes.filter((node) => isProcessNodeKind(node, 'thinking-block'))
    return thinkingNodes[source.index] !== undefined && thinkingNodes[source.index] !== item.node
  }
  return currentNodes.some((node) => {
    if (processNodeKind(node) !== nodeKind) return false
    if (nodeKind !== 'tool-message' || !toolCallId) return true
    return (node as ToolMessageElement).toolCall?.id === toolCallId
  })
}

function discardGroupedProcessNode(item: GroupedProcessNode) {
  setProcessFlag(item.node, PROCESS_FOLDED_ATTR, false)
  setProcessFlag(item.node, PROCESS_FINAL_SUMMARY_ATTR, false)
  item.node.remove()
}

export function restoreProcessTurn(assistants: AssistantMessageElement[], discardStaleStreamingNodes = false) {
  const currentAssistants = new Set(assistants)
  for (const assistant of assistants) {
    assistant.classList.remove('quickforge-process-source-empty')
    processGroupsOwnedByAssistant(assistant).forEach((group) => {
      groupedProcessRestoreOrder(group).forEach((item) => {
        if (discardStaleStreamingNodes && shouldDiscardGroupedProcessNode(
          currentAssistants.has(item.sourceAssistant),
          groupedProcessNodeHasCurrentReplacement(item),
        )) {
          discardGroupedProcessNode(item)
        } else {
          restoreGroupedProcessNode(item, group)
        }
      })
      groupedProcessNodeSequences.delete(group)
      group.remove()
    })
  }
}

/**
 * True when the release must hand a moved node back to React; false leaves
 * detached or already-re-rendered nodes untouched to avoid resurrecting stale DOM.
 */
export function shouldRestoreGroupedProcessNode(nodeConnected: boolean, nodeInsideGroup: boolean) {
  return nodeConnected && nodeInsideGroup
}

/** Hand a single moved node back to React; returns false when dropped instead of restored. */
function releaseGroupedProcessNode(item: GroupedProcessNode, group: ProcessGroupElement) {
  const connected = item.node.isConnected === true
  if (!shouldRestoreGroupedProcessNode(connected, connected && group.contains(item.node))) {
    if (connected) setProcessFlag(item.node, PROCESS_FOLDED_ATTR, false)
    return false
  }
  restoreGroupedProcessNode(item, group)
  return true
}

/**
 * Ownership hand-back for React-rendered message nodes before structural commits.
 * Idempotent and never resurrects nodes React already detached or re-created outside the group.
 */
export function releaseProcessGroups(root: HTMLElement, streamingOnly = false): ProcessGroupReleaseStats {
  const stats: ProcessGroupReleaseStats = { groups: 0, restored: 0, dropped: 0 }
  const selector = streamingOnly ? `${PROCESS_GROUP_SELECTOR}[data-streaming="true"]` : PROCESS_GROUP_SELECTOR
  root.querySelectorAll<ProcessGroupElement>(selector).forEach((group) => {
    stats.groups += 1
    const groupedNodes = groupedProcessNodes(group)
    const sourceAssistants = new Set(groupedNodes.map((item) => item.sourceAssistant))
    const owner = group.closest<AssistantMessageElement>('assistant-message, .qf-assistant-message')
    if (owner) sourceAssistants.add(owner)
    sourceAssistants.forEach((assistant) => assistant.classList.remove('quickforge-process-source-empty'))
    groupedProcessRestoreOrder(group).forEach((item) => {
      if (releaseGroupedProcessNode(item, group)) stats.restored += 1
      else stats.dropped += 1
    })
    groupedProcessNodeSequences.delete(group)
    group.remove()
  })
  return stats
}
