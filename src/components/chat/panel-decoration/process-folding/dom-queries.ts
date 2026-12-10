import type { MessageWithUsage } from '../../chat-utils'
import {
  type AssistantMessageElement,
  type GroupedProcessNode,
  MESSAGE_LIST_SCOPE_SELECTOR,
  PROCESS_BODY_SELECTOR,
  PROCESS_DETAIL_NODE_SELECTOR,
  PROCESS_FINAL_SUMMARY_ATTR,
  PROCESS_FOLDED_ATTR,
  PROCESS_GROUP_SELECTOR,
  PROCESS_NODE_SELECTOR,
  type ProcessGroupElement,
  type ProcessStageSection,
  type ToolMessageElement,
  groupedProcessNodeSequences,
  isRecord,
  processNodeOwners,
  processThinkingSources,
  setProcessFlag,
} from './state'

/** Dual kind check: legacy elements (tag names) and the React chat surface (qf-* classes). */
export function isProcessNodeKind(node: Node, kind: 'tool-message' | 'thinking-block' | 'markdown-block' | 'assistant-message' | 'user-message'): boolean {
  const element = node as Partial<HTMLElement> | null
  if (!element || typeof element.tagName !== 'string') return false
  if (element.tagName.toLowerCase() === kind) return true
  return element.classList?.contains(`qf-${kind}`) ?? false
}

/** Stable structural kind for fingerprints (React surface renders qf-* divs). */
export function processNodeKind(node: HTMLElement): string {
  if (isProcessNodeKind(node, 'tool-message')) return 'tool-message'
  if (isProcessNodeKind(node, 'thinking-block')) return 'thinking-block'
  if (isProcessNodeKind(node, 'markdown-block')) return 'markdown-block'
  return node.tagName.toLowerCase()
}

export function assistantMessageList(assistant: AssistantMessageElement) {
  return assistant.closest(MESSAGE_LIST_SCOPE_SELECTOR)
}

export function isTopLevelProcessDetail(node: HTMLElement) {
  const processScope = node.closest(MESSAGE_LIST_SCOPE_SELECTOR)
  const parentProcessDetail = node.parentElement?.closest(PROCESS_DETAIL_NODE_SELECTOR)
  return !parentProcessDetail || parentProcessDetail.closest(MESSAGE_LIST_SCOPE_SELECTOR) !== processScope
}

export function processDetailIsInAssistantScope(node: HTMLElement, assistant: AssistantMessageElement) {
  return node.closest(MESSAGE_LIST_SCOPE_SELECTOR) === assistantMessageList(assistant) && isTopLevelProcessDetail(node)
}

export function processGroupsOwnedByAssistant(assistant: AssistantMessageElement) {
  return Array.from(assistant.querySelectorAll<ProcessGroupElement>(PROCESS_GROUP_SELECTOR))
    .filter((group) => group.closest('assistant-message, .qf-assistant-message') === assistant)
}

export function assistantContentContainer(assistant: AssistantMessageElement) {
  const contentNode = assistant.querySelector<HTMLElement>(`${PROCESS_DETAIL_NODE_SELECTOR}, ${PROCESS_GROUP_SELECTOR}`)
  return contentNode?.closest<HTMLElement>('.px-4.flex.flex-col') ?? contentNode?.parentElement ?? null
}

/** message.content 里按渲染顺序保留的非空 thinking 块（与 React 表面一一对应）。 */
export function assistantThinkingChunks(assistant: AssistantMessageElement | null): Array<Record<string, unknown>> {
  const content = assistant?.message?.content
  if (!Array.isArray(content)) return []
  const chunks: Array<Record<string, unknown>> = []
  for (const chunk of content) {
    if (!isRecord(chunk) || chunk.type !== 'thinking') continue
    if (typeof chunk.thinking === 'string' && chunk.thinking.trim() !== '') chunks.push(chunk)
  }
  return chunks
}

/**
 * 折叠收集准入：只有顶层 process detail 才是折叠单位，嵌套在其它 detail 内的节点
 * 不是（典型是展开思考块内由 React 渲染的思考正文 markdown），避免每帧收集→搬走→判为终答→归还互翻。
 */
export function isFoldableProcessTimelineNode(node: HTMLElement, trackedOrOwned: boolean) {
  return trackedOrOwned && isTopLevelProcessDetail(node)
}

