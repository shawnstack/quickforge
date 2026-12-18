import type { FileContextReference, MessageWithUsage } from '../chat-utils'
import { messageTimestamp } from '../chat-utils'
import { assistantText, draftTextFromUserMessage } from '@/lib/message-utils'
import { t } from '@/lib/i18n'
import { forkIcon, retryIcon } from './icons'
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
import { removeRollbackConfirmPopover } from './rollback-confirm-popover'
import {
  closeInlineMessageEditors,
  EDITING_ATTR,
  hasInlineMessageEditor,
} from './inline-message-editor'
import { decorateTurnErrorRow, isErrorMessage } from './turn-error-row'
import { hasFailedPromptStash, turnErrorKeyOf, type RetryActionResult, type TurnErrorTracker } from './turn-error-state'
import { assistantActionDisplayIndexes } from './message-action-visibility'
import {
  createCopyActionButton,
  createIconActionButton,
  createRollbackAction,
  reconcileExistingMessageActions,
  syncMessageTime,
} from './message-action-controls'
import {
  buildRowDecorationKey,
  buildRowFlagsKey,
  DECORATED_KEY_FLAG,
  decoratePanelProcessBlocks,
  decorateTextAttachmentTiles,
  findLastUserDisplayIndex,
  getPrimaryMessageElements,
  isTrailingTurnAborted,
  resolveDisplayEntries,
  rowMessageIndex,
} from './message-decoration-state'

export { messageDecorationFingerprint } from './message-decoration-state'

const inputClampLabels: InputClampLabels = { collapsed: () => t('expand'), expanded: () => t('collapse') }
const STOPPED_LABEL_CLASS = 'quickforge-message-stopped-label'

