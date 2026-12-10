import { formatMessageTime, replaceSvg } from '../chat-utils'
import { t } from '@/lib/i18n'
import {
  copiedIcon,
  copyIcon,
  retryIcon,
  rollbackIcon,
} from './icons'
import { showRollbackConfirmPopover } from './rollback-confirm-popover'
import {
  closeInlineMessageEditor,
  closeInlineMessageEditors,
  isInlineMessageEditorOpen,
  openInlineMessageEditor,
} from './inline-message-editor'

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

export function createIconActionButton(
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

/** 创建消息复制按钮；复制失败由 onCopyAnswer 负责提示，这里不吞反馈外多余异常。 */
export function createCopyActionButton(
  getText: () => string,
  onCopyAnswer: (text: string) => Promise<void> | void,
) {
  const title = t('copy')
  return createIconActionButton('copy', title, copyIcon, async (button) => {
    const text = getText()
    if (!text) return
    try {
      await onCopyAnswer(text)
      showCopiedFeedback(button, title, copyIcon)
    } catch {
      return
    }
  })
}

function createMessageTime(timestamp: number): HTMLElement | null {
  if (!timestamp) return null
  const time = document.createElement('span')
  time.className = 'quickforge-message-time'
  time.textContent = formatMessageTime(timestamp)
  return time
}

/** 同步操作栏内消息时间戳：有时间戳则更新或按角色插在首/尾，否则移除旧节点。 */
export function syncMessageTime(actionsContainer: HTMLElement, messageTimeValue: number, isAssistant: boolean) {
  const existingTime = actionsContainer.querySelector<HTMLElement>('.quickforge-message-time')
  if (messageTimeValue > 0) {
    if (existingTime) {
      const expectedTime = formatMessageTime(messageTimeValue)
      if (existingTime.textContent !== expectedTime) existingTime.textContent = expectedTime
      return
    }
    const time = createMessageTime(messageTimeValue)
    if (!time) return
    if (isAssistant) actionsContainer.append(time)
    else actionsContainer.prepend(time)
  } else {
    existingTime?.remove()
  }
}

export type RollbackPopoverDeps = {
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

export function createRollbackAction(options: RollbackPopoverDeps) {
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

export type ReconcileMessageActionsOptions = {
  element: HTMLElement
  existingActions: HTMLElement
  actionsClass: string
  readOnly: boolean
  historyActionsDisabled: boolean
  allowRollback: boolean
  allowRetry: boolean
  disableFork: boolean
  isLastUserRow: boolean
  isAssistant: boolean
  messageTimeValue: number
  isStreaming: () => boolean
  liveIndex: () => number
  onRetryFromMessage: (messageIndex: number) => void
  onClearRollbackPopover: () => void
}

/** 复用既有底部操作栏时对账按钮可见性、禁用态、重试按钮与时间戳。 */
export function reconcileExistingMessageActions(options: ReconcileMessageActionsOptions) {
  const {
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
    onClearRollbackPopover,
  } = options

  existingActions.className = actionsClass
  if (existingActions.parentElement === element && existingActions !== element.lastElementChild) {
    element.append(existingActions)
  }
  if (readOnly) onClearRollbackPopover()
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

  if (isStreaming()) onClearRollbackPopover()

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

  syncMessageTime(existingActions, messageTimeValue, isAssistant)
}