function markdownCandidates(target: AssistantMessageElement) {
  const processScope = assistantMessageList(target)
  return Array.from(target.querySelectorAll<HTMLElement>('markdown-block, .qf-markdown-block'))
    .filter((node) => {
      if (node.closest(MESSAGE_LIST_SCOPE_SELECTOR) !== processScope) return false
      const parentProcessNode = node.parentElement?.closest(PROCESS_NODE_SELECTOR)
      return !parentProcessNode || parentProcessNode.closest(MESSAGE_LIST_SCOPE_SELECTOR) !== processScope
    })
}

function lastNonEmptyOrLast(candidates: HTMLElement[]) {
  const nonEmptyCandidates = candidates.filter((node) => (node.textContent ?? '').trim().length > 0)
  return nonEmptyCandidates[nonEmptyCandidates.length - 1] ?? candidates[candidates.length - 1] ?? null
}

/**
 * 终答必须是当前最后一段正文。流式期间先标记的段落不能在回合结束后继续占位，
 * 否则后到的最终正文会被当成过程文本折进已收起的组里。
 */
function currentFinalSummaryMarkdown(candidates: HTMLElement[]) {
  const latest = lastNonEmptyOrLast(candidates)
  const marked = candidates.filter((node) => node.hasAttribute(PROCESS_FINAL_SUMMARY_ATTR))
  if (latest && marked.includes(latest)) return latest
  marked.forEach((node) => setProcessFlag(node, PROCESS_FINAL_SUMMARY_ATTR, false))
  return null
}

function hasFollowingTopLevelProcessDetail(target: AssistantMessageElement, candidate: HTMLElement) {
  return Array.from(target.querySelectorAll<HTMLElement>(PROCESS_DETAIL_NODE_SELECTOR))
    .filter((node) => node !== candidate && processDetailIsInAssistantScope(node, target))
    .some((node) => Boolean(candidate.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))
}

export function findFinalSummaryMarkdown(target: AssistantMessageElement, isAgentStreaming: boolean) {
  const candidates = markdownCandidates(target)
  if (isAgentStreaming) {
    const candidate = lastNonEmptyOrLast(candidates)
    return candidate && !hasFollowingTopLevelProcessDetail(target, candidate) ? candidate : null
  }

  const markedFinalSummary = currentFinalSummaryMarkdown(candidates)
  if (markedFinalSummary) return markedFinalSummary

  const visibleCandidates = candidates.filter((node) => !node.closest(PROCESS_BODY_SELECTOR))
  return lastNonEmptyOrLast(visibleCandidates) ?? lastNonEmptyOrLast(candidates)
}

export function markFinalSummaryMarkdown(target: AssistantMessageElement, finalSummaryMarkdown: HTMLElement | null) {
  markdownCandidates(target).forEach((node) => {
    setProcessFlag(node, PROCESS_FINAL_SUMMARY_ATTR, node === finalSummaryMarkdown)
    if (node === finalSummaryMarkdown) setProcessFlag(node, PROCESS_FOLDED_ATTR, false)
  })
}

export function hasTurnProcessSignals(assistants: AssistantMessageElement[]) {
  return assistants.length > 1 || assistants.some((assistant) => (
    Array.from(assistant.querySelectorAll<HTMLElement>(PROCESS_NODE_SELECTOR))
      .some((node) => node.closest(MESSAGE_LIST_SCOPE_SELECTOR) === assistantMessageList(assistant))
  ))
}

