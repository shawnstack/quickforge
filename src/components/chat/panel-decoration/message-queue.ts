import { t } from '@/lib/i18n'
import { isMobileViewportNow, isTouchMobileDevice } from '@/hooks/useMobileViewport'
import type { ComposerQueueAction, ComposerToolbarElement } from '../surface/MessageEditorToolbar'
import type { MessageEditorElement } from '../chat-utils'
import { showAlert } from '@/components/ui/confirm-dialog'
import {
  moveQueuedMessage,
  moveQueuedMessageToHead,
  enqueueQueuedMessage,
  replaceQueuedMessageText,
  type MessageQueueState,
  type QueuedMessage,
} from '@/lib/message-queue'
import {
  captureLiveEditSnapshot,
  clearComposerEditor,
  createDragGhost,
  createQueueHeader,
  createQueueRowShell,
  isSuggestionMenu,
  populateQueueDisplayRow,
  populateQueueEditRow,
} from './message-queue-dom'

export type MessageQueuePanelState = MessageQueueState

const DRAG_THRESHOLD_PX = 6
const EDGE_SCROLL_ZONE_PX = 26
const EDGE_SCROLL_STEP_PX = 7

type RowDragSession = {
  cancel: () => void
}

// Move/up must live on window capture — handle-scoped listeners lose the
// release once implicit pointer capture kicks in. All session state is owned
// by the calling controller; nothing is module-global.
function beginRowDragSession({
  rowEl,
  listEl,
  startEvent,
  onCommit,
  onEnd,
}: {
  rowEl: HTMLElement
  listEl: HTMLElement
  startEvent: PointerEvent
  onCommit: (toIndex: number) => void
  onEnd: (moved: boolean) => void
}): RowDragSession | null {
  if (rowEl.querySelector('.quickforge-msg-queue-edit-input')) return null

  const handle = rowEl.querySelector<HTMLElement>('.quickforge-msg-queue-handle')
  if (!handle) return null
  if (startEvent.button !== undefined && startEvent.button !== 0) return null
  startEvent.preventDefault()

  const startX = startEvent.clientX
  const startY = startEvent.clientY
  const rect = rowEl.getBoundingClientRect()
  let ghost: HTMLElement | null = null
  let moved = false
  let done = false
  let scrollRaf: number | null = null
  let lastClientY = startEvent.clientY

  function buildGhost() {
    ghost = createDragGhost(rowEl, rect)
  }

  function placeholderIndex() {
    return Array.prototype.indexOf.call(listEl.children, rowEl)
  }

  function movePlaceholder(clientY: number) {
    const siblings = Array.prototype.filter.call(listEl.children, (child: Element) => child !== rowEl) as Element[]
    let targetIndex = siblings.length
    for (let i = 0; i < siblings.length; i++) {
      const box = siblings[i].getBoundingClientRect()
      if (clientY < box.top + box.height / 2) {
        targetIndex = i
        break
      }
    }
    if (targetIndex === placeholderIndex()) return
    listEl.insertBefore(rowEl, siblings[targetIndex] ?? null)
  }

  function tick() {
    scrollRaf = null
    const listRect = listEl.getBoundingClientRect()
    if (lastClientY < listRect.top + EDGE_SCROLL_ZONE_PX) listEl.scrollTop -= EDGE_SCROLL_STEP_PX
    else if (lastClientY > listRect.bottom - EDGE_SCROLL_ZONE_PX) listEl.scrollTop += EDGE_SCROLL_STEP_PX
    movePlaceholder(lastClientY)
    if (ghost) ghost.style.top = `${rect.top + (lastClientY - startY)}px`
    if (moved && !done) scrollRaf = requestAnimationFrame(tick)
  }

  function cleanup() {
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    if (scrollRaf !== null) {
      cancelAnimationFrame(scrollRaf)
      scrollRaf = null
    }
    if (ghost) {
      ghost.remove()
      ghost = null
    }
    rowEl.classList.remove('quickforge-msg-queue-item--drag-placeholder')
    document.documentElement.style.userSelect = ''
    document.body.style.cursor = ''
    done = true
    onEnd(moved)
  }

  function onMove(event: PointerEvent) {
    if (done) return
    lastClientY = event.clientY
    if (!moved) {
      if (Math.abs(event.clientY - startY) < DRAG_THRESHOLD_PX && Math.abs(event.clientX - startX) < DRAG_THRESHOLD_PX) return
      moved = true
      buildGhost()
    }
    if (scrollRaf === null) scrollRaf = requestAnimationFrame(tick)
    event.preventDefault()
  }

  function onUp() {
    if (done || !moved) {
      cleanup()
      return
    }
    movePlaceholder(lastClientY)
    onCommit(placeholderIndex())
    cleanup()
  }

  function onCancel() {
    if (done) return
    cleanup()
  }

  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onCancel, true)
  return { cancel: onCancel }
}

