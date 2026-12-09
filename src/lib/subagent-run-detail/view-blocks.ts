import { isRecord, nonEmptyText } from './guards'
import { subagentRunModelLabel } from './payload'
import { type SubagentRunPayload } from './types'

export function subagentRunTraceMessagesForDisplay(
  payload: Pick<SubagentRunPayload, 'status' | 'errorSource' | 'errorMessage' | 'traceMessages'>,
): unknown[] {
  if (payload.status !== 'error' || payload.errorSource !== 'trace' || !payload.errorMessage) {
    return payload.traceMessages
  }
  const duplicateIndex = payload.traceMessages.findLastIndex((message) => (
    isRecord(message)
    && message.role === 'assistant'
    && (message.stopReason === 'error' || message.stopReason === 'aborted')
    && nonEmptyText(message.errorMessage) === payload.errorMessage
  ))
  if (duplicateIndex < 0) return payload.traceMessages
  return payload.traceMessages.map((message, index) => (
    index === duplicateIndex && isRecord(message)
      ? { ...message, stopReason: undefined, errorMessage: undefined }
      : message
  ))
}

type SubagentRunBodyBlock = 'task' | 'meta' | 'summary' | 'trace' | 'error' | 'output' | 'input' | 'details'

export function subagentRunBodyBlocks(
  payload: Pick<
    SubagentRunPayload,
    'task' | 'context' | 'expectedOutput' | 'model' | 'thinkingLevel' | 'status' | 'detailed' | 'traceMessages' | 'errorMessage' | 'errorSource' | 'output' | 'input' | 'details'
  >,
): SubagentRunBodyBlock[] {
  const blocks: SubagentRunBodyBlock[] = []
  if (payload.task || payload.context || payload.expectedOutput) blocks.push('task')
  if (subagentRunModelLabel(payload.model) || payload.thinkingLevel) blocks.push('meta')
  if (payload.detailed) blocks.push('summary')
  if (payload.traceMessages.length > 0) blocks.push('trace')
  if (payload.status === 'error') blocks.push('error')
  const outputDuplicatesError = payload.errorSource === 'output' && payload.output.trim() === payload.errorMessage.trim()
  if (payload.output && !outputDuplicatesError && (payload.traceMessages.length === 0 || payload.status === 'error')) {
    blocks.push('output')
  }
  if (payload.detailed && payload.input) blocks.push('input')
  if (payload.detailed && payload.details) blocks.push('details')
  return blocks
}
