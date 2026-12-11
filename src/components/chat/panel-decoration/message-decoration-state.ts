import type { MessageWithUsage } from '../chat-utils'
import { messageTimestamp } from '../chat-utils'
import { t } from '@/lib/i18n'
import { isBackgroundCommandMessage } from '../conversation-message-visibility'
import { decorateProcessBlocks } from './process-folding'
import { getPrimaryMessageList, readMessageRows } from './message-rows'
import type { TurnErrorView } from './turn-error-state'

export const DECORATED_KEY_FLAG = 'quickforgeDecoratedKey'

export type DisplayMessageEntry = {
  message: MessageWithUsage
  index: number
}

export function getPrimaryMessageElements(panel: HTMLElement) {
  return readMessageRows(panel)
}

/**
 * decorateMessages 行级短路的轻量消息指纹：覆盖行内装饰实际读取的字段
 * （role / timestamp / stopReason / errorMessage / attachments 路径 /
 * details / metadata / content）。content 只取结构摘要（字符串长度或分块
 * 数 + 每块类型与文本长度）——消息列表只渲染已完成的消息，内容定稿后原地
 * 追加必然改变块数或长度，无需整段字符串化长回答。
 */
export function messageDecorationFingerprint(message: MessageWithUsage): string {
  const record = message as Record<string, unknown>
  const attachments = Array.isArray(record.attachments)
    ? record.attachments.map((attachment) => (
      attachment && typeof attachment === 'object' ? String((attachment as Record<string, unknown>).path ?? '') : ''
    )).join('\u0000')
    : ''
  return [
    String(record.role ?? ''),
    String(messageTimestamp(message)),
    String(record.stopReason ?? ''),
    String(record.errorMessage ?? ''),
    attachments,
    stableDetailString(record.details),
    stableDetailString(record.metadata),
    contentFingerprint(record.content),
  ].join('\u0001')
}

/** 无法稳定字符串化（循环引用等）时返回哨兵值，让该行每周期退化为全量装饰。 */
function stableDetailString(value: unknown): string {
  if (value === undefined) return '\u0002u'
  try {
    return JSON.stringify(value) ?? '\u0002n'
  } catch {
    return '\u0002c'
  }
}

function contentFingerprint(content: unknown): string {
  if (typeof content === 'string') return `s:${content.length}`
  if (!Array.isArray(content)) return typeof content
  return `a:${content.map((chunk) => {
    if (!chunk || typeof chunk !== 'object') return typeof chunk
    const record = chunk as Record<string, unknown>
    const kind = typeof record.type === 'string' ? record.type : '?'
    const body = typeof record.text === 'string' ? record.text : typeof record.thinking === 'string' ? record.thinking : ''
    const id = typeof record.id === 'string' ? record.id : ''
    return `${kind}(${body.length})${id}`
  }).join(',')}`
}

type DecorationPanelGate = { messages: unknown; offset: number; generation: number }
const decorationPanelGates = new WeakMap<HTMLElement, DecorationPanelGate>()

/** 维护面板级消息快照世代号，快照或窗口偏移变化时递增以失效行级缓存。 */
export function advanceDecorationPanelGate(
  panel: HTMLElement,
  messagesSnapshot: unknown,
  offset: number,
): DecorationPanelGate {
  let gate = decorationPanelGates.get(panel)
  if (!gate || gate.messages !== messagesSnapshot || gate.offset !== offset) {
    gate = { messages: messagesSnapshot, offset, generation: (gate?.generation ?? 0) + 1 }
    decorationPanelGates.set(panel, gate)
  }
  return gate
}

export function resolveDisplayEntries(
  messagesSnapshot: MessageWithUsage[],
  messageIndexOffset: number,
): DisplayMessageEntry[] {
  return messagesSnapshot
    .map((message, index) => ({ message, index: index + messageIndexOffset }))
    .filter(({ message }) => (
      message.role === 'user' || message.role === 'user-with-attachments' || message.role === 'assistant'
    ))
}

export function findLastUserDisplayIndex(displayEntries: DisplayMessageEntry[]): number {
  for (let i = displayEntries.length - 1; i >= 0; i--) {
    if (isBackgroundCommandMessage(displayEntries[i].message)) continue
    if (displayEntries[i].message.role !== 'assistant') return i
  }
  return -1
}

export function isTrailingTurnAborted(displayEntries: DisplayMessageEntry[]): boolean {
  const last = displayEntries[displayEntries.length - 1]?.message
  return last?.role === 'assistant' && (last as { stopReason?: unknown }).stopReason === 'aborted'
}

/**
 * 行的全量索引：以行上 data-message-index 为准，取不到才回退装饰时算出的值。
 * MessageList 在每次提交时写回权威索引，动作回调据此读取实时位置而不依赖闭包冻结值。
 */
export function rowMessageIndex(element: HTMLElement, fallback: number): number {
  const raw = element.dataset?.messageIndex
  if (typeof raw === 'string' && raw !== '') {
    const value = Number(raw)
    if (Number.isInteger(value) && value >= 0) return value
  }
  return fallback
}

export type RowFlagsKeyInput = {
  streaming: boolean
  trailingTurnAborted: boolean
  readOnly: boolean
  historyActionsDisabled: boolean
  allowRollback: boolean
  allowRetry: boolean
  disableFork: boolean
  hasOpenLocalFilePath: boolean
  hasRetryAfterError: boolean
  hasTurnErrorTracker: boolean
  hasSwitchModel: boolean
  turnErrorView: TurnErrorView
}

