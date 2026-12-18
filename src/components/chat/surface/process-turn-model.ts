import { t } from '@/lib/i18n'
import type { MessageWithUsage } from '../chat-utils'
import {
  FILE_EDIT_TOOL_NAMES,
  type ProcessDisplayMode,
  type ProcessStageSummary,
  isRecord,
  numberFromUnknown,
  processGroupDefaultExpanded,
  timestampFromUnknown,
} from '../panel-decoration/process-folding/state'
import {
  assistantProcessSourceHasVisibleError,
  splitProcessStageSections,
} from '../panel-decoration/process-folding/dom-queries'
import {
  formatProcessDuration,
  processFinishedAtFromMessages,
  processStatusLabel,
} from '../panel-decoration/process-folding/summary'
import type {
  AgentTool,
  AssistantMessage as AssistantMessageType,
  ToolResultMessage,
} from './ChatTypes'
import { assistantContentParts, type AssistantContentPart } from './content-parts'
import { resolveProcessGroupFinishedAt } from './process-expanded-store'

const PROCESS_THINKING_HINT_MAX_CHARS = 500

export type TurnAssistantInput = {
  rowIndex: number
  rowKey: string
  messageIndex?: number
  message: AssistantMessageType
  isStreaming: boolean
  hidePendingToolCalls: boolean
}

export type ProcessTimelineItem = {
  itemKey: string
  part: AssistantContentPart
  assistantIndex: number
  assistantMessage: AssistantMessageType
  isStreaming: boolean
  isLiveThinking: boolean
  tool?: AgentTool
  toolResult?: ToolResultMessage
  toolPending: boolean
  toolAborted: boolean
}

export type ProcessStagePlan = {
  kind: 'stage' | 'detail'
  stageIndex: number
  items: ProcessTimelineItem[]
  needsStageWrapper: boolean
  stageSummary: ProcessStageSummary
  isStreaming: boolean
}

export type { ProcessDisplayMode }

export type ProcessGroupPlacement = 'top' | 'action-bar' | 'panel'

export type TurnProcessGroupPlan = {
  turnKey: string
  turnIndex: number
  isStreaming: boolean
  defaultExpanded: boolean
  placement: ProcessGroupPlacement
  label: string
  sections: ProcessStagePlan[]
  itemCount: number
}

export type AssistantRowProcessPlan = {
  processGroup: TurnProcessGroupPlan | null
  visiblePartKeys: ReadonlySet<string> | null
  finalSummaryPartKey: string | null
  isProcessSourceEmpty: boolean
}

export type ProcessPlanCacheEntry = {
  scopeKey: string
  turnKey: string
  processDisplayMode: ProcessDisplayMode
  isStreaming: boolean
  messages: AssistantMessageType[]
  rowKeys: string[]
  tools: AgentTool[] | undefined
  toolsByName: ReadonlyMap<string, AgentTool> | undefined
  toolSignature: string
  plans: AssistantRowProcessPlan[]
}

const historicalTurnPlanCache = new WeakMap<AssistantMessageType, ProcessPlanCacheEntry>()

function toolTimingFromResult(result: ToolResultMessage | undefined) {
  if (!result || !isRecord(result.details)) return undefined
  const timing = result.details.quickforgeTiming
  if (!isRecord(timing)) return undefined
  return {
    startedAt: numberFromUnknown(timing.startedAt),
    finishedAt: numberFromUnknown(timing.finishedAt),
    durationMs: numberFromUnknown(timing.durationMs),
  }
}

function toolResultStartedAt(result: ToolResultMessage | undefined): number | undefined {
  return toolTimingFromResult(result)?.startedAt
}

function toolResultFinishedAt(result: ToolResultMessage | undefined): number | undefined {
  const timing = toolTimingFromResult(result)
  if (timing?.finishedAt !== undefined) return timing.finishedAt
  if (timing?.startedAt !== undefined && timing.durationMs !== undefined) {
    return timing.startedAt + timing.durationMs
  }
  return undefined
}

