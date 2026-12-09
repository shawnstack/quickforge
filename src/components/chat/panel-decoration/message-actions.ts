import type { MessageWithUsage } from '../chat-utils'
import { formatMessageTime, messageTimestamp, replaceSvg } from '../chat-utils'
import { assistantText, draftTextFromUserMessage } from '@/lib/message-utils'
import { t } from '@/lib/i18n'
import { decorateProcessBlocks } from './process-folding'
import {
  copiedIcon,
  copyIcon,
  forkIcon,
  retryIcon,
  rollbackIcon,
} from './icons'
import { decorateUserMessageInputClamp, type InputClampLabels } from '@/lib/input-clamp'
import { createSlashChipElement, parseSlashInvocationPrefix, planSlashChipText } from '../slash-invocation-chip'
import { createFileReferenceChip } from '../file-reference-suggestions'
import { createCapabilityChip } from '../capability-suggestions'
import { selectedCapabilitiesFromDetails } from '@/lib/selected-capabilities'
import { syncAssistantArtifactCard } from './assistant-artifact-card'

import { isBackgroundCommandMessage } from '../conversation-message-visibility'
import { syncGoalInternalMessage } from './goal-internal-message'
import { isCompactionMessage } from '../surface/compaction-message'
import { isBotHeartbeatMessage } from '../surface/bot-heartbeat-message'
import { syncGoalIterationDivider } from './goal-iteration-divider'
import { removeRollbackConfirmPopover, showRollbackConfirmPopover } from './rollback-confirm-popover'
import {
  closeInlineMessageEditor,
  closeInlineMessageEditors,
  EDITING_ATTR,
  hasInlineMessageEditor,
  isInlineMessageEditorOpen,
  openInlineMessageEditor,
} from './inline-message-editor'
import { getPrimaryMessageList, readMessageRows } from './message-rows'
import { decorateTurnErrorRow, isErrorMessage } from './turn-error-row'
import { turnErrorKeyOf, type TurnErrorTracker } from './turn-error-state'
import type { FileContextReference } from '../chat-utils'

const inputClampLabels: InputClampLabels = { collapsed: () => t('expand'), expanded: () => t('collapse') }
import { assistantActionDisplayIndexes } from './message-action-visibility'

function showCopiedFeedback(button: HTMLButtonElement, defaultTitle: string, defaultIcon: string) {
  const copiedTitle = t('copied')
  const previousTimer = Number(button.dataset.quickforgeCopyFeedbackTimer)
  if (previousTimer) window.clearTimeout(previousTimer)

  replaceSvg(button, copiedIcon)
  button.title = copiedTitle
  button.setAttribute('aria-label', copiedTitle)
  button.style.color = 'rgb(5 150 105)'

  const timer = window.setTimeout(() => {
    replaceSvg(button, defaultIcon)
    button.title = defaultTitle
    button.setAttribute('aria-label', defaultTitle)
    button.style.color = ''
    delete button.dataset.quickforgeCopyFeedbackTimer
  }, 1200)
  button.dataset.quickforgeCopyFeedbackTimer = String(timer)
}

function createIconActionButton(
  action: string,
  title: string,
  icon: string,
  onClick: (button: HTMLButtonElement) => Promise<void> | void,
) {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.quickforgeAction = action
  button.title = title
  button.setAttribute('aria-label', title)
  replaceSvg(button, icon)
  button.className = 'pointer-events-auto inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40'
  button.onclick = (event) => {
    event.stopPropagation()
    void onClick(button)
  }
  return button
}

function createMessageTime(timestamp: number): HTMLElement | null {
  if (!timestamp) return null
  const time = document.createElement('span')
  time.className = 'quickforge-message-time'
  time.textContent = formatMessageTime(timestamp)
  return time
}

const STOPPED_LABEL_CLASS = 'quickforge-message-stopped-label'

