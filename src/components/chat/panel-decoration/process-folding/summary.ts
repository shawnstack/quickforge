import type { MessageWithUsage } from '../../chat-utils'
import { t } from '@/lib/i18n'
import { groupedProcessNodes, isProcessNodeKind } from './dom-queries'
import {
  type AssistantMessageElement,
  FILE_EDIT_TOOL_NAMES,
  type ProcessGroupElement,
  type ProcessStageSummary,
  type ToolMessageElement,
  isRecord,
  numberFromUnknown,
  timestampFromUnknown,
} from './state'

function toolTimingFromResult(result: unknown) {
  if (!isRecord(result)) return undefined
  const details = result.details
  if (!isRecord(details)) return undefined
  const timing = details.quickforgeTiming
  if (!isRecord(timing)) return undefined

  const startedAt = numberFromUnknown(timing.startedAt)
  const finishedAt = numberFromUnknown(timing.finishedAt)
  const durationMs = numberFromUnknown(timing.durationMs)
  return { startedAt, finishedAt, durationMs }
}

function toolMessageFinishedAt(toolMessage: ToolMessageElement): number | undefined {
  const resultTiming = toolTimingFromResult(toolMessage.result)
  if (resultTiming?.finishedAt !== undefined) return resultTiming.finishedAt
  if (resultTiming?.startedAt !== undefined && resultTiming.durationMs !== undefined) {
    return resultTiming.startedAt + resultTiming.durationMs
  }
  return undefined
}

function toolMessageStartedAt(toolMessage: ToolMessageElement): number | undefined {
  return toolTimingFromResult(toolMessage.result)?.startedAt
}

function messageProcessFinishedAt(message: MessageWithUsage) {
  if (!isRecord(message.details)) return undefined
  return timestampFromUnknown(message.details.quickforgeProcessFinishedAt)
}

export function processFinishedAtFromMessages(messages: MessageWithUsage[]) {
  const finishedTimes = messages
    .map(messageProcessFinishedAt)
    .filter((value): value is number => value !== undefined)
  return finishedTimes.length > 0 ? Math.max(...finishedTimes) : undefined
}

export function formatProcessDuration(durationMs?: number) {
  if (durationMs === undefined || durationMs < 1000) return ''
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0
    ? t('processDurationMinutesSeconds', { minutes, seconds })
    : t('processDurationSeconds', { seconds })
}

export function toolNameFromMessage(toolMessage: ToolMessageElement) {
  return toolMessage.tool?.name || toolMessage.toolCall?.name || ''
}

export function isProcessToolsGroupMember(toolName: string, result?: unknown) {
  const details = isRecord(result) && isRecord(result.details) ? result.details : undefined
  if (toolName === 'run_subagent' || toolName === 'run_workflow') return false
  if (toolName === 'run_command' && details?.background === true && details?.running !== false) return false
  return true
}

export function isGroupableProcessTool(node: HTMLElement) {
  const toolMessage = node as ToolMessageElement
  return isProcessNodeKind(node, 'tool-message')
    && isProcessToolsGroupMember(toolNameFromMessage(toolMessage), toolMessage.result)
}

function toolMessageIsError(toolMessage: ToolMessageElement) {
  if (toolMessage.aborted) return true
  return isRecord(toolMessage.result) && toolMessage.result.isError === true
}

function toolMessageEditedFilePath(toolMessage: ToolMessageElement) {
  if (!FILE_EDIT_TOOL_NAMES.has(toolNameFromMessage(toolMessage))) return undefined

  const argumentPath = toolMessage.toolCall?.arguments?.path
  if (typeof argumentPath === 'string' && argumentPath.trim()) return argumentPath.trim()

  const resultDetails = isRecord(toolMessage.result) ? toolMessage.result.details : undefined
  const resultPath = isRecord(resultDetails) ? resultDetails.path : undefined
  return typeof resultPath === 'string' && resultPath.trim() ? resultPath.trim() : undefined
}

export function summarizeProcessStageTools(toolMessages: ArrayLike<ToolMessageElement>): ProcessStageSummary {
  const messages = Array.from(toolMessages)
  const editedPaths = messages.map(toolMessageEditedFilePath)
  const editedFilePaths = new Set(editedPaths.filter((path): path is string => Boolean(path)))
  return {
    toolCallCount: messages.length,
    commandCount: messages.filter((message) => toolNameFromMessage(message) === 'run_command').length,
    editedFileCount: editedFilePaths.size,
    errorCount: messages.filter(toolMessageIsError).length,
  }
}

export function processStageLabel(summary: ProcessStageSummary, isStreaming: boolean) {
  const details: string[] = []
  if (summary.toolCallCount > 0) details.push(t('processGroupToolsCalled', { count: summary.toolCallCount }))
  if (summary.commandCount > 0) details.push(t('processGroupCommandsRan', { count: summary.commandCount }))
  if (summary.editedFileCount > 0) details.push(t('processGroupFilesEdited', { count: summary.editedFileCount }))
  if (summary.errorCount > 0) details.push(t('processToolsFailedCount', { count: summary.errorCount }))
  const status = isStreaming ? t('processExecuting') : t('processExecuted')
  return details.length > 0 ? `${status}  ${details.join(' · ')}` : status
}

export function processStatusLabel(status: string, duration: string) {
  return [status, duration].filter(Boolean).join(' · ')
}

export function processGroupLabel(
  assistants: AssistantMessageElement[],
  group: ProcessGroupElement,
  isAgentStreaming: boolean,
) {
  const groupedNodes = groupedProcessNodes(group).map(({ node }) => node)
  const toolMessages = groupedNodes.filter(
    (node): node is ToolMessageElement => isProcessNodeKind(node, 'tool-message'),
  )
  const starts = [
    ...assistants.map((assistant) => timestampFromUnknown(assistant.message?.timestamp)),
    ...toolMessages.map(toolMessageStartedAt),
  ].filter((value): value is number => value !== undefined)
  const finishedTimes = [
    processFinishedAtFromMessages(assistants.map((assistant) => assistant.message ?? {})),
    ...toolMessages.map(toolMessageFinishedAt),
  ].filter((value): value is number => value !== undefined)
  const startedAt = starts.length > 0 ? Math.min(...starts) : undefined
  let finishedAt = finishedTimes.length > 0 ? Math.max(...finishedTimes) : undefined

  if (isAgentStreaming) {
    finishedAt = Date.now()
  } else {
    const cachedFinishedAt = timestampFromUnknown(group.dataset.quickforgeFinishedAt)
    if (cachedFinishedAt !== undefined && cachedFinishedAt > 0) {
      finishedAt = cachedFinishedAt
    } else {
      finishedAt = finishedAt ?? Date.now()
      group.dataset.quickforgeFinishedAt = String(finishedAt)
    }
  }

  const duration = startedAt !== undefined && finishedAt !== undefined
    ? formatProcessDuration(Math.max(0, finishedAt - startedAt))
    : ''
  const stopReason = [...assistants].reverse().find((assistant) => assistant.message?.stopReason)?.message?.stopReason
  const status = stopReason === 'error'
    ? t('processFailed')
    : stopReason === 'aborted'
      ? t('processAborted')
      : isAgentStreaming
        ? t('processExecuting')
        : t('processExecuted')
  return processStatusLabel(status, duration)
}