function isThinkingPartLive(
  message: AssistantMessageType,
  partIndex: number,
  isStreaming: boolean,
): boolean {
  if (!isStreaming) return false
  const content = message.content
  if (!Array.isArray(content) || content.length === 0) return false
  if (partIndex !== content.length - 1) return false
  const chunk = content[partIndex]
  if (!chunk || chunk.type !== 'thinking') return false
  const signature = (chunk as { thinkingSignature?: unknown }).thinkingSignature
  return !(typeof signature === 'string' && signature !== '')
}

function editedFilePathForTool(item: ProcessTimelineItem): string | undefined {
  if (item.part.kind !== 'toolCall') return undefined
  const toolName = item.tool?.name || item.part.call.name
  if (!FILE_EDIT_TOOL_NAMES.has(toolName)) return undefined
  const argumentPath = isRecord(item.part.call.arguments) ? item.part.call.arguments.path : undefined
  if (typeof argumentPath === 'string' && argumentPath.trim()) return argumentPath.trim()
  const details = isRecord(item.toolResult?.details) ? item.toolResult.details : undefined
  const resultPath = details?.path
  return typeof resultPath === 'string' && resultPath.trim() ? resultPath.trim() : undefined
}

/** 汇总单个阶段内工具调用数、命令数、修改文件数与错误数。 */
export function summarizeStageToolItems(items: readonly ProcessTimelineItem[]): ProcessStageSummary {
  let toolCallCount = 0
  let commandCount = 0
  let errorCount = 0
  const editedPaths = new Set<string>()
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item.part.kind !== 'toolCall') continue
    toolCallCount += 1
    const toolName = item.tool?.name || item.part.call.name
    if (toolName === 'run_command') commandCount += 1
    const editedPath = editedFilePathForTool(item)
    if (editedPath) editedPaths.add(editedPath)
    if (item.toolAborted || item.toolResult?.isError === true) errorCount += 1
  }
  return {
    toolCallCount,
    commandCount,
    editedFileCount: editedPaths.size,
    errorCount,
  }
}

/** 提取思考正文最后一个非空段及其行号（与旧 DOM 尾行提示保持一致）。 */
export function extractLatestThinkingSegment(content: string): { lineIndex: number; text: string } | null {
  let end = content.length
  while (end >= 0) {
    const breakPos = end > 0 ? content.lastIndexOf('\n', end - 1) : -1
    const trimmed = content.slice(breakPos + 1, end).trim()
    if (trimmed) {
      let lineIndex = 0
      for (let i = 0; i <= breakPos; i += 1) {
        if (content.charCodeAt(i) === 10) lineIndex += 1
      }
      const text = trimmed.length <= PROCESS_THINKING_HINT_MAX_CHARS
        ? trimmed
        : Array.from(trimmed).slice(0, PROCESS_THINKING_HINT_MAX_CHARS).join('')
      return { lineIndex, text }
    }
    if (breakPos < 0) break
    end = breakPos
  }
  return null
}

function findFinalSummaryPartKey(
  parts: readonly AssistantContentPart[],
  isTurnStreaming: boolean,
): string | null {
  let lastNonEmptyTextIndex = -1
  let lastTextIndex = -1
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (part.kind !== 'text') continue
    lastTextIndex = i
    if (part.text.trim().length > 0) lastNonEmptyTextIndex = i
  }
  const chosenIndex = lastNonEmptyTextIndex >= 0 ? lastNonEmptyTextIndex : lastTextIndex
  if (chosenIndex < 0) return null
  if (isTurnStreaming && chosenIndex < parts.length - 1) return null
  return parts[chosenIndex].key
}

