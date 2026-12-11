import {
  collectFoldableProcessNodes,
  collectFoldableProcessNodesFromItems,
  collectProcessTimeline,
  findFinalSummaryMarkdown,
  hasTurnProcessSignals,
  isProcessNodeKind,
  markFinalSummaryMarkdown,
  orderRestoredProcessNodes,
  processGroupsOwnedByAssistant,
  processNodeKind,
  updateEmptyProcessSources,
} from './process-folding/dom-queries'
import {
  appendProcessToolSuffix,
  createTurnProcessGroup,
  processNodeSequenceIsCurrent,
  updateProcessGroup,
} from './process-folding/group-dom'
import { restoreProcessTurn } from './process-folding/ownership'
import {
  type AssistantMessageElement,
  PROCESS_FOLDED_ATTR,
  PROCESS_GROUP_SELECTOR,
  type ToolMessageElement,
  groupedProcessNodeSequences,
  processTurnStateKey,
} from './process-folding/state'
import { toolNameFromMessage } from './process-folding/summary'

export {
  PROCESS_STAGE_DEFAULT_EXPANDED,
  processGroupDefaultExpanded,
  processStageStateKey,
  resolveProcessExpandedState,
  shouldToggleProcessSummary,
} from './process-folding/state'
export type { ProcessGroupReleaseStats } from './process-folding/state'
export {
  assistantProcessSourceHasVisibleError,
  isFoldableProcessTimelineNode,
  isTopLevelProcessDetail,
  orderRestoredProcessNodes,
  processSectionNeedsStage,
  selectFoldableProcessItems,
  splitProcessStageSections,
} from './process-folding/dom-queries'
export {
  formatProcessDuration,
  isProcessToolsGroupMember,
  processFinishedAtFromMessages,
  processStageLabel,
  processStatusLabel,
  summarizeProcessStageTools,
} from './process-folding/summary'
export {
  decorateProcessThinkingBlocks,
  processThinkingChildIndexes,
} from './process-folding/thinking'
export {
  releaseProcessGroups,
  shouldDiscardGroupedProcessNode,
  shouldRestoreGroupedProcessNode,
} from './process-folding/ownership'
export {
  processGroupAnchorIndex,
  processNodeSequenceIsCurrent,
  processToolSuffixAppendStart,
} from './process-folding/group-dom'

/**
 * 回合折叠结构的稳定指纹（排除终答 markdown），用于在流式与静态装饰时跳过无结构变化的回合，
 * 避免终答开始输出时触发全量重建闪烁。
 */
export function processTurnFingerprint(assistants: AssistantMessageElement[], excludeNode: HTMLElement | null = null): string {
  return processTurnFingerprintFromItems(collectProcessTimeline(assistants), assistants, excludeNode)
}

/** 已收集时间线版本的指纹（与 {@link processTurnFingerprint} 等价）。 */
function processTurnFingerprintFromItems(
  items: Array<{ node: HTMLElement; sourceAssistant: AssistantMessageElement }>,
  assistants: AssistantMessageElement[],
  excludeNode: HTMLElement | null,
): string {
  const assistantIndexes = new Map(assistants.map((assistant, index) => [assistant, index]))
  const parts = items
    .filter(({ node }) => node !== excludeNode)
    .map(({ node, sourceAssistant }) => {
      const assistantIndex = assistantIndexes.get(sourceAssistant) ?? 0
      const nodeKind = processNodeKind(node)
      if (nodeKind !== 'tool-message') return `${assistantIndex}:${nodeKind}`
      const toolMessage = node as ToolMessageElement
      return `${assistantIndex}:${nodeKind}:${toolMessage.toolCall?.id ?? toolNameFromMessage(toolMessage)}`
    })
  return `${assistants.length}|${parts.join('|')}`
}

export function processTurnUpdateMode(
  isAgentStreaming: boolean,
  canShortCircuit: boolean,
  hasExistingGroup: boolean,
  fingerprintMatches: boolean,
  nodeSequenceCurrent = true,
) {
  if (!hasExistingGroup || !fingerprintMatches || !nodeSequenceCurrent) return 'full' as const
  if (isAgentStreaming) return 'update' as const
  if (canShortCircuit) return 'skip' as const
  return 'full' as const
}

export function shouldPreserveProcessGroupDuringHandoff(hasProcessContent: boolean, hasExistingGroup: boolean, handoffPending: boolean) {
  return !hasProcessContent && hasExistingGroup && handoffPending
}