/**
 * 手动停止的 assistant 消息渲染 <span class="text-sm
 * text-destructive italic">Request aborted</span>——红色斜体英文，且不带 px-4
 * 缩进贴在消息区左缘。React surface（AssistantMessage.tsx）里该 span 是
 * div.qf-assistant-message 的直接子级；其余渲染路径（subagent 过程列表）可能多包一层容器。展示层改写为灰色「已停止」并补齐与正文
 * 左缘对齐（灰色、与正文同号、左缘对齐）；数据不动，红色语义保留给错误。只匹配 assistant 渲染根的直接或
 * 一级嵌套子 span，避免误伤 tool 卡内部同款 aborted 标签（process-folding
 * 另有自己的状态文案）。
 */
function decorateAssistantStoppedText(element: HTMLElement, message: MessageWithUsage) {
  if (message.role !== 'assistant') return
  const { stopReason } = message as { stopReason?: unknown }
  if (stopReason !== 'aborted') return
  let span = element.querySelector<HTMLElement>(`.${STOPPED_LABEL_CLASS}`)
  if (!span) {
    span = Array.from(element.querySelectorAll<HTMLElement>('span.text-sm.text-destructive.italic'))
      .find((candidate) => candidate.parentElement === element || candidate.parentElement?.parentElement === element) ?? null
    if (!span) return
    span.classList.remove('text-destructive', 'italic')
    span.classList.add(STOPPED_LABEL_CLASS)
  }
  const label = t('messageStoppedLabel')
  if (span.dataset.quickforgeStoppedLabel === label) return
  span.dataset.quickforgeStoppedLabel = label
  span.textContent = label
}

type RollbackPopoverDeps = {
  panel: HTMLElement
  row: HTMLElement
  resolveIndex: () => number
  resolveText: () => string
  isDisabled: boolean
  title: string
  description: string
  onEditSubmit?: (messageIndex: number, text: string) => Promise<boolean>
  onConfirm: (messageIndex: number) => Promise<void> | void
}

function createRollbackAction(options: RollbackPopoverDeps) {
  const wrapper = document.createElement('span')
  wrapper.className = 'quickforge-rollback-action'

  const rollbackButton = createIconActionButton('rollback', t('editMessage'), rollbackIcon, (button) => {
    if (options.onEditSubmit) {
      if (isInlineMessageEditorOpen(options.row)) {
        closeInlineMessageEditor(options.row)
        return
      }
      closeInlineMessageEditors(options.panel)
      openInlineMessageEditor({
        row: options.row,
        initialText: options.resolveText(),
        onSubmit: (text) => options.onEditSubmit!(options.resolveIndex(), text),
      })
      return
    }
    showRollbackConfirmPopover({
      panel: options.panel,
      button,
      title: options.title,
      description: options.description,
      onConfirm: () => options.onConfirm(options.resolveIndex()),
    })
  })
  rollbackButton.disabled = options.isDisabled
  if (!options.onEditSubmit) rollbackButton.setAttribute('aria-haspopup', 'dialog')
  rollbackButton.setAttribute('aria-expanded', 'false')

  wrapper.append(rollbackButton)
  return wrapper
}

export type MessageDecorationDeps = {
  panel: HTMLElement
  getMessages: () => MessageWithUsage[]
  messageIndexOffset?: number
  getMessageAtFullIndex?: (fullIndex: number) => MessageWithUsage | undefined
  isStreaming: () => boolean
  onCopyAnswer: (text: string) => Promise<void> | void
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onEditMessageAndResend?: (messageIndex: number, text: string) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => void
  onForkFromMessage: (messageIndex: number) => void
  onRetryAfterError?: (errorMessage: MessageWithUsage, fallbackRetry: () => void) => void
  onSwitchModel?: (anchor?: HTMLElement) => void
  turnErrorTracker?: TurnErrorTracker
  onOpenLocalFilePath?: (path: string) => void
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  rolledBackTurns?: ReadonlySet<string>
  getArtifactMessages?: () => MessageWithUsage[]
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string) => void
  disableFork: boolean
  allowRollback?: boolean
  allowRetry?: boolean
  historyActionsDisabled?: boolean
  readOnly?: boolean
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
  messageRows?: HTMLElement[]
}

function getPrimaryMessageElements(panel: HTMLElement) {
  return readMessageRows(panel)
}