function computeProcessGroupLabel(
  scopeKey: string,
  turnKey: string,
  assistants: readonly TurnAssistantInput[],
  items: readonly ProcessTimelineItem[],
  isTurnStreaming: boolean,
): string {
  let startedAt: number | undefined
  let computedFinishedAt: number | undefined

  const recordStart = (value: number | undefined) => {
    if (value !== undefined) startedAt = startedAt === undefined ? value : Math.min(startedAt, value)
  }
  const recordFinish = (value: number | undefined) => {
    if (value !== undefined) computedFinishedAt = computedFinishedAt === undefined ? value : Math.max(computedFinishedAt, value)
  }

  const rawMessages = assistants.map((entry) => entry.message as unknown as MessageWithUsage)
  for (let i = 0; i < assistants.length; i += 1) recordStart(timestampFromUnknown(assistants[i].message.timestamp))
  recordFinish(processFinishedAtFromMessages(rawMessages))

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item.part.kind !== 'toolCall') continue
    recordStart(toolResultStartedAt(item.toolResult))
    recordFinish(toolResultFinishedAt(item.toolResult))
  }

  const finishedAt = resolveProcessGroupFinishedAt(scopeKey, turnKey, computedFinishedAt, isTurnStreaming)
  const duration = startedAt !== undefined ? formatProcessDuration(Math.max(0, finishedAt - startedAt)) : ''
  let stopReason: string | undefined
  for (let i = assistants.length - 1; i >= 0; i -= 1) {
    if (assistants[i].message.stopReason) {
      stopReason = assistants[i].message.stopReason
      break
    }
  }
  const status = stopReason === 'error'
    ? t('processFailed')
    : stopReason === 'aborted'
      ? t('processAborted')
      : isTurnStreaming ? t('processExecuting') : t('processExecuted')
  return processStatusLabel(status, duration)
}

function buildTurnToolSignature(
  assistants: readonly TurnAssistantInput[],
  pendingToolCalls: ReadonlySet<string> | undefined,
  toolResultsById: Map<string, ToolResultMessage>,
): string {
  const parts: string[] = []
  for (let i = 0; i < assistants.length; i += 1) {
    const content = assistants[i].message.content
    if (!Array.isArray(content)) continue
    for (let j = 0; j < content.length; j += 1) {
      const chunk = content[j]
      if (!chunk || chunk.type !== 'toolCall') continue
      const id = chunk.id
      const result = toolResultsById.get(id)
      const pending = pendingToolCalls?.has(id) ? '1' : '0'
      const resultMark = result
        ? `${result.timestamp}:${result.isError ? 'e' : 'o'}:${Array.isArray(result.content) ? result.content.length : 0}`
        : 'n'
      parts.push(`${id}:${pending}:${resultMark}`)
    }
  }
  return parts.join('|')
}

function sameMessagesArray(a: readonly AssistantMessageType[], b: readonly TurnAssistantInput[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i].message) return false
  }
  return true
}

function sameRowKeys(a: readonly string[], b: readonly TurnAssistantInput[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i].rowKey) return false
  }
  return true
}

function resolveTurnKey(scopeKey: string, firstEntry: TurnAssistantInput): string {
  const firstMessage = firstEntry.message
  const rawId = (firstMessage as { id?: unknown }).id
  if (typeof rawId === 'string' && rawId.trim()) {
    return `scope:${scopeKey}:id:${rawId.trim()}`
  }
  const firstTimestamp = timestampFromUnknown(firstMessage.timestamp)
  if (firstEntry.messageIndex !== undefined) {
    return `scope:${scopeKey}:msg:${firstEntry.messageIndex}:started:${firstTimestamp ?? 'unknown'}`
  }
  return `scope:${scopeKey}:row:${firstEntry.rowKey}:started:${firstTimestamp ?? 'unknown'}`
}

/**
 * 将一段连续的助手消息回合投影为 React 原生过程折叠计划，并复用未变动历史回合的对象引用。
 */
