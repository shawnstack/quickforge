import { t } from '@/lib/i18n'
import type { MessageQueueState } from '@/lib/message-queue'

const SUGGESTION_MENU_CLASSES = [
  'quickforge-command-suggestions',
  'quickforge-file-reference-suggestions',
]

const ICONS = {
  warning: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5m0 3v.1"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="0.8"/><circle cx="15" cy="6" r="0.8"/><circle cx="9" cy="12" r="0.8"/><circle cx="15" cy="12" r="0.8"/><circle cx="9" cy="18" r="0.8"/><circle cx="15" cy="18" r="0.8"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.17 6.83a2.12 2.12 0 0 0-3-3L4 18v3h3z"/><path d="m14 6 4 4"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/></svg>',
}

export type LiveEditSnapshot = {
  value: string
  focused: boolean
  selectionStart: number | null
  selectionEnd: number | null
}

/** Check whether an element is a composer suggestion menu that sits below the queue. */
export function isSuggestionMenu(element: Element | null): boolean {
  return Boolean(element && SUGGESTION_MENU_CLASSES.some((className) => element.classList.contains(className)))
}

/** Snapshot an active edit input so rebuilds preserve typed text, focus, and caret selection. */
export function captureLiveEditSnapshot(input: HTMLInputElement): LiveEditSnapshot {
  return {
    value: input.value,
    focused: document.activeElement === input,
    selectionStart: input.selectionStart,
    selectionEnd: input.selectionEnd,
  }
}

/** Clear the composer textarea and sync the host editor element's value property. */
export function clearComposerEditor(editorElement: HTMLElement | null, textarea: HTMLTextAreaElement): void {
  textarea.value = ''
  if (editorElement) {
    ;(editorElement as { value?: string }).value = ''
    ;(editorElement as { requestUpdate?: () => void }).requestUpdate?.()
  }
}

/** Mount a floating drag ghost cloned from the dragged row and lock document drag styles. */
export function createDragGhost(rowEl: HTMLElement, rect: DOMRect): HTMLElement {
  rowEl.classList.add('quickforge-msg-queue-item--drag-placeholder')
  const ghost = rowEl.cloneNode(true) as HTMLElement
  ghost.classList.remove('quickforge-msg-queue-item--drag-placeholder')
  ghost.classList.add('quickforge-msg-queue-drag-ghost')
  ghost.style.width = `${rect.width}px`
  ghost.style.left = `${rect.left}px`
  ghost.style.top = `${rect.top}px`
  document.body.appendChild(ghost)
  document.documentElement.style.userSelect = 'none'
  document.body.style.cursor = 'grabbing'
  return ghost
}

export function createQueueHeader(count: number, pause?: {
  reason: MessageQueueState['pauseReason']
  disabled: boolean
  onResume: () => void
}): HTMLDivElement {
  const head = document.createElement('div')
  head.className = 'quickforge-msg-queue-head'
  const label = document.createElement('b')
  label.setAttribute('role', 'status')
  if (!pause) {
    label.textContent = t('messageQueueCount', { count })
    head.append(label)
    return head
  }
  const icon = document.createElement('span')
  icon.className = 'quickforge-msg-queue-paused-icon'
  icon.innerHTML = pause.reason ? ICONS.warning : ICONS.pause
  if (pause.reason) head.dataset.error = 'true'
  if (pause.reason === 'send-failed') label.textContent = t('messageQueueSendFailed', { count })
  else if (pause.reason === 'error') label.textContent = t('messageQueueRunFailed', { count })
  else label.textContent = count === 1 ? t('messageQueuePending') : t('messageQueuePaused', { count })
  const resume = document.createElement('button')
  resume.type = 'button'
  resume.className = 'quickforge-msg-queue-resume'
  resume.disabled = pause.disabled
  resume.textContent = pause.reason === 'send-failed' ? t('retry') : count === 1 ? t('composerSend') : t('messageQueueResume')
  resume.addEventListener('click', pause.onResume)
  head.append(icon, label, resume)
  return head
}