/**
 * 手动停止的 assistant 消息渲染 <span class="text-sm
 * text-destructive italic">Request aborted</span>——红色斜体英文，且不带 px-4
 * 缩进贴在消息区左缘。展示层改写为灰色「已停止」并补齐与正文左缘对齐，
 * 仅匹配 assistant 渲染根的直接或一级嵌套子 span，避免误伤 tool 卡内部标签。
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

export type MessageDecorationDeps = {
  panel: HTMLElement
  getMessages: () => MessageWithUsage[]
  messageIndexOffset?: number
  getMessageAtFullIndex?: (fullIndex: number) => MessageWithUsage | undefined
  isStreaming: () => boolean
  onCopyAnswer: (text: string) => Promise<void> | void
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onEditMessageAndResend?: (messageIndex: number, text: string) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => RetryActionResult
  onForkFromMessage: (messageIndex: number) => void
  onRetryAfterError?: (errorMessage: MessageWithUsage, fallbackRetry: () => RetryActionResult) => RetryActionResult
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
  hideFileChanges?: boolean
  historyActionsDisabled?: boolean
  readOnly?: boolean
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
  messageRows?: HTMLElement[]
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
 * 用户消息 slash 前缀 chip 装饰（幂等）：
 * `/skill <name> ` / `/agent <name> ` 前缀渲染为行内 chip，任务正文跟随其后；
 * 复制仍读取 draftTextFromUserMessage 原文。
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

export function decorateUserContextChips(element: HTMLElement, message: MessageWithUsage) {
  const container = element.querySelector<HTMLElement>('.user-message-container')
  if (!container) return
  const existing = container.querySelector<HTMLElement>('.quickforge-message-context-references')
  if (existing?.dataset.qfReactContextChips === 'true') return
  const capabilities = selectedCapabilitiesFromDetails(message.details)
  const references = contextReferencesFromMessage(message)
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
    hideFileChanges = false,
    historyActionsDisabled = false,
    readOnly = false,
    rollbackConfirmTitle = t('rollbackConfirmTitle'),
    rollbackConfirmDescription = t('rollbackConfirm'),
    messageRows,
  } = deps

  const messagesSnapshot = getMessages()
  const displayEntries = resolveDisplayEntries(messagesSnapshot, messageIndexOffset)
  const lastUserDisplayIndex = findLastUserDisplayIndex(displayEntries)
  const lastUserEntry = lastUserDisplayIndex >= 0 ? displayEntries[lastUserDisplayIndex] : undefined
  const trailingTurnAborted = isTrailingTurnAborted(displayEntries)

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

  const rowFlagsKey = buildRowFlagsKey({
    streaming,
    trailingTurnAborted,
    readOnly,
    historyActionsDisabled,
    allowRollback,
    allowRetry,
    disableFork,
    hasOpenLocalFilePath: Boolean(onOpenLocalFilePath),
    hasRetryAfterError: Boolean(onRetryAfterError),
    hasTurnErrorTracker: Boolean(turnErrorTracker),
    hasSwitchModel: Boolean(onSwitchModel),
    turnErrorView,
  })
  const lastUserIndex = lastUserEntry ? lastUserEntry.index : -1
  const messageAtFullIndex = (fullIndex: number) => getMessageAtFullIndex?.(fullIndex)
  const lastUserLiveIndex = () => (lastUserElement ? rowMessageIndex(lastUserElement, lastUserIndex) : lastUserIndex)
  const createCopyButton = (getText: () => string) => createCopyActionButton(getText, onCopyAnswer)

  messageElements.forEach((element, displayIndex) => {
    const entry = displayEntries[displayIndex]
    const rawMessage = entry?.message ?? (element as HTMLElement & { message?: unknown }).message
    const internalGoalMessage = syncGoalInternalMessage(element, rawMessage)
    const compactionMessage = isCompactionMessage(rawMessage)
    const botHeartbeatMessage = isBotHeartbeatMessage(rawMessage)
    const backgroundCommandMessage = isBackgroundCommandMessage(rawMessage)
    if (!entry) return
    if (element.dataset[EDITING_ATTR] === 'true') return
    const liveIndex = () => rowMessageIndex(element, entry.index)
    const liveMessage = (fallback: MessageWithUsage) => messageAtFullIndex(liveIndex()) ?? fallback
    const showAssistantActions = entry.message.role !== 'assistant' || assistantActionIndexes.has(displayIndex)
    const isLastUserRow = !readOnly
      && (allowRetry || historyActionsDisabled)
      && entry.index === lastUserIndex
      && entry.message.role !== 'assistant'
      && !trailingTurnAborted
    const decorationKey = buildRowDecorationKey({
      displayIndex,
      fullIndex: entry.index,
      isTerminalRow: displayIndex === displayEntries.length - 1,
      showAssistantActions,
      isLastUserRow,
      rowFlagsKey,
      message: entry.message,
    })
    if (element.dataset[DECORATED_KEY_FLAG] === decorationKey) return
    element.dataset[DECORATED_KEY_FLAG] = decorationKey
    if (internalGoalMessage || compactionMessage || botHeartbeatMessage || backgroundCommandMessage) {
      element.querySelector('.quickforge-message-actions')?.remove()
      return
    }
    if (
      entry.message.role === 'assistant'
      && element.dataset.qfReactActions === 'true'
      && element.dataset.qfReactTurnError === 'true'
    ) {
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
    const isAssistant = entry.message.role === 'assistant'
    const isTerminalErrorEntry = displayIndex === displayEntries.length - 1 && isErrorMessage(entry.message)
    const showErrorRetryAction = isTerminalErrorEntry
      && Boolean(onRetryAfterError)
      && (Boolean(lastUserEntry) || hasFailedPromptStash(entry.message))
      && !readOnly
      && (allowRetry || historyActionsDisabled)

    if (isAssistant) {
      if (element.dataset.qfReactTurnError !== 'true') {
        decorateTurnErrorRow(element, {
          message: entry.message,
          terminal: isTerminalErrorEntry,
          disabled: historyActionsDisabled || streaming,
          view: turnErrorView,
          tracker: turnErrorTracker,
          onRetry: showErrorRetryAction ? () => onRetryAfterError?.(entry.message, () => (
            lastUserEntry ? onRetryFromMessage(lastUserLiveIndex()) : false
          )) : null,
          onSwitchModel,
        })
      }
      decorateAssistantStoppedText(element, entry.message)
    }

    if (element.dataset.qfReactActions === 'true') return

    const actionsClass = `quickforge-message-actions pointer-events-none mt-1 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 ${isAssistant ? 'px-4 justify-start' : 'mx-4 justify-end'}`
    const existingActions = element.querySelector<HTMLElement>('.quickforge-message-actions')
    if (!showAssistantActions) {
      existingActions?.remove()
      return
    }

    if (existingActions?.dataset.quickforgeLayout === 'message-bottom') {
      reconcileExistingMessageActions({
        element,
        existingActions,
        actionsClass,
        readOnly,
        historyActionsDisabled,
        allowRollback,
        allowRetry,
        disableFork,
        isLastUserRow,
        isAssistant,
        messageTimeValue,
        isStreaming,
        liveIndex,
        onRetryFromMessage,
        onClearRollbackPopover: () => removeRollbackConfirmPopover(panel),
      })
      return
    }
    existingActions?.remove()

    const actions = document.createElement('div')
    actions.dataset.quickforgeLayout = 'message-bottom'
    actions.className = actionsClass

    if (isAssistant) {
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

    syncMessageTime(actions, messageTimeValue, isAssistant)
    element.append(actions)
  })

  syncAssistantArtifactCard({
    panel,
    displayEntries,
    messageElements,
    messages: getArtifactMessages?.() ?? getMessages(),
    streaming,
    hideFileChanges,
    onOpenFilePreview,
    onRollbackTurn,
    rolledBackTurns,
    onReviewFileChanges,
    onRevealFile,
  })

  decoratePanelProcessBlocks(panel, messageElements, streaming)
  messageElements.forEach((element, index) => {
    if (element.dataset.qfReactGoalDivider === 'true') return
    syncGoalIterationDivider(element, displayEntries[index]?.message.details)
  })
}

/**
 * Lightweight decoration for pure streaming frames.
 *
 * Only reconciles process folding (including thinking hints) for the streaming
 * row and committed rows; structural events still run the full decorateMessages pass.
 */
export function decorateStreamingMessages(
  panel: HTMLElement,
  messageRows?: HTMLElement[],
  isStreaming = true,
) {
  const messageElements = messageRows ?? getPrimaryMessageElements(panel)
  decoratePanelProcessBlocks(panel, messageElements, isStreaming, { activeTurnOnly: true })
}
