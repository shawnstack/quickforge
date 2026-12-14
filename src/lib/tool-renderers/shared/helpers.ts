import { t } from '@/lib/i18n'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import { type QuickForgeToolTiming } from '@/lib/tool-execution-events'
import { formatManageGlobalMemoryOutput } from '@/lib/global-memory-tool-output'

export type ToolResultLike = {
  toolCallId?: string
  isError?: boolean
  content?: Array<{ type: string; text?: string }>
  details?: unknown
}

export type ToolStatusKey = 'running' | 'done' | 'error' | 'called'

export type ToolDiffDetails = {
  format?: string
  path?: string
  addedLines?: number
  removedLines?: number
  oldLineCount?: number
  newLineCount?: number
  truncated?: boolean
  text?: string
}

export function toolStatus(result: ToolResultLike | undefined, isStreaming?: boolean): ToolStatusKey {
  const details = isRecord(result?.details) ? result.details : undefined
  if (
    result?.isError
    || details?.aborted === true
    || details?.timedOut === true
    || (typeof details?.code === 'number' && details.code !== 0)
  ) return 'error'
  if (details?.background === true && details?.running === true) return 'running'
  if (isStreaming) return 'running'
  return result ? 'done' : 'called'
}

export function stringifyValue(value: unknown) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') {
    try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
  }
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}

export function resultText(result: ToolResultLike | undefined) {
  return result?.content
    ?.filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n') ?? ''
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function commandStatusFromDetails(details: Record<string, unknown>, isStreaming?: boolean) {
  if (details.running === true || isStreaming) return t('toolCommandStatusRunning')
  const flags = [
    details.timedOut ? t('toolCommandStatusTimedOut') : null,
    details.aborted ? t('toolCommandStatusAborted') : null,
  ].filter(Boolean)
  const suffix = flags.length ? ` (${flags.join(', ')})` : ''
  const code = details.code ?? t('toolCommandExitCodeUnknown')
  const signal = typeof details.signal === 'string' && details.signal ? t('toolCommandSignalSuffix', { signal: details.signal }) : ''
  return `${t('toolCommandExitCode', { code: String(code) })}${signal}${suffix}`
}

function runCommandOutputFromDetails(params: Record<string, unknown> | undefined, details: unknown, isStreaming?: boolean) {
  const detailRecord = isRecord(details) ? details : undefined
  const command = typeof detailRecord?.command === 'string'
    ? detailRecord.command
    : typeof params?.command === 'string'
      ? params.command
      : ''
  if (!command || !detailRecord) return ''

  const stdout = typeof detailRecord?.stdout === 'string'
    ? detailRecord.stdout
    : typeof detailRecord?.stdout_preview === 'string'
      ? detailRecord.stdout_preview
      : ''
  const stderr = typeof detailRecord?.stderr === 'string'
    ? detailRecord.stderr
    : typeof detailRecord?.stderr_preview === 'string'
      ? detailRecord.stderr_preview
      : ''
  const hasOutput = Boolean(stdout || stderr)
  const hasStatus = detailRecord.running === true
    || detailRecord.code !== undefined
    || detailRecord.signal !== undefined
    || detailRecord.timedOut === true
    || detailRecord.aborted === true
  if (!hasOutput && !hasStatus && !isStreaming) return ''

  return [
    t('toolCommandLabel', { command }),
    commandStatusFromDetails(detailRecord, isStreaming),
    '',
    t('toolCommandStdoutLabel'),
    stdout || t('toolCommandEmptyOutput'),
    '',
    t('toolCommandStderrLabel'),
    stderr || t('toolCommandEmptyOutput'),
  ].join('\n')
}

export function toolOutputText(toolName: string, params: Record<string, unknown> | undefined, result: ToolResultLike | undefined, isStreaming?: boolean) {
  const output = resultText(result)
  if (toolName === 'manage_global_memory') {
    return formatManageGlobalMemoryOutput(result, isStreaming, t) || output
  }
  if (output) return output
  if (toolName === 'run_command') return runCommandOutputFromDetails(params, result?.details, isStreaming)
  return ''
}

export function detailsWithoutDiffText(details: unknown) {
  if (!details || typeof details !== 'object') return details
  const record = details as Record<string, unknown>
  const diff = record.diff
  if (!diff || typeof diff !== 'object') return details
  const { text: _text, ...diffSummary } = diff as Record<string, unknown>
  void _text
  return {
    ...record,
    diff: diffSummary,
  }
}

export function runtimeIdsFromDetails(details: unknown) {
  if (!details || typeof details !== 'object') return {}
  const record = details as Record<string, unknown>
  return {
    sessionId: typeof record.sessionId === 'string' ? record.sessionId : undefined,
    toolCallId: typeof record.toolCallId === 'string' ? record.toolCallId : undefined,
  }
}

export function formatDuration(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`

  const seconds = ms / 1000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  if (seconds < 60) return `${Math.round(seconds)}s`

  const minutes = Math.floor(seconds / 60)
  const restSeconds = Math.floor(seconds % 60).toString().padStart(2, '0')
  return `${minutes}m ${restSeconds}s`
}

export function elapsedMsFromTiming(timing: QuickForgeToolTiming | undefined) {
  if (!timing) return undefined
  if (typeof timing.durationMs === 'number') return timing.durationMs
  if (typeof timing.startedAt === 'number') return Date.now() - timing.startedAt
  return undefined
}

/** 渲染器共用的详细模式判断（输入/输出/原始 JSON 仅 detailed 模式展示）。 */
export function toolDisplayDetailed() {
  return getCachedToolDisplaySettings().toolDisplayMode === 'detailed'
}
