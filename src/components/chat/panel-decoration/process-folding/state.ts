import type { MessageWithUsage } from '../../chat-utils'

export type ProcessGroupElement = HTMLDivElement

export type ToolMessageElement = HTMLElement & {
  result?: unknown
  toolCall?: { id?: string; name?: string; arguments?: Record<string, unknown> }
  tool?: { name?: string }
  pending?: boolean
  aborted?: boolean
  isStreaming?: boolean
}

export type ProcessStageSection<T> = {
  kind: 'detail' | 'stage'
  items: T[]
}

export type GroupedProcessNode = {
  node: HTMLElement
  sourceAssistant: AssistantMessageElement
  sourceParent: HTMLElement | null
  sourceNextSibling: ChildNode | null
}

export type AssistantMessageElement = HTMLElement & {
  message?: MessageWithUsage & { stopReason?: string; errorMessage?: string }
  isStreaming?: boolean
}

export type ProcessGroupAnchorSource = {
  connected: boolean
}

export type ProcessStageSummary = {
  toolCallCount: number
  commandCount: number
  editedFileCount: number
  errorCount: number
}

export type ProcessThinkingChild = {
  quickforgeIcon?: boolean
  markedChevron?: boolean
  markedLabel?: boolean
  selfSvg?: boolean
  hasSvg?: boolean
  rotated?: boolean
}

export type ProcessGroupReleaseStats = {
  groups: number
  restored: number
  dropped: number
}

export const PROCESS_GROUP_SELECTOR = '.quickforge-process-group'
export const PROCESS_BODY_SELECTOR = '.quickforge-process-body'
export const PROCESS_STEP_CLASS = 'quickforge-process-step'
export const PROCESS_BODY_INNER_CLASS = 'quickforge-process-body-inner'
export const PROCESS_STAGE_SELECTOR = '.quickforge-process-stage'
export const PROCESS_STAGE_BODY_SELECTOR = '.quickforge-process-stage-body'
export const PROCESS_NODE_SELECTOR = 'thinking-block, tool-message, .qf-thinking-block, .qf-tool-message'
export const PROCESS_DETAIL_NODE_SELECTOR = 'thinking-block, tool-message, markdown-block, .qf-thinking-block, .qf-tool-message, .qf-markdown-block'
export const MESSAGE_LIST_SCOPE_SELECTOR = 'message-list, .qf-message-list'
export const PROCESS_FINAL_SUMMARY_ATTR = 'data-quickforge-process-final-summary'
export const PROCESS_FOLDED_ATTR = 'data-quickforge-process-folded'
export const PROCESS_EXPANDED_STATE_LIMIT = 500
export const PROCESS_STAGE_DEFAULT_EXPANDED = true
export const FILE_EDIT_TOOL_NAMES = new Set(['edit_file', 'write_file'])

export const processExpandedStates = new WeakMap<HTMLElement, Map<string, boolean>>()
export const processScopeIds = new WeakMap<HTMLElement, number>()
export const groupedProcessNodeSequences = new WeakMap<ProcessGroupElement, GroupedProcessNode[]>()
export const processNodeOwners = new WeakMap<HTMLElement, AssistantMessageElement>()
export const processThinkingSources = new WeakMap<HTMLElement, { assistant: AssistantMessageElement; index: number }>()
let nextProcessScopeId = 1

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function numberFromUnknown(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function timestampFromUnknown(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined

    const numeric = Number(trimmed)
    if (Number.isFinite(numeric)) return numeric

    const parsed = Date.parse(trimmed)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}

export function setProcessFlag(node: HTMLElement, attr: string, enabled: boolean) {
  if (enabled) {
    if (!node.hasAttribute(attr)) node.setAttribute(attr, 'true')
    return
  }
  if (node.hasAttribute(attr)) node.removeAttribute(attr)
}

export function getProcessExpandedStates(panel: HTMLElement) {
  let states = processExpandedStates.get(panel)
  if (!states) {
    states = new Map()
    processExpandedStates.set(panel, states)
  }
  return states
}

export function rememberProcessExpandedState(panel: HTMLElement, key: string, expanded: boolean) {
  const states = getProcessExpandedStates(panel)
  states.set(key, expanded)
  if (states.size <= PROCESS_EXPANDED_STATE_LIMIT) return

  const oldestKey = states.keys().next().value
  if (oldestKey) states.delete(oldestKey)
}

export function processScopeId(panel: HTMLElement) {
  let scopeId = processScopeIds.get(panel)
  if (scopeId === undefined) {
    scopeId = nextProcessScopeId++
    processScopeIds.set(panel, scopeId)
  }
  return scopeId
}

export function processTurnStateKey(panel: HTMLElement, assistants: AssistantMessageElement[], turnIndex: number) {
  const firstTimestamp = timestampFromUnknown(assistants[0]?.message?.timestamp)
  return `scope:${processScopeId(panel)}:turn:${turnIndex}:started:${firstTimestamp ?? 'unknown'}`
}

export function resolveProcessExpandedState(
  savedExpanded: boolean | undefined,
  previousKeyMatches: boolean,
  currentExpanded: boolean,
  defaultExpanded: boolean,
) {
  if (savedExpanded !== undefined) return savedExpanded
  if (previousKeyMatches) return currentExpanded
  return defaultExpanded
}

export function syncProcessGroupExpandedState(
  panel: HTMLElement,
  group: ProcessGroupElement,
  key: string,
  defaultExpanded = false,
) {
  const previousKey = group.dataset.quickforgeProcessKey
  group.dataset.quickforgeProcessKey = key

  const states = getProcessExpandedStates(panel)
  const savedExpanded = states.get(key)
  const expanded = resolveProcessExpandedState(
    savedExpanded,
    previousKey === key,
    group.dataset.expanded === 'true',
    defaultExpanded,
  )
  group.dataset.expanded = String(expanded)
  if (savedExpanded === undefined && defaultExpanded) {
    rememberProcessExpandedState(panel, key, expanded)
  }
}

export type ProcessDisplayMode = 'standard' | 'result-first' | 'bot-panel'

/** 顶层过程组默认展开值：标准模式下只有正在流式的回合默认展开，结果优先与 bot 面板模式始终默认收起；用户手动展开/收起后由 saved state 优先（resolveProcessExpandedState）。 */
export function processGroupDefaultExpanded(
  isAgentStreaming: boolean,
  displayMode: ProcessDisplayMode = 'standard',
) {
  if (displayMode === 'result-first' || displayMode === 'bot-panel') return false
  return isAgentStreaming
}

export function processStageStateKey(processKey: string, index: number) {
  return `${processKey}:stage:${index}`
}

export function shouldToggleProcessSummary(
  isStreaming: boolean,
  eventType: 'pointerdown' | 'click',
  options: { button?: number; isPrimary?: boolean; detail?: number } = {},
) {
  if (eventType === 'pointerdown') {
    return isStreaming && (options.button ?? 0) === 0 && options.isPrimary !== false
  }
  return !isStreaming || (options.detail ?? 0) === 0
}