function decorateProcessTurn(panel: HTMLElement, assistants: AssistantMessageElement[], isAgentStreaming: boolean, turnIndex: number, canShortCircuit: boolean) {
  if (assistants.length === 0) return

  const processKey = processTurnStateKey(panel, assistants, turnIndex)
  const finalSummaryTarget = assistants[assistants.length - 1]
  const existingGroups = assistants.flatMap(processGroupsOwnedByAssistant)
  const existingGroup = existingGroups.length === 1 ? existingGroups[0] : undefined
  const canFoldMarkdown = hasTurnProcessSignals(assistants)
  const finalSummaryMarkdown = canFoldMarkdown
    ? findFinalSummaryMarkdown(finalSummaryTarget, isAgentStreaming)
    : null
  const processItems = collectProcessTimeline(assistants)
  const fingerprint = processTurnFingerprintFromItems(processItems, assistants, finalSummaryMarkdown)
  const finalSummaryChanged = !isAgentStreaming && canFoldMarkdown && (
    !finalSummaryMarkdown
    || finalSummaryMarkdown.closest(PROCESS_GROUP_SELECTOR) !== null
  )
  const currentNodes = collectFoldableProcessNodesFromItems(processItems, finalSummaryMarkdown, canFoldMarkdown)
  const nodeSequenceCurrent = !existingGroup
    || processNodeSequenceIsCurrent(groupedProcessNodeSequences.get(existingGroup), currentNodes)
  const foldedNodeEscapedGroup = currentNodes.some(({ node }) => (
    node.getAttribute(PROCESS_FOLDED_ATTR) === 'true'
    && node.closest(PROCESS_GROUP_SELECTOR) !== existingGroup
  ))
  const updateMode = foldedNodeEscapedGroup
    ? 'full' as const
    : processTurnUpdateMode(
      isAgentStreaming,
      canShortCircuit,
      Boolean(existingGroup),
      existingGroup?.dataset.quickforgeProcessFp === fingerprint,
      nodeSequenceCurrent,
    )
  if (updateMode === 'skip' && !finalSummaryChanged) {
    updateEmptyProcessSources(assistants)
    return
  }
  if (updateMode === 'update' && existingGroup) {
    updateProcessGroup(panel, processKey, assistants, existingGroup, true)
    updateEmptyProcessSources(assistants)
    return
  }

  if (currentNodes.length === 0 && shouldPreserveProcessGroupDuringHandoff(
    false,
    existingGroups.length > 0,
    panel.dataset.quickforgeProcessHandoff !== undefined,
  )) {
    return
  }

  if (existingGroup && appendProcessToolSuffix(existingGroup, currentNodes)) {
    existingGroup.dataset.quickforgeProcessFp = fingerprint
    updateProcessGroup(panel, processKey, assistants, existingGroup, isAgentStreaming)
    updateEmptyProcessSources(assistants)
    return
  }

  restoreProcessTurn(assistants, true)
  const restoredCanFoldMarkdown = hasTurnProcessSignals(assistants)
  const restoredFinalSummary = restoredCanFoldMarkdown
    ? findFinalSummaryMarkdown(finalSummaryTarget, isAgentStreaming)
    : null
  if (restoredCanFoldMarkdown) markFinalSummaryMarkdown(finalSummaryTarget, restoredFinalSummary)
  const nodes = orderRestoredProcessNodes(
    collectFoldableProcessNodes(assistants, restoredFinalSummary, restoredCanFoldMarkdown),
    assistants,
  )
  if (nodes.length === 0) {
    updateEmptyProcessSources(assistants)
    return
  }

  const group = createTurnProcessGroup(nodes, assistants)
  if (!group) return
  group.dataset.quickforgeProcessFp = fingerprint
  updateProcessGroup(panel, processKey, assistants, group, isAgentStreaming)
  updateEmptyProcessSources(assistants)
}

export function decorateProcessBlocks(
  panel: HTMLElement,
  orderedMessages: HTMLElement[],
  isAgentStreaming: boolean,
  options?: { activeTurnOnly?: boolean },
) {
  const lastMessage = orderedMessages[orderedMessages.length - 1]
  const isLastMessageAssistant = isProcessNodeKind(lastMessage, 'assistant-message')

  const turns: AssistantMessageElement[][] = []
  let currentAssistants: AssistantMessageElement[] = []
  const flushTurn = () => {
    if (currentAssistants.length === 0) return
    turns.push(currentAssistants)
    currentAssistants = []
  }
  for (const message of orderedMessages) {
    if (isProcessNodeKind(message, 'user-message')) {
      flushTurn()
      continue
    }
    currentAssistants.push(message as AssistantMessageElement)
  }
  flushTurn()

  if (options?.activeTurnOnly && isAgentStreaming && isLastMessageAssistant && turns.length > 0) {
    const lastIndex = turns.length - 1
    decorateProcessTurn(panel, turns[lastIndex], true, lastIndex, false)
    return
  }

  turns.forEach((assistants, index) => {
    const isActiveTurn = isAgentStreaming && isLastMessageAssistant && index === turns.length - 1
    decorateProcessTurn(panel, assistants, isActiveTurn, index, !isActiveTurn)
  })
}
