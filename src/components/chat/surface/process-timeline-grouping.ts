import { t } from '@/lib/i18n'
import { formatDuration } from '@/lib/tool-renderers/shared/helpers'
import { isRecord, numberFromUnknown } from '../panel-decoration/process-folding/state'
import type { ProcessStagePlan, ProcessTimelineItem } from './process-turn-model'

export type ProcessToolKind = 'read' | 'write' | 'command' | 'other'
export type ProcessFilterMode = 'all' | 'key'

export const PROCESS_READ_ONLY_TOOL_NAMES = new Set([
  'read_file',
  'grep_files',
  'list_memory_notes',
  'read_memory_note',
  'read_skill_resource',
])

const PROCESS_WRITE_TOOL_NAMES = new Set([
  'edit_file',
  'write_file',
  'write_memory_note',
  'move_memory_note',
  'manage_global_memory',
])

const PROCESS_KEY_OTHER_TOOL_NAMES = new Set([
  'run_subagent',
  'run_workflow',
  'present_files',
])

const READ_BATCH_MIN_SIZE = 2
const READ_BATCH_PREVIEW_MAX_ITEMS = 3
const PROCESS_FILTER_MIN_TOOLS = 4

export function processToolKindOf(toolName: string): ProcessToolKind {
  if (PROCESS_READ_ONLY_TOOL_NAMES.has(toolName)) return 'read'
  if (PROCESS_WRITE_TOOL_NAMES.has(toolName)) return 'write'
  if (toolName === 'run_command') return 'command'
  return 'other'
}

function itemToolName(item: ProcessTimelineItem): string {
  if (item.part.kind !== 'toolCall') return ''
  return item.tool?.name || item.part.call.name
}

function itemToolPath(item: ProcessTimelineItem): string {
  if (item.part.kind !== 'toolCall') return ''
  const args = isRecord(item.part.call.arguments) ? item.part.call.arguments : undefined
  if (typeof args?.path === 'string' && args.path.trim()) return args.path.trim()
  const details = isRecord(item.toolResult?.details) ? item.toolResult.details : undefined
  if (typeof details?.path === 'string' && details.path.trim()) return details.path.trim()
  return ''
}

function normalizedCommandKey(command: string): string {
  const collapsed = command.replace(/\s+/g, ' ').trim()
  if (!collapsed) return ''
  const tokens = collapsed.split(' ')
  // Match on leading command + subcommand (e.g. `npm run`, `npx vitest`, `git status`)
  // so retrying the same check with adjusted flags still counts as healed.
  return tokens.slice(0, 2).join(' ').toLowerCase()
}

function itemRetrySignature(item: ProcessTimelineItem): string {
  const name = itemToolName(item)
  if (!name) return ''
  if (name === 'edit_file' || name === 'write_file') {
    const path = itemToolPath(item)
    return path ? `file:${path}` : `tool:${name}`
  }
  if (name === 'run_command') {
    const args = item.part.kind === 'toolCall' && isRecord(item.part.call.arguments)
      ? item.part.call.arguments
      : undefined
    const cmd = typeof args?.command === 'string' ? normalizedCommandKey(args.command) : ''
    return cmd ? `cmd:${cmd}` : 'cmd'
  }
  const path = itemToolPath(item)
  return path ? `tool:${name}:${path}` : `tool:${name}`
}

/**
 * 识别同一回合内「首次失败、但后续同类操作重试已通过」的工具调用，
 * 用于在时间线里淡化噪声红点并给出「已重试通过」语义标签。
 */
export function markHealedToolErrors(items: readonly ProcessTimelineItem[]): ReadonlySet<string> {
  const healed = new Set<string>()
  const succeededSignatures = new Set<string>()

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]
    if (item.part.kind !== 'toolCall') continue
    if (item.toolPending || item.toolAborted || !item.toolResult) continue

    const signature = itemRetrySignature(item)
    if (!signature) continue

    if (item.toolResult.isError === true) {
      if (succeededSignatures.has(signature)) healed.add(item.itemKey)
    } else {
      succeededSignatures.add(signature)
    }
  }

  return healed
}

export function isKeyProcessTimelineItem(
  item: ProcessTimelineItem,
  healedKeys: ReadonlySet<string>,
): boolean {
  if (item.part.kind === 'text') return true
  if (item.part.kind === 'thinking') return false
  const name = itemToolName(item)
  const kind = processToolKindOf(name)
  if (kind === 'write' || kind === 'command') return true
  if (PROCESS_KEY_OTHER_TOOL_NAMES.has(name)) return true
  if (item.toolAborted) return true
  if (item.toolResult?.isError === true && !healedKeys.has(item.itemKey)) return true
  return false
}

function isBatchableReadOnlyItem(item: ProcessTimelineItem): boolean {
  if (item.part.kind !== 'toolCall') return false
  if (item.toolAborted || item.toolResult?.isError === true) return false
  return PROCESS_READ_ONLY_TOOL_NAMES.has(itemToolName(item))
}

function pathBasename(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return ''
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed
}

function readOnlyTargetPreview(item: ProcessTimelineItem): string {
  if (item.part.kind !== 'toolCall') return ''
  const name = itemToolName(item)
  const args = isRecord(item.part.call.arguments) ? item.part.call.arguments : undefined
  if (name === 'read_file' || name === 'read_skill_resource') {
    return pathBasename(itemToolPath(item))
  }
  if (name === 'grep_files') {
    const query = typeof args?.query === 'string' ? args.query.trim() : ''
    if (!query) return pathBasename(itemToolPath(item))
    return query.length > 28 ? `${query.slice(0, 28)}…` : query
  }
  if (name === 'read_memory_note' || name === 'list_memory_notes') {
    const noteName = typeof args?.name === 'string' ? args.name.trim() : ''
    if (noteName) return noteName.length > 28 ? `${noteName.slice(0, 28)}…` : noteName
    const query = typeof args?.query === 'string' ? args.query.trim() : ''
    if (query) return query.length > 28 ? `${query.slice(0, 28)}…` : query
    const scope = typeof args?.scope === 'string' ? args.scope.trim() : ''
    return scope
  }
  return pathBasename(itemToolPath(item))
}