export function buildTurnProcessPlans(params: {
  scopeKey: string
  turns: Array<{
    turnIndex: number
    assistants: TurnAssistantInput[]
    isTurnStreaming: boolean
  }>
  tools?: AgentTool[]
  toolsByName?: ReadonlyMap<string, AgentTool>
  pendingToolCalls?: ReadonlySet<string>
  toolResultsById: Map<string, ToolResultMessage>
  processDisplayMode?: ProcessDisplayMode
}): Map<number, AssistantRowProcessPlan> {
  const {
    scopeKey,
    turns,
    tools,
    toolsByName,
    pendingToolCalls,
    toolResultsById,
    processDisplayMode = 'standard',
  } = params
  const plansByRowIndex = new Map<number, AssistantRowProcessPlan>()

  for (let tIdx = 0; tIdx < turns.length; tIdx += 1) {
    const { turnIndex, assistants, isTurnStreaming } = turns[tIdx]
    if (assistants.length === 0) continue

    const firstEntry = assistants[0]
    const firstMessage = firstEntry.message
    const turnKey = resolveTurnKey(scopeKey, firstEntry)
    const toolSignature = buildTurnToolSignature(assistants, pendingToolCalls, toolResultsById)

    const cached = !isTurnStreaming ? historicalTurnPlanCache.get(firstMessage) : undefined
    if (
      cached
      && !cached.isStreaming
      && cached.scopeKey === scopeKey
      && cached.turnKey === turnKey
      && cached.processDisplayMode === processDisplayMode
      && cached.tools === tools
      && cached.toolsByName === toolsByName
      && cached.toolSignature === toolSignature
      && sameMessagesArray(cached.messages, assistants)
      && sameRowKeys(cached.rowKeys, assistants)
    ) {
      for (let i = 0; i < assistants.length; i += 1) {
        plansByRowIndex.set(assistants[i].rowIndex, cached.plans[i])
      }
      continue
    }

    const partsByAssistant = assistants.map((entry) =>
      assistantContentParts(entry.message, {
        hidePendingToolCalls: entry.hidePendingToolCalls,
        pendingToolCalls,
        toolResultsById,
        isStreaming: entry.isStreaming,
      }),
    )

    const canFoldMarkdown = assistants.length > 1 || partsByAssistant.some((parts) => (
      parts.some((part) => part.kind === 'thinking' || part.kind === 'toolCall')
    ))

    const saveCache = (plans: AssistantRowProcessPlan[]) => {
      if (isTurnStreaming) return
      historicalTurnPlanCache.set(firstMessage, {
        scopeKey,
        turnKey,
        processDisplayMode,
        isStreaming: false,
        messages: assistants.map((a) => a.message),
        rowKeys: assistants.map((a) => a.rowKey),
        tools,
        toolsByName,
        toolSignature,
        plans,
      })
    }

    const turnPlans: AssistantRowProcessPlan[] = []
    if (!canFoldMarkdown) {
      for (let i = 0; i < assistants.length; i += 1) {
        const plan: AssistantRowProcessPlan = {
          processGroup: null,
          visiblePartKeys: null,
          finalSummaryPartKey: null,
          isProcessSourceEmpty: false,
        }
        turnPlans.push(plan)
        plansByRowIndex.set(assistants[i].rowIndex, plan)
      }
      saveCache(turnPlans)
      continue
    }

    const lastAssistantIdx = assistants.length - 1
    const finalSummaryPartKey = findFinalSummaryPartKey(partsByAssistant[lastAssistantIdx], isTurnStreaming)

    const timelineItems: ProcessTimelineItem[] = []
    for (let aIdx = 0; aIdx < assistants.length; aIdx += 1) {
      const entry = assistants[aIdx]
      const parts = partsByAssistant[aIdx]
      for (let pIdx = 0; pIdx < parts.length; pIdx += 1) {
        const part = parts[pIdx]
        if (aIdx === lastAssistantIdx && part.key === finalSummaryPartKey) continue
        if (part.kind === 'toolCall') {
          const tool = toolsByName
            ? toolsByName.get(part.call.name)
            : tools?.find((candidate) => candidate.name === part.call.name)
          const toolResult = toolResultsById.get(part.call.id)
          const toolPending = pendingToolCalls?.has(part.call.id) ?? false
          const toolAborted = entry.message.stopReason === 'aborted' && !toolResult
          timelineItems.push({
            itemKey: `${entry.rowKey}:${part.key}`,
            part,
            assistantIndex: aIdx,
            assistantMessage: entry.message,
            isStreaming: entry.isStreaming,
            isLiveThinking: false,
            tool,
            toolResult,
            toolPending,
            toolAborted,
          })
        } else {
          timelineItems.push({
            itemKey: `${entry.rowKey}:${part.key}`,
            part,
            assistantIndex: aIdx,
            assistantMessage: entry.message,
            isStreaming: entry.isStreaming,
            isLiveThinking: part.kind === 'thinking'
              ? isThinkingPartLive(entry.message, part.index, entry.isStreaming)
              : false,
            toolPending: false,
            toolAborted: false,
          })
        }
      }
    }

    if (timelineItems.length === 0) {
      for (let i = 0; i < assistants.length; i += 1) {
        const hasVisibleParts = partsByAssistant[i].length > 0
        const hasErrorOrAborted = assistantProcessSourceHasVisibleError(assistants[i].message as unknown as MessageWithUsage & { stopReason?: string; errorMessage?: string })
          || assistants[i].message.stopReason === 'aborted'
        const plan: AssistantRowProcessPlan = {
          processGroup: null,
          visiblePartKeys: null,
          finalSummaryPartKey: i === lastAssistantIdx ? finalSummaryPartKey : null,
          isProcessSourceEmpty: !hasVisibleParts && !hasErrorOrAborted,
        }
        turnPlans.push(plan)
        plansByRowIndex.set(assistants[i].rowIndex, plan)
      }
      saveCache(turnPlans)
      continue
    }

    const rawSections = splitProcessStageSections(timelineItems, (item) => item.part.kind === 'text')
    let stageOrdinal = 0
    const sections: ProcessStagePlan[] = rawSections.map((section, sectionIdx) => {
      const needsStageWrapper = section.kind === 'stage'
        && section.items.some((item) => item.part.kind === 'toolCall')
      const stageIndex = needsStageWrapper ? stageOrdinal++ : -1
      const stageSummary = needsStageWrapper
        ? summarizeStageToolItems(section.items)
        : { toolCallCount: 0, commandCount: 0, editedFileCount: 0, errorCount: 0 }
      const stageStreaming = isTurnStreaming && sectionIdx === rawSections.length - 1
      return {
        kind: section.kind,
        stageIndex,
        items: section.items,
        needsStageWrapper,
        stageSummary,
        isStreaming: stageStreaming,
      }
    })

    const hasNonEmptyFinalSummary = Boolean(
      finalSummaryPartKey && partsByAssistant[lastAssistantIdx].some(
        (part) => part.key === finalSummaryPartKey && part.kind === 'text' && part.text.trim().length > 0,
      ),
    )
    const hasTurnErrorOrAborted = assistants.some((entry) => (
      assistantProcessSourceHasVisibleError(entry.message as unknown as MessageWithUsage & { stopReason?: string; errorMessage?: string })
      || entry.message.stopReason === 'error'
      || entry.message.stopReason === 'aborted'
    ))
    const placement: ProcessGroupPlacement = processDisplayMode === 'bot-panel'
      ? 'panel'
      : processDisplayMode === 'result-first'
        && !isTurnStreaming
        && hasNonEmptyFinalSummary
        && !hasTurnErrorOrAborted
        ? 'action-bar'
        : 'top'
    const groupPlan: TurnProcessGroupPlan = {
      turnKey,
      turnIndex,
      isStreaming: isTurnStreaming,
      defaultExpanded: processGroupDefaultExpanded(isTurnStreaming, processDisplayMode),
      placement,
      label: computeProcessGroupLabel(scopeKey, turnKey, assistants, timelineItems, isTurnStreaming),
      sections,
      itemCount: timelineItems.length,
    }
    const groupOwnerIdx = placement === 'top' ? 0 : lastAssistantIdx

    for (let aIdx = 0; aIdx < assistants.length; aIdx += 1) {
      const entry = assistants[aIdx]
      const ownsProcessGroup = aIdx === groupOwnerIdx
      const isLast = aIdx === lastAssistantIdx
      const visibleKeys = isLast && finalSummaryPartKey ? new Set<string>([finalSummaryPartKey]) : new Set<string>()
      const hasErrorOrAborted = assistantProcessSourceHasVisibleError(entry.message as unknown as MessageWithUsage & { stopReason?: string; errorMessage?: string })
        || entry.message.stopReason === 'aborted'
      const isProcessSourceEmpty = !ownsProcessGroup && visibleKeys.size === 0 && !hasErrorOrAborted
      const plan: AssistantRowProcessPlan = {
        processGroup: ownsProcessGroup ? groupPlan : null,
        visiblePartKeys: visibleKeys,
        finalSummaryPartKey: isLast ? finalSummaryPartKey : null,
        isProcessSourceEmpty,
      }
      turnPlans.push(plan)
      plansByRowIndex.set(entry.rowIndex, plan)
    }
    saveCache(turnPlans)
  }

  return plansByRowIndex
}