export function collectProcessTimeline(assistants: AssistantMessageElement[]) {
  const previousByNode = new Map<HTMLElement, GroupedProcessNode>()
  assistants.forEach((assistant) => {
    processGroupsOwnedByAssistant(assistant).forEach((group) => {
      groupedProcessNodeSequences.get(group)?.forEach((item) => previousByNode.set(item.node, item))
    })
  })

  const thinkingIndexes = new Map<AssistantMessageElement, number>()
  const thinkingIndexByNode = new Map<HTMLElement, number>()
  assistants.forEach((assistant) => {
    const thinkingNodes = Array.from(assistant.querySelectorAll<HTMLElement>('thinking-block, .qf-thinking-block'))
    const directNodes = thinkingNodes.filter((node) => !previousByNode.has(node))
    const foldedElsewhere = Array.from(previousByNode.values())
      .filter((item) => item.sourceAssistant === assistant && isProcessNodeKind(item.node, 'thinking-block'))
      .map((item) => item.node)
    const knownIndexes = [...thinkingNodes, ...foldedElsewhere]
      .map((node) => processThinkingSources.get(node))
      .filter((source): source is { assistant: AssistantMessageElement; index: number } => source !== undefined && source.assistant === assistant)
      .map((source) => source.index)
    const expectedCount = assistantThinkingChunks(assistant).length
    const startIndex = directNodes.length >= expectedCount ? 0 : (Math.max(-1, ...knownIndexes) + 1)
    directNodes.forEach((node, index) => thinkingIndexByNode.set(node, startIndex + index))
    thinkingIndexes.set(assistant, startIndex + directNodes.length)
  })
  const sourceAssistantForNode = (node: HTMLElement, renderedAssistant: AssistantMessageElement) => (
    previousByNode.get(node)?.sourceAssistant
      ?? processNodeOwners.get(node)
      ?? renderedAssistant
  )

  return assistants.flatMap((renderedAssistant) => (
    Array.from(renderedAssistant.querySelectorAll<HTMLElement>(PROCESS_DETAIL_NODE_SELECTOR))
      .filter((node) => {
        const owner = sourceAssistantForNode(node, renderedAssistant)
        return isFoldableProcessTimelineNode(node, previousByNode.has(node) || owner === renderedAssistant)
      })
      .map((node) => {
        const sourceAssistant = sourceAssistantForNode(node, renderedAssistant)
        const previous = previousByNode.get(node)
        if (isProcessNodeKind(node, 'thinking-block')) {
          const previousSource = processThinkingSources.get(node)
          const index = previousSource?.assistant === sourceAssistant
            ? previousSource.index
            : thinkingIndexByNode.get(node) ?? thinkingIndexes.get(sourceAssistant) ?? 0
          if (!previousSource || previousSource.assistant !== sourceAssistant || previousSource.index !== index) {
            thinkingIndexes.set(sourceAssistant, Math.max(thinkingIndexes.get(sourceAssistant) ?? 0, index + 1))
            processThinkingSources.set(node, { assistant: sourceAssistant, index })
          }
        }
        const item = previous ?? {
          node,
          sourceAssistant,
          sourceParent: node.parentElement,
          sourceNextSibling: node.nextSibling,
        }
        processNodeOwners.set(node, sourceAssistant)
        return item
      })
  ))
}

export function selectFoldableProcessItems<T>(
  items: T[],
  isFinalSummary: (item: T) => boolean,
  isMarkdown: (item: T) => boolean,
  canFoldMarkdown: boolean,
) {
  return items.filter((item) => !isFinalSummary(item) && (!isMarkdown(item) || canFoldMarkdown))
}

export function collectFoldableProcessNodes(
  assistants: AssistantMessageElement[],
  finalSummaryMarkdown: HTMLElement | null,
  canFoldMarkdown: boolean,
) {
  return collectFoldableProcessNodesFromItems(
    collectProcessTimeline(assistants),
    finalSummaryMarkdown,
    canFoldMarkdown,
  )
}

/** 已收集的时间线 → 可折叠项，避免同一回合重复扫描 DOM。 */
export function collectFoldableProcessNodesFromItems<T extends { node: HTMLElement; sourceAssistant: AssistantMessageElement }>(
  items: T[],
  finalSummaryMarkdown: HTMLElement | null,
  canFoldMarkdown: boolean,
) {
  return selectFoldableProcessItems(
    items,
    (item) => item.node === finalSummaryMarkdown,
    (item) => isProcessNodeKind(item.node, 'markdown-block'),
    canFoldMarkdown,
  )
}

/**
 * 按中间 Markdown 切分回合时间线：每段连续过程项（thinking/工具/subagent 卡）各归一个
 * 内层 stage，中间 Markdown 是组内不折叠的 detail 段。
 */
export function splitProcessStageSections<T>(items: T[], isMarkdown: (item: T) => boolean): ProcessStageSection<T>[] {
  const sections: ProcessStageSection<T>[] = []
  let processItems: T[] = []

  const closeProcess = () => {
    if (processItems.length === 0) return
    sections.push({ kind: 'stage', items: processItems })
    processItems = []
  }

  for (const item of items) {
    if (isMarkdown(item)) {
      closeProcess()
      sections.push({ kind: 'detail', items: [item] })
    } else {
      processItems.push(item)
    }
  }
  closeProcess()
  return sections
}

/**
 * 段内含任何工具行（含 subagent / 生图卡这类不可分组工具）才需要 stage 聚合头；
 * 纯思考段没有工具统计可聚合，直接挂 body 不折叠。
 */
export function processSectionNeedsStage<T extends { node: HTMLElement }>(items: T[]) {
  return items.some(({ node }) => isProcessNodeKind(node, 'tool-message'))
}

export function processBodyHasContent(group: ProcessGroupElement) {
  return Boolean(group.querySelector<HTMLElement>(`${PROCESS_BODY_SELECTOR} ${PROCESS_DETAIL_NODE_SELECTOR}`))
}