function itemDurationMs(item: ProcessTimelineItem): number | undefined {
  const details = isRecord(item.toolResult?.details) ? item.toolResult.details : undefined
  const timing = isRecord(details?.quickforgeTiming) ? details.quickforgeTiming : undefined
  if (!timing) return undefined
  const direct = numberFromUnknown(timing.durationMs)
  if (direct !== undefined && direct >= 0) return direct
  const startedAt = numberFromUnknown(timing.startedAt)
  const finishedAt = numberFromUnknown(timing.finishedAt)
  if (startedAt !== undefined && finishedAt !== undefined && finishedAt >= startedAt) {
    return finishedAt - startedAt
  }
  return undefined
}

export type ProcessReadBatchEntry = {
  kind: 'read-batch'
  batchKey: string
  items: ProcessTimelineItem[]
  isRunning: boolean
  iconKind: 'search' | 'file'
  label: string
  preview: string
  durationText: string
}

export type ProcessRenderEntry =
  | { kind: 'item'; item: ProcessTimelineItem; healedError: boolean }
  | ProcessReadBatchEntry

function buildReadBatchEntry(items: ProcessTimelineItem[]): ProcessReadBatchEntry {
  const names = items.map(itemToolName)
  const allReadFiles = names.every((name) => name === 'read_file' || name === 'read_skill_resource')
  const allSearches = names.every((name) => name === 'grep_files')
  const isRunning = items.some((item) => item.toolPending || (item.isStreaming && !item.toolResult))
  const count = items.length

  const label = allReadFiles
    ? t(isRunning ? 'processReadBatchFilesRunning' : 'processReadBatchFilesDone', { count })
    : allSearches
      ? t(isRunning ? 'processReadBatchSearchesRunning' : 'processReadBatchSearchesDone', { count })
      : t(isRunning ? 'processReadBatchRunning' : 'processReadBatchDone', { count })

  const targets: string[] = []
  const seenTargets = new Set<string>()
  for (let i = 0; i < items.length; i += 1) {
    const target = readOnlyTargetPreview(items[i])
    if (!target || seenTargets.has(target)) continue
    seenTargets.add(target)
    targets.push(target)
  }
  const preview = targets.length > READ_BATCH_PREVIEW_MAX_ITEMS
    ? `${targets.slice(0, READ_BATCH_PREVIEW_MAX_ITEMS).join(', ')}…`
    : targets.join(', ')

  let totalMs = 0
  let hasDuration = false
  if (!isRunning) {
    for (let i = 0; i < items.length; i += 1) {
      const ms = itemDurationMs(items[i])
      if (ms !== undefined) {
        totalMs += ms
        hasDuration = true
      }
    }
  }

  return {
    kind: 'read-batch',
    batchKey: `read-batch:${items[0].itemKey}`,
    items,
    isRunning,
    iconKind: allReadFiles ? 'file' : 'search',
    label,
    preview,
    durationText: hasDuration ? formatDuration(totalMs) : '',
  }
}

/**
 * 将阶段内连续 >= 2 个无错只读工具调用聚合成一个可展开批次，
 * 写文件、命令、子代理与错误始终保持独立行。
 */
export function groupSectionTimelineEntries(
  items: readonly ProcessTimelineItem[],
  healedKeys: ReadonlySet<string>,
): ProcessRenderEntry[] {
  const entries: ProcessRenderEntry[] = []
  let readBuffer: ProcessTimelineItem[] = []

  const flushReadBuffer = () => {
    if (readBuffer.length === 0) return
    if (readBuffer.length >= READ_BATCH_MIN_SIZE) {
      entries.push(buildReadBatchEntry(readBuffer))
    } else {
      for (let i = 0; i < readBuffer.length; i += 1) {
        const buffered = readBuffer[i]
        entries.push({ kind: 'item', item: buffered, healedError: healedKeys.has(buffered.itemKey) })
      }
    }
    readBuffer = []
  }

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (isBatchableReadOnlyItem(item)) {
      readBuffer.push(item)
      continue
    }
    flushReadBuffer()
    entries.push({ kind: 'item', item, healedError: healedKeys.has(item.itemKey) })
  }
  flushReadBuffer()

  return entries
}

export type ProcessFilterSummary = {
  totalToolCalls: number
  keyToolCalls: number
  foldedReadCount: number
  showFilter: boolean
}

export function computeProcessFilterSummary(
  sections: readonly ProcessStagePlan[],
  healedKeys: ReadonlySet<string>,
): ProcessFilterSummary {
  let totalToolCalls = 0
  let keyToolCalls = 0
  let foldedReadCount = 0

  for (let s = 0; s < sections.length; s += 1) {
    const items = sections[s].items
    const entries = groupSectionTimelineEntries(items, healedKeys)
    for (let e = 0; e < entries.length; e += 1) {
      const entry = entries[e]
      if (entry.kind === 'read-batch') foldedReadCount += entry.items.length
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      if (item.part.kind !== 'toolCall') continue
      totalToolCalls += 1
      if (isKeyProcessTimelineItem(item, healedKeys)) keyToolCalls += 1
    }
  }

  return {
    totalToolCalls,
    keyToolCalls,
    foldedReadCount,
    showFilter: totalToolCalls >= PROCESS_FILTER_MIN_TOOLS && keyToolCalls > 0 && keyToolCalls < totalToolCalls,
  }
}