/** Build the shared queue item row shell containing the drag handle, order badge, and actions container. */
export function createQueueRowShell(index: number): {
  row: HTMLLIElement
  dragHandle: HTMLSpanElement
  actions: HTMLSpanElement
} {
  const row = document.createElement('li')
  row.className = 'quickforge-msg-queue-item'

  const dragHandle = document.createElement('span')
  dragHandle.className = 'quickforge-msg-queue-handle'
  dragHandle.title = t('messageQueueDragTitle')
  dragHandle.setAttribute('aria-hidden', 'true')
  dragHandle.innerHTML = ICONS.grip
  row.append(dragHandle)

  const order = document.createElement('span')
  order.className = 'quickforge-msg-queue-order'
  if (index === 0) {
    order.title = t('messageQueueNextUp')
    order.innerHTML = ICONS.up
  } else {
    order.textContent = String(index + 1)
    order.title = t('messageQueueItemAt', { index: index + 1 })
  }
  row.append(order)

  const actions = document.createElement('span')
  actions.className = 'quickforge-msg-queue-actions'

  return { row, dragHandle, actions }
}

/** Populate an active inline-edit queue row and restore live input focus/selection when rebuilt mid-edit. */
export function populateQueueEditRow({
  row,
  actions,
  itemId,
  initialValue,
  liveEdit,
  onCommit,
  onCancel,
}: {
  row: HTMLLIElement
  actions: HTMLSpanElement
  itemId: string
  initialValue: string
  liveEdit: LiveEditSnapshot | null
  onCommit: (nextValue: string) => void
  onCancel: () => void
}): void {
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'quickforge-msg-queue-edit-input'
  input.dataset.queueItemId = itemId
  input.value = initialValue
  input.setAttribute('aria-label', t('messageQueueEditTitle'))

  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'quickforge-msg-queue-icon-btn'
  save.title = t('messageQueueEditSave')
  save.innerHTML = ICONS.check

  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'quickforge-msg-queue-icon-btn'
  cancel.title = t('messageQueueEditCancel')
  cancel.innerHTML = ICONS.close

  const commit = () => onCommit(input.value)
  save.addEventListener('click', commit)
  cancel.addEventListener('click', onCancel)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      commit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
  })

  actions.append(save, cancel)
  row.append(input, actions)
  if (!liveEdit || liveEdit.focused) {
    window.requestAnimationFrame(() => {
      input.focus()
      if (liveEdit?.focused && liveEdit.selectionStart !== null) {
        input.setSelectionRange(liveEdit.selectionStart, liveEdit.selectionEnd)
      }
    })
  }
}

/** Populate a read-mode queue row with message preview text and jump/edit/delete controls. */
export function populateQueueDisplayRow({
  row,
  actions,
  textContent,
  canJump,
  onJump,
  onEdit,
  onDelete,
}: {
  row: HTMLLIElement
  actions: HTMLSpanElement
  textContent: string
  canJump: boolean
  onJump: () => void
  onEdit: () => void
  onDelete: () => void
}): void {
  const text = document.createElement('span')
  text.className = 'quickforge-msg-queue-text'
  text.textContent = textContent
  text.title = textContent
  row.append(text)

  const jump = document.createElement('button')
  jump.type = 'button'
  jump.className = 'quickforge-msg-queue-jump-btn'
  jump.innerHTML = `${ICONS.up}<span>${t('messageQueueJumpNow')}</span>`
  jump.title = t('messageQueueJumpTitle')
  jump.disabled = !canJump
  jump.addEventListener('click', onJump)

  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'quickforge-msg-queue-icon-btn'
  edit.title = t('messageQueueEditTitle')
  edit.innerHTML = ICONS.pencil
  edit.addEventListener('click', onEdit)

  const del = document.createElement('button')
  del.type = 'button'
  del.className = 'quickforge-msg-queue-icon-btn quickforge-msg-queue-icon-btn--danger'
  del.title = t('messageQueueDeleteTitle')
  del.innerHTML = ICONS.trash
  del.addEventListener('click', onDelete)

  actions.append(jump, edit, del)
  row.append(actions)
}