export function groupedProcessNodes(group: ProcessGroupElement): GroupedProcessNode[] {
  return groupedProcessNodeSequences.get(group)
    ?? Array.from(group.querySelectorAll<HTMLElement>(`${PROCESS_BODY_SELECTOR} ${PROCESS_DETAIL_NODE_SELECTOR}`))
      .filter((node) => node.closest(PROCESS_GROUP_SELECTOR) === group)
      .map((node) => ({
        node,
        sourceAssistant: processNodeOwners.get(node)
          ?? group.closest<AssistantMessageElement>('assistant-message, .qf-assistant-message')
          ?? group.parentElement as AssistantMessageElement,
        sourceParent: group.parentElement,
        sourceNextSibling: group,
      }))
}

export function assistantProcessSourceHasVisibleError(
  message: (MessageWithUsage & { stopReason?: string; errorMessage?: string }) | undefined,
) {
  const stopReason = message?.stopReason
  return (stopReason === 'error' || stopReason === 'aborted')
    && typeof message?.errorMessage === 'string'
    && message.errorMessage.trim().length > 0
}

export function updateEmptyProcessSources(assistants: AssistantMessageElement[]) {
  for (const assistant of assistants) {
    const hasVisibleContent = assistantProcessSourceHasVisibleError(assistant.message) || Boolean(
      Array.from(assistant.querySelectorAll<HTMLElement>('.qf-markdown-block, .qf-thinking-block, .qf-tool-message, markdown-block, thinking-block, tool-message, .quickforge-process-group, .quickforge-approval-card'))
        .some((node) => node.closest(MESSAGE_LIST_SCOPE_SELECTOR) === assistantMessageList(assistant)),
    )
    assistant.classList.toggle('quickforge-process-source-empty', !hasVisibleContent)
  }
}

/** 折叠节点在其来源 assistant `message.content` 里的源序号；对不上时保持收集顺序。 */
function contentPartIndex(node: HTMLElement, assistant: AssistantMessageElement) {
  const content = assistant.message?.content
  if (!Array.isArray(content)) return null
  if (isProcessNodeKind(node, 'thinking-block')) {
    const source = processThinkingSources.get(node)
    if (!source || source.assistant !== assistant) return null
    let seen = 0
    for (let index = 0; index < content.length; index += 1) {
      const chunk = content[index]
      if (!isRecord(chunk) || chunk.type !== 'thinking') continue
      if (typeof chunk.thinking !== 'string' || chunk.thinking.trim() === '') continue
      if (seen === source.index) return index
      seen += 1
    }
    return null
  }
  if (isProcessNodeKind(node, 'tool-message')) {
    const id = (node as ToolMessageElement).toolCall?.id
    if (!id) return null
    const index = content.findIndex((chunk) => (
      isRecord(chunk) && chunk.type === 'toolCall' && chunk.id === id
    ))
    return index >= 0 ? index : null
  }
  if (isProcessNodeKind(node, 'markdown-block')) {
    const text = (node.textContent ?? '').trim()
    if (!text) return null
    const index = content.findIndex((chunk) => (
      isRecord(chunk) && chunk.type === 'text' && typeof chunk.text === 'string' && chunk.text.trim() === text
    ))
    return index >= 0 ? index : null
  }
  return null
}

/**
 * 全量重建时按来源消息的 content 序号把同一 assistant 内的节点排回渲染源序，
 * 避免先被折走的思考块落到后插入的工具行后面；对不上序号的节点保持收集顺序。
 */
export function orderRestoredProcessNodes<T extends { node: HTMLElement; sourceAssistant: AssistantMessageElement }>(
  nodes: T[],
  assistants: AssistantMessageElement[],
) {
  const assistantOrder = new Map(assistants.map((assistant, index) => [assistant, index]))
  return nodes
    .map((node, index) => ({ node, index }))
    .sort((left, right) => {
      const assistantDelta = (assistantOrder.get(left.node.sourceAssistant) ?? 0)
        - (assistantOrder.get(right.node.sourceAssistant) ?? 0)
      if (assistantDelta !== 0) return assistantDelta
      if (left.node.sourceAssistant !== right.node.sourceAssistant) return left.index - right.index
      const leftPart = contentPartIndex(left.node.node, left.node.sourceAssistant)
      const rightPart = contentPartIndex(right.node.node, right.node.sourceAssistant)
      if (leftPart === null || rightPart === null || leftPart === rightPart) return left.index - right.index
      return leftPart - rightPart
    })
    .map(({ node }) => node)
}