function isQueueAnchorFollower(element: Element | null): boolean {
  return Boolean(
    element
    && (element.classList.contains('quickforge-todo-summary')
      || element.classList.contains('quickforge-goal-strip')
      || element.classList.contains('qf-message-editor')
      || isSuggestionMenu(element)),
  )
}

export function createMessageQueuePanelController({
  panel,
  enabled,
  isStreaming,
  getSendingId,
  steeringEnabled,
  isAskPending,
  submitAskText,
  onChange,
  onComposerCleared,
  submitJump,
  resumeQueue,
}: {
  panel: HTMLElement
  enabled: boolean
  isStreaming: () => boolean
  getSendingId?: () => string | undefined
  steeringEnabled: () => boolean
  isAskPending?: () => boolean
  submitAskText?: (text: string) => boolean
  onChange: () => void
  onComposerCleared: () => void
  submitJump: (item: QueuedMessage) => Promise<void>
  resumeQueue: () => void
}) {
  let root: HTMLElement | null = null
  let paused = false
  let pauseReason: MessageQueueState['pauseReason']
  let items: QueuedMessage[] = []
  let editingId: string | null = null
  let jumpingId: string | null = null
  let boundTextarea: HTMLTextAreaElement | null = null
  let keydownHandler: ((event: KeyboardEvent) => void) | null = null
  let dragSession: RowDragSession | null = null
  let renderDeferredByDrag = false
  let renderedSignature: string | null = null
  let disposed = false

  const notify = () => {
    onChange()
    render()
  }

  function removeItemById(id: string) {
    if (pauseReason === 'send-failed' && items[0]?.id === id) pauseReason = undefined
    items = items.filter((item) => item.id !== id)
    if (editingId === id) editingId = null
    if (items.length === 0) {
      paused = false
      pauseReason = undefined
    }
    notify()
  }

  function editItemText(id: string, text: string) {
    const next = replaceQueuedMessageText(items, id, text)
    if (next) items = next
  }

  function enqueueTextValue(text: string, pastedFilePaths?: unknown): QueuedMessage | null {
    const next = enqueueQueuedMessage(items, text, pastedFilePaths)
    if (!next) return null
    items = next
    notify()
    return items[items.length - 1] ?? null
  }

  const getEditor = () => panel.querySelector<MessageEditorElement & { pastedFilePaths?: unknown }>('.qf-message-editor')

  const ensureRoot = () => {
    const editor = getEditor()
    const composerShell = editor?.parentElement
    if (!root) {
      root = document.createElement('section')
      root.className = 'quickforge-msg-queue'
    }
    if (!composerShell) return false
    const suggestionMenu = Array.from(composerShell.children).find((element) => isSuggestionMenu(element))
    const insertionTarget = suggestionMenu ?? editor
    if (!insertionTarget) return false
    if (root.parentElement !== composerShell || !isQueueAnchorFollower(root.nextElementSibling)) {
      composerShell.insertBefore(root, insertionTarget)
    }
    return true
  }

  let boundToolbar: ComposerToolbarElement | null = null
  const submitComposer = (event?: KeyboardEvent, intent?: ComposerQueueAction['kind']) => {
    const textarea = boundTextarea
    if (!enabled || disposed || !textarea || textarea.readOnly || textarea.disabled) return
    const askPending = isAskPending?.()
    if (intent && intent !== (askPending ? 'answer' : 'queue')) return
    if (!askPending && !isStreaming()) return
    const editor = getEditor()
    if (!editor || editor.querySelector('textarea') !== textarea) return
    const hasAttachments = Array.isArray(editor.attachments) && editor.attachments.length > 0
    const value = editor.value ?? textarea.value
    if (!value.trim() && !hasAttachments) return
    event?.preventDefault()
    event?.stopPropagation()
    if (hasAttachments) {
      void showAlert(t('queueAttachmentsUnsupported'))
      return
    }
    const accepted = askPending ? submitAskText?.(value) : enqueueTextValue(value, editor.pastedFilePaths)
    if (!accepted) return
    clearComposerEditor(editor, textarea)
    onComposerCleared()
  }

  const queueAction: ComposerQueueAction = { kind: 'queue', submit: () => submitComposer(undefined, 'queue') }
  const answerAction: ComposerQueueAction = { kind: 'answer', submit: () => submitComposer(undefined, 'answer') }

  const bindTextarea = () => {
    const editor = getEditor()
    const textarea = editor?.querySelector<HTMLTextAreaElement>('textarea')
    if (textarea === boundTextarea) return
    unbindTextarea()
    if (!textarea) return
    keydownHandler = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === 'Process') return
      if (event.key !== 'Enter' || event.shiftKey || isTouchMobileDevice()) return
      if (event.keyCode === 229) {
        event.stopPropagation()
        return
      }
      submitComposer(event)
    }
    textarea.addEventListener('keydown', keydownHandler, true)
    boundTextarea = textarea
  }

  const unbindTextarea = () => {
    boundToolbar?.setQueueAction?.(null)
    boundToolbar = null
    if (boundTextarea && keydownHandler) boundTextarea.removeEventListener('keydown', keydownHandler, true)
    boundTextarea = null
    keydownHandler = null
  }

  const render = () => {
    if (!enabled) return
    if (dragSession) {
      renderDeferredByDrag = true
      return
    }
    if (items.length === 0) {
      root?.remove()
      root = null
      return
    }
    const hadRoot = root?.isConnected === true
    if (!ensureRoot() || !root) return
    bindTextarea()

    const sendingId = getSendingId?.()
    const signature = JSON.stringify({
      pauseReason,
      sendingId,
      items,
      paused,
      streaming: isStreaming(),
      canSteer: steeringEnabled(),
      jumpingId,
      editingId,
    })
    if (hadRoot && root.isConnected && renderedSignature === signature) return

    const liveInput = root.querySelector<HTMLInputElement>('.quickforge-msg-queue-edit-input')
    const liveEdit = liveInput && editingId !== null && liveInput.dataset.queueItemId === editingId
      ? captureLiveEditSnapshot(liveInput)
      : null

    root.replaceChildren()

    root.append(createQueueHeader(items.length, paused ? {
      reason: pauseReason,
      disabled: isStreaming() || Boolean(sendingId || editingId || jumpingId),
      onResume: resumeQueue,
    } : undefined))
    const list = document.createElement('ul')
    list.className = 'quickforge-msg-queue-list'
    items.forEach((item, index) => {
      const { row, dragHandle, actions } = createQueueRowShell(index)

      if (editingId === item.id) {
        populateQueueEditRow({
          row,
          actions,
          itemId: item.id,
          initialValue: liveEdit ? liveEdit.value : item.text,
          liveEdit,
          onCommit: (nextValue) => {
            editItemText(item.id, nextValue)
            editingId = null
            notify()
          },
          onCancel: () => {
            editingId = null
            render()
          },
        })
        list.append(row)
        return
      }

      const canJump = steeringEnabled() && isStreaming() && !jumpingId && !sendingId
      populateQueueDisplayRow({
        row,
        actions,
        textContent: item.text,
        canJump,
        onJump: () => {
          void (async () => {
            jumpingId = item.id
            render()
            try {
              await submitJump(item)
            } finally {
              if (jumpingId === item.id) jumpingId = null
              render()
            }
          })()
        },
        onEdit: () => {
          editingId = item.id
          render()
        },
        onDelete: () => {
          removeItemById(item.id)
        },
      })

      if (item.id === sendingId || item.id === jumpingId) {
        row.setAttribute('aria-busy', 'true')
        actions.querySelectorAll('button').forEach((button) => { button.disabled = true })
        list.append(row)
        return
      }
      dragHandle.addEventListener('pointerdown', (pointerEvent) => {
        if (dragSession) return
        dragSession = beginRowDragSession({
          rowEl: row,
          listEl: list,
          startEvent: pointerEvent,
          onCommit: (toIndex) => {
            const previousHead = items[0]
            items = moveQueuedMessage(items, item.id, toIndex)
            if (pauseReason === 'send-failed' && items[0] !== previousHead) pauseReason = undefined
            notify()
          },
          onEnd: (moved) => {
            dragSession = null
            if (disposed) return
            if (moved) renderedSignature = null
            if (moved || renderDeferredByDrag) {
              renderDeferredByDrag = false
              render()
            }
          },
        })
      })

      list.append(row)
    })
    root.append(list)
    renderedSignature = signature
  }

  const syncStreamingChrome = () => {
    const textarea = boundTextarea
    if (!textarea) return
    const toolbar = getEditor()?.querySelector<ComposerToolbarElement>('.quickforge-composer-toolbar') ?? null
    if (toolbar !== boundToolbar) {
      boundToolbar?.setQueueAction?.(null)
      boundToolbar = toolbar
    }
    const askPending = isAskPending?.()
    const action = askPending ? (submitAskText ? answerAction : null) : isStreaming() ? queueAction : null
    toolbar?.setQueueAction?.(textarea.readOnly || textarea.disabled ? null : action)
    if (textarea.readOnly || textarea.disabled) return
    if (askPending) {
      textarea.placeholder = isMobileViewportNow() ? t('askUserMobileComposerPlaceholder') : t('askUserComposerPlaceholder')
    } else if (action) textarea.placeholder = t('messageQueuePlaceholder')
  }

  return {
    update() {
      if (!enabled || disposed) return
      bindTextarea()
      syncStreamingChrome()
      render()
    },
    getState(): MessageQueuePanelState {
      return { items: [...items], paused, ...(pauseReason ? { pauseReason } : {}) }
    },
    hydrate(state: MessageQueuePanelState) {
      if (!enabled) return
      items = [...state.items]
      paused = state.paused
      pauseReason = state.paused ? state.pauseReason : undefined
      notify()
    },
    enqueueText(text: string): QueuedMessage | null {
      return enqueueTextValue(text)
    },
    removeItem(id: string) {
      removeItemById(id)
    },
    editItem(id: string, text: string) {
      editItemText(id, text)
    },
    moveItemToHead(id: string) {
      items = moveQueuedMessageToHead(items, id)
      notify()
    },
    setPaused(value: boolean, reason?: MessageQueueState['pauseReason']) {
      if (paused === value && pauseReason === reason) return
      paused = value
      pauseReason = value ? reason : undefined
      notify()
    },
    cleanup() {
      disposed = true
      const session = dragSession
      dragSession = null
      renderDeferredByDrag = false
      session?.cancel()
      unbindTextarea()
      root?.remove()
      root = null
      items = []
      paused = false
      editingId = null
      jumpingId = null
    },
  }
}

export type MessageQueuePanelController = ReturnType<typeof createMessageQueuePanelController>