const DECORATED_KEY_FLAG = 'quickforgeDecoratedKey'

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
    ? record.attachments.map((attachment) =>
        attachment && typeof attachment === 'object' ? String((attachment as Record<string, unknown>).path ?? '') : '',
      ).join('\u0000')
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

const SLASH_CHIP_ELEMENT_FLAG = 'data-quickforge-slash-chip-el'

/** 深度优先查找首个非空文本节点（markdown-block 首个 p 内的正文起点）。 */
function findFirstContentTextNode(root: Node): Text | null {
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if ((child.textContent ?? '').trim()) return child as Text
      continue
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue
    const nested = findFirstContentTextNode(child)
    if (nested) return nested
  }
  return null
}

/**
 * 用户消息 slash 前缀 chip 装饰（方案 A 消息流部分，幂等）：
 * `/skill <name> ` / `/agent <name> ` 前缀渲染为行内 chip，任务正文跟随其后。
 * 复制行为不受影响（copy 走 draftTextFromUserMessage 原文，前缀完整保留）。
 *
 * 还原以 chip 自身为单位：每个 chip 的 dataset 记录被剥掉的精确前缀字符，重装饰时
 * 先移除 chip 并把前缀写回首文本节点，再按当前文本重新应用或仅还原——重新渲染
 * 整体替换 markdown 子树时 chip 已随之消失、文本节点本就是原文，天然幂等。
 */
function decorateUserSlashInvocationChip(element: HTMLElement, message: Parameters<typeof draftTextFromUserMessage>[0]) {
  const container = element.querySelector<HTMLElement>('.user-message-container')
  if (!container) return

  for (const chip of Array.from(container.querySelectorAll<HTMLElement>(`[${SLASH_CHIP_ELEMENT_FLAG}]`))) {
    const prefix = chip.dataset.quickforgeSlashChipPrefix ?? ''
    const sibling = chip.nextSibling
    const parent = chip.parentElement
    chip.remove()
    if (sibling && sibling.nodeType === Node.TEXT_NODE) sibling.textContent = prefix + (sibling.textContent ?? '')
    else if (prefix && parent) parent.insertBefore(document.createTextNode(prefix), sibling ?? null)
  }

  if (!parseSlashInvocationPrefix(draftTextFromUserMessage(message))) return

  const node = findFirstContentTextNode(container)
  if (!node?.parentElement) return
  const plan = planSlashChipText(node.textContent ?? '')
  if (!plan) return
  node.textContent = plan.rest
  const chip = createSlashChipElement(plan.invocation)
  chip.setAttribute(SLASH_CHIP_ELEMENT_FLAG, '')
  chip.dataset.quickforgeSlashChipPrefix = plan.prefix
  chip.classList.add('quickforge-slash-chip-in-message')
  node.parentElement.insertBefore(chip, node)
}