export function buildRowFlagsKey(input: RowFlagsKeyInput): string {
  return [
    input.streaming ? 1 : 0,
    input.trailingTurnAborted ? 1 : 0,
    input.readOnly ? 1 : 0,
    input.historyActionsDisabled ? 1 : 0,
    input.allowRollback ? 1 : 0,
    input.allowRetry ? 1 : 0,
    input.disableFork ? 1 : 0,
    input.hasOpenLocalFilePath ? 1 : 0,
    input.hasRetryAfterError ? 1 : 0,
    input.hasTurnErrorTracker ? 1 : 0,
    input.hasSwitchModel ? 1 : 0,
    input.turnErrorView.retrying ? 1 : 0,
    input.turnErrorView.escalated ? 1 : 0,
    input.turnErrorView.retryCount,
  ].join('')
}

const messageObjectIds = new WeakMap<object, number>()
let nextMessageObjectId = 1

function messageObjectId(message: MessageWithUsage): number {
  let id = messageObjectIds.get(message)
  if (id === undefined) {
    id = nextMessageObjectId++
    messageObjectIds.set(message, id)
  }
  return id
}

export type RowDecorationKeyInput = {
  displayIndex: number
  fullIndex: number
  isTerminalRow: boolean
  showAssistantActions: boolean
  isLastUserRow: boolean
  rowFlagsKey: string
  message: MessageWithUsage
}

export function buildRowDecorationKey(input: RowDecorationKeyInput): string {
  return [
    messageObjectId(input.message),
    input.displayIndex,
    input.fullIndex,
    input.isTerminalRow ? 1 : 0,
    input.showAssistantActions ? 1 : 0,
    input.isLastUserRow ? 1 : 0,
    input.rowFlagsKey,
    messageDecorationFingerprint(input.message),
  ].join('|')
}

function getStreamingAssistantMessage(panel: HTMLElement) {
  const messageList = getPrimaryMessageList(panel)
  const assistants = messageList?.querySelectorAll<HTMLElement>(':scope > .qf-assistant-message')
  if (!assistants) return null
  for (let index = assistants.length - 1; index >= 0; index--) {
    const element = assistants[index] as { isStreaming?: boolean }
    if (element.isStreaming === true) return assistants[index]
  }
  return null
}

/** 对账主列表及当前流式助手消息的过程块折叠与思考提示。 */
export function decoratePanelProcessBlocks(
  panel: HTMLElement,
  messageElements: HTMLElement[],
  streaming: boolean,
  options?: { activeTurnOnly?: boolean },
) {
  const messageList = getPrimaryMessageList(panel)
  if (messageList?.dataset?.quickforgeNativeProcessFolding === 'true') {
    if (streaming) {
      const streamingAssistant = getStreamingAssistantMessage(panel)
      if (streamingAssistant) streamingAssistant.classList.add('quickforge-assistant-message')
    }
    return
  }
  const processMessageElements = [...messageElements]
  if (streaming) {
    const streamingAssistant = getStreamingAssistantMessage(panel)
    if (streamingAssistant) {
      streamingAssistant.classList.add('quickforge-assistant-message')
      processMessageElements.push(streamingAssistant)
    }
  }
  if (options?.activeTurnOnly) {
    decorateProcessBlocks(panel, processMessageElements, streaming, options)
  } else {
    decorateProcessBlocks(panel, processMessageElements, streaming)
  }
}

const TEXT_ATTACHMENT_TILE_PATH_FLAG = 'quickforgeTextAttachmentPath'
const TEXT_ATTACHMENT_TILE_BOUND_FLAG = 'quickforgeTextAttachmentBound'

/**
 * 用户消息内 qf 临时文本附件装饰：按附件顺序对齐 attachment-tile，绑定
 * 「系统文件管理器打开」点击；完整路径只放 tile 的 hover 提示，消息内
 * 不展示路径文字行（清理旧版本装饰遗留的行）。装饰周期高频重复执行
 * （流式期每 rAF 全量扫描、DOM 元素被按 index 复用），必须幂等：
 * 每 tile 只安装一个读取当前路径的监听。
 */
export function decorateTextAttachmentTiles(
  element: HTMLElement,
  attachments: Array<{ path?: string }>,
  onOpenLocalFilePath?: (path: string) => void,
) {
  element.querySelectorAll<HTMLElement>('.quickforge-text-attachment-path').forEach((row) => row.remove())
  const tiles = Array.from(element.querySelectorAll<HTMLElement>('.qf-attachment-tile'))
  attachments.forEach((attachment, attachmentIndex) => {
    const attachmentPath = attachment?.path
    if (!attachmentPath) return
    const tile = tiles[attachmentIndex]
    if (!tile) return
    tile.setAttribute('title', `${t('openAttachmentInFileManagerHint')}：${attachmentPath}`)
    tile.dataset[TEXT_ATTACHMENT_TILE_PATH_FLAG] = attachmentPath
    if (tile.dataset[TEXT_ATTACHMENT_TILE_BOUND_FLAG] === '1') return
    tile.dataset[TEXT_ATTACHMENT_TILE_BOUND_FLAG] = '1'
    tile.addEventListener('click', (clickEvent) => {
      clickEvent.stopPropagation()
      const currentPath = tile.dataset[TEXT_ATTACHMENT_TILE_PATH_FLAG]
      if (currentPath) onOpenLocalFilePath?.(currentPath)
    }, true)
  })
}