function contextReferencesFromMessage(message: MessageWithUsage): FileContextReference[] {
  const details = message.details
  if (!details || typeof details !== 'object' || Array.isArray(details)) return []
  const value = (details as Record<string, unknown>).contextReferences
  if (!Array.isArray(value)) return []
  return value.filter((reference): reference is FileContextReference => Boolean(
    reference
    && typeof reference === 'object'
    && !Array.isArray(reference)
    && (reference as Record<string, unknown>).type === 'file'
    && typeof (reference as Record<string, unknown>).projectId === 'string'
    && typeof (reference as Record<string, unknown>).path === 'string',
  )).slice(0, 8)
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
function decorateTextAttachmentTiles(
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

export function decorateUserContextChips(element: HTMLElement, message: MessageWithUsage) {
  const container = element.querySelector<HTMLElement>('.user-message-container')
  if (!container) return
  const capabilities = selectedCapabilitiesFromDetails(message.details)
  const references = contextReferencesFromMessage(message)
  const existing = container.querySelector<HTMLElement>('.quickforge-message-context-references')
  if (capabilities.length === 0 && references.length === 0) {
    existing?.remove()
    return
  }
  const chips = existing ?? document.createElement('div')
  chips.className = 'quickforge-message-context-references'
  chips.setAttribute('aria-label', capabilities.length > 0 && references.length > 0
    ? t('selectedPluginsAndFiles')
    : capabilities.length > 0 ? t('selectedCapabilities') : t('fileReferences'))
  chips.replaceChildren(
    ...capabilities.map((capability) => createCapabilityChip(capability)),
    ...references.map((reference) => createFileReferenceChip(reference)),
  )
  if (!existing) container.prepend(chips)
}

export function decorateMessages(deps: MessageDecorationDeps) {
  const {
    panel,
    getMessages,
    messageIndexOffset = 0,
    getMessageAtFullIndex,
    isStreaming,
    onCopyAnswer,
    onRollbackFromMessage,
    onEditMessageAndResend,
    onRetryFromMessage,
    onForkFromMessage,
    onRetryAfterError,
    onSwitchModel,
    turnErrorTracker,
    onOpenLocalFilePath,
    onOpenFilePreview,
    onRollbackTurn,
    rolledBackTurns,
    getArtifactMessages,
    onReviewFileChanges,
    onRevealFile,
    disableFork,
    allowRollback = true,
    allowRetry = true,
    historyActionsDisabled = false,
    readOnly = false,
    rollbackConfirmTitle = t('rollbackConfirmTitle'),
    rollbackConfirmDescription = t('rollbackConfirm'),
    messageRows,
  } = deps

  const messagesSnapshot = getMessages()
  const displayEntries = messagesSnapshot
    .map((message, index) => ({ message, index: index + messageIndexOffset }))
    .filter(({ message }) => {
      return message.role === 'user' || message.role === 'user-with-attachments' || message.role === 'assistant'
    })

  let decorationGate = decorationPanelGates.get(panel)
  if (!decorationGate || decorationGate.messages !== messagesSnapshot || decorationGate.offset !== messageIndexOffset) {
    decorationGate = { messages: messagesSnapshot, offset: messageIndexOffset, generation: (decorationGate?.generation ?? 0) + 1 }
    decorationPanelGates.set(panel, decorationGate)
  }

  const lastUserDisplayIndex = (() => {
    for (let i = displayEntries.length - 1; i >= 0; i--) {
      if (isBackgroundCommandMessage(displayEntries[i].message)) continue
      if (displayEntries[i].message.role !== 'assistant') return i
    }
    return -1
  })()
  const lastUserEntry = lastUserDisplayIndex >= 0 ? displayEntries[lastUserDisplayIndex] : undefined

  const trailingTurnAborted = (() => {
    const last = displayEntries[displayEntries.length - 1]?.message
    return last?.role === 'assistant' && (last as { stopReason?: unknown }).stopReason === 'aborted'
  })()

  const messageElements = messageRows ?? getPrimaryMessageElements(panel)
  const lastUserElement = lastUserDisplayIndex >= 0 ? messageElements[lastUserDisplayIndex] : undefined
  const streaming = isStreaming()
  if (hasInlineMessageEditor(panel) && (streaming || readOnly || historyActionsDisabled)) {
    closeInlineMessageEditors(panel)
  }
  const trailingMessage = displayEntries[displayEntries.length - 1]?.message
  const hasTerminalError = Boolean(trailingMessage && isErrorMessage(trailingMessage))
  const turnErrorView = turnErrorTracker
    ? turnErrorTracker.observe(hasTerminalError, streaming, trailingMessage ? turnErrorKeyOf(trailingMessage) : '')
    : { retrying: false, escalated: false, retryCount: 0 }
  const assistantActionIndexes = assistantActionDisplayIndexes(displayEntries.map(({ message }) => message), streaming)

  const rowFlagsKey = [
    streaming ? 1 : 0,
    trailingTurnAborted ? 1 : 0,
    readOnly ? 1 : 0,
    historyActionsDisabled ? 1 : 0,
    allowRollback ? 1 : 0,
    allowRetry ? 1 : 0,
    disableFork ? 1 : 0,
    onOpenLocalFilePath ? 1 : 0,
    onRetryAfterError ? 1 : 0,
    turnErrorTracker ? 1 : 0,
    onSwitchModel ? 1 : 0,
    turnErrorView.retrying ? 1 : 0,
    turnErrorView.escalated ? 1 : 0,
    turnErrorView.retryCount,
  ].join('')
  const lastUserIndex = lastUserEntry ? lastUserEntry.index : -1

  /**
   * 行的**全量索引**：以行上 `data-message-index` 为准，取不到才回退装饰时算出的值。
   *
   * `MessageList` 在每次提交时把 `messageIndexOffset + 窗口内序号` 写回每个消息行
   * （滚动锚点也读它），所以它是「此刻这一行到底是第几条」的唯一权威来源。动作组
   * 只在建行时创建一次、之后复用，任何闭包里冻结的索引都会随分页/回滚过期——
   * 那会让回滚截在另一条消息上、重试重跑错轮、复制读到别人的正文。
   */
  const rowMessageIndex = (element: HTMLElement, fallback: number): number => {
    const raw = element.dataset?.messageIndex
    if (typeof raw === 'string' && raw !== '') {
      const value = Number(raw)
      if (Number.isInteger(value) && value >= 0) return value
    }
    return fallback
  }

  /**
   * 按全对话索引取「此刻」的消息（宿主按已提交窗口现算）。
   *
   * 缺省时返回 undefined，由调用方回退到本行装饰时捕获的消息——两者的语义都是
   * 「这条消息」，绝不拿冻结的窗口偏移去切片（旧实现在偏移变化后会命中窗口里
   * 另一条消息，复制到别人的内容）。
   */
  const messageAtFullIndex = (fullIndex: number) => getMessageAtFullIndex?.(fullIndex)

  /** 最后一条用户行的实时索引（错误行的「重试」用它定位要重跑的那一轮）。 */
  const lastUserLiveIndex = () => (lastUserElement ? rowMessageIndex(lastUserElement, lastUserIndex) : lastUserIndex)

  const createCopyButton = (getText: () => string) => {
    const title = t('copy')
    return createIconActionButton('copy', title, copyIcon, async (button) => {
      const text = getText()
      if (!text) return
      try {
        await onCopyAnswer(text)
        showCopiedFeedback(button, title, copyIcon)
      } catch {
        // onCopyAnswer already shows the failure message.
      }
    })
  }

  messageElements.forEach((element, displayIndex) => {
    const entry = displayEntries[displayIndex]
    const rawMessage = entry?.message ?? (element as HTMLElement & { message?: unknown }).message
    const internalGoalMessage = syncGoalInternalMessage(element, rawMessage)
    const compactionMessage = isCompactionMessage(rawMessage)
    const botHeartbeatMessage = isBotHeartbeatMessage(rawMessage)
    const backgroundCommandMessage = isBackgroundCommandMessage(rawMessage)
    if (!entry) return
    if (element.dataset[EDITING_ATTR] === 'true') return
    // 这一行此刻的全量索引 / 消息：动作回调进入时才求值，绝不在闭包里冻结。
    const liveIndex = () => rowMessageIndex(element, entry.index)
    const liveMessage = (fallback: MessageWithUsage) => messageAtFullIndex(liveIndex()) ?? fallback
    const showAssistantActions = entry.message.role !== 'assistant' || assistantActionIndexes.has(displayIndex)
    const isLastUserRow = !readOnly
      && (allowRetry || historyActionsDisabled)
      && entry.index === lastUserIndex
      && entry.message.role !== 'assistant'
      && !trailingTurnAborted
    const decorationKey = [
      decorationGate.generation,
      displayIndex,
      entry.index,
      displayEntries.length,
      showAssistantActions ? 1 : 0,
      isLastUserRow ? 1 : 0,
      rowFlagsKey,
      messageDecorationFingerprint(entry.message),
    ].join('|')
    if (element.dataset[DECORATED_KEY_FLAG] === decorationKey) return
    element.dataset[DECORATED_KEY_FLAG] = decorationKey
    if (internalGoalMessage || compactionMessage || botHeartbeatMessage || backgroundCommandMessage) {
      element.querySelector('.quickforge-message-actions')?.remove()
      return
    }

    element.classList.add('group', 'relative')
    element.classList.toggle('quickforge-assistant-message', entry.message.role === 'assistant')
    element.classList.toggle('quickforge-user-message', entry.message.role !== 'assistant')
    if (entry.message.role === 'user') {
      decorateUserMessageInputClamp(element, inputClampLabels)
      decorateUserSlashInvocationChip(element, entry.message as Parameters<typeof draftTextFromUserMessage>[0])
    }
    if (entry.message.role === 'user' || entry.message.role === 'user-with-attachments') {
      decorateUserContextChips(element, entry.message)
      if (Array.isArray(entry.message.attachments)) {
        decorateTextAttachmentTiles(element, entry.message.attachments as Array<{ path?: string }>, onOpenLocalFilePath)
      }
    }

    const messageTimeValue = messageTimestamp(entry.message)
    const ensureMessageTime = (actionsContainer: HTMLElement) => {
      const existingTime = actionsContainer.querySelector<HTMLElement>('.quickforge-message-time')
      if (messageTimeValue > 0) {
        if (existingTime) {
          const expectedTime = formatMessageTime(messageTimeValue)
          if (existingTime.textContent !== expectedTime) existingTime.textContent = expectedTime
          return
        }
        const time = createMessageTime(messageTimeValue)
        if (!time) return
        if (entry.message.role === 'assistant') actionsContainer.append(time)
        else actionsContainer.prepend(time)
      } else {
        existingTime?.remove()
      }
    }

    const isTerminalErrorEntry = displayIndex === displayEntries.length - 1 && isErrorMessage(entry.message)
    const showErrorRetryAction = isTerminalErrorEntry
      && Boolean(onRetryAfterError)
      && Boolean(lastUserEntry)
      && !readOnly
      && (allowRetry || historyActionsDisabled)

    if (entry.message.role === 'assistant') {
      decorateTurnErrorRow(element, {
        message: entry.message,
        terminal: isTerminalErrorEntry,
        disabled: historyActionsDisabled || streaming,
        view: turnErrorView,
        tracker: turnErrorTracker,
        onRetry: showErrorRetryAction ? () => {
          onRetryAfterError?.(entry.message, () => {
            if (lastUserEntry) onRetryFromMessage(lastUserLiveIndex())
          })
        } : null,
        onSwitchModel,
      })
      decorateAssistantStoppedText(element, entry.message)
    }

    const actionsClass = `quickforge-message-actions pointer-events-none mt-1 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 ${entry.message.role === 'assistant' ? 'px-4 justify-start' : 'mx-4 justify-end'}`
    const existingActions = element.querySelector<HTMLElement>('.quickforge-message-actions')
    if (!showAssistantActions) {
      existingActions?.remove()
      return
    }

    if (existingActions?.dataset.quickforgeLayout === 'message-bottom') {
      existingActions.className = actionsClass
      if (existingActions.parentElement === element && existingActions !== element.lastElementChild) {
        element.append(existingActions)
      }
      if (readOnly) removeRollbackConfirmPopover(panel)
      existingActions.querySelectorAll<HTMLButtonElement>('button[data-quickforge-action="rollback"], button[data-quickforge-action="retry"], button[data-quickforge-action="fork"]').forEach((button) => {
        const action = button.dataset.quickforgeAction
        if (readOnly) {
          button.closest('.quickforge-rollback-action')?.remove()
          button.remove()
          return
        }
        if (historyActionsDisabled) {
          button.disabled = true
          return
        }
        if ((action === 'rollback' && !allowRollback) || (action === 'retry' && !allowRetry) || (action === 'fork' && disableFork)) {
          button.closest('.quickforge-rollback-action')?.remove()
          button.remove()
          return
        }
        button.disabled = isStreaming()
      })

      if (isStreaming()) removeRollbackConfirmPopover(panel)

      const existingRetry = existingActions.querySelector<HTMLButtonElement>('button[data-quickforge-action="retry"]')
      if (existingRetry && !isLastUserRow) {
        existingRetry.remove()
      } else if (!existingRetry && isLastUserRow) {
        const retryButton = createIconActionButton('retry', t('retry'), retryIcon, () => {
          onRetryFromMessage(liveIndex())
        })
        retryButton.disabled = historyActionsDisabled || isStreaming()
        existingActions.append(retryButton)
      }

      ensureMessageTime(existingActions)

      return
    }
    existingActions?.remove()

    const actions = document.createElement('div')
    actions.dataset.quickforgeLayout = 'message-bottom'
    actions.className = actionsClass

    if (entry.message.role === 'assistant') {
      const text = assistantText(entry.message as Parameters<typeof assistantText>[0])
      if (!text) return

      const copyBtn = createCopyButton(() => {
        const currentMessage = liveMessage(entry.message)
        return assistantText(currentMessage as Parameters<typeof assistantText>[0]) || text
      })
      actions.append(copyBtn)

      if (!readOnly && (!disableFork || historyActionsDisabled)) {
        const forkButton = createIconActionButton('fork', t('forkConversation'), forkIcon, () => {
          onForkFromMessage(liveIndex())
        })
        forkButton.disabled = historyActionsDisabled || isStreaming()
        actions.append(forkButton)
      }
    } else {
      const text = draftTextFromUserMessage(entry.message as Parameters<typeof draftTextFromUserMessage>[0])
      if (text) {
        const copyBtn = createCopyButton(() => {
          const currentMessage = liveMessage(entry.message)
          return draftTextFromUserMessage(currentMessage as Parameters<typeof draftTextFromUserMessage>[0]) || text
        })
        actions.append(copyBtn)
      }

      if (!readOnly && (allowRollback || historyActionsDisabled)) {
        const rollbackAction = createRollbackAction({
          panel,
          row: element,
          resolveIndex: liveIndex,
          resolveText: () => draftTextFromUserMessage(liveMessage(entry.message) as Parameters<typeof draftTextFromUserMessage>[0]) || text,
          isDisabled: historyActionsDisabled || isStreaming(),
          title: rollbackConfirmTitle,
          description: rollbackConfirmDescription,
          onEditSubmit: onEditMessageAndResend,
          onConfirm: onRollbackFromMessage,
        })
        actions.append(rollbackAction)
      }

      if (!readOnly && (allowRetry || historyActionsDisabled) && lastUserEntry && entry.index === lastUserIndex && !trailingTurnAborted) {
        const retryButton = createIconActionButton('retry', t('retry'), retryIcon, () => {
          onRetryFromMessage(liveIndex())
        })
        retryButton.disabled = historyActionsDisabled || isStreaming()
        actions.append(retryButton)
      }
    }

    ensureMessageTime(actions)

    element.append(actions)
  })

  syncAssistantArtifactCard({
    panel,
    displayEntries,
    messageElements,
    messages: getArtifactMessages?.() ?? getMessages(),
    streaming,
    onOpenFilePreview,
    onRollbackTurn,
    rolledBackTurns,
    onReviewFileChanges,
    onRevealFile,
  })

  const processMessageElements = [...messageElements]
  if (streaming) {
    const streamingAssistant = getStreamingAssistantMessage(panel)
    if (streamingAssistant) {
      streamingAssistant.classList.add('quickforge-assistant-message')
      processMessageElements.push(streamingAssistant)
    }
  }
  decorateProcessBlocks(panel, processMessageElements, streaming)
  messageElements.forEach((element, index) => {
    syncGoalIterationDivider(element, displayEntries[index]?.message.details)
  })
}

/**
 * Lightweight decoration for pure streaming frames.
 *
 * A `message_update` can only change the streaming row's rendered content. The
 * committed rows, their action buttons, artifact cards, goal dividers and the
 * composer bindings cannot change until a structural event, so this pass only
 * reconciles process folding (including its thinking hints). The full pass
 * still runs on message/tool boundaries and DOM structure changes.
 */
export function decorateStreamingMessages(
  panel: HTMLElement,
  messageRows?: HTMLElement[],
  isStreaming = true,
) {
  const messageElements = messageRows ?? getPrimaryMessageElements(panel)
  const processMessageElements = [...messageElements]
  if (isStreaming) {
    const streamingAssistant = getStreamingAssistantMessage(panel)
    if (streamingAssistant) {
      streamingAssistant.classList.add('quickforge-assistant-message')
      processMessageElements.push(streamingAssistant)
    }
  }
  decorateProcessBlocks(panel, processMessageElements, isStreaming)
}
