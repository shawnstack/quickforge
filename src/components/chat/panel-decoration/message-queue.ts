import { t } from '@/lib/i18n'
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
  createPausedBanner,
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

  // Hoisted so DOM closures below and the returned API share one implementation.
  function setPausedFlag(value: boolean) {
    if (paused === value) return
    paused = value
    notify()
  }

  function removeItemById(id: string) {
    items = items.filter((item) => item.id !== id)
    if (editingId === id) editingId = null
    if (items.length === 0) paused = false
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

  const getEditor = () => panel.querySelector<HTMLElement>('.qf-message-editor')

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

  const bindTextarea = () => {
    const editor = getEditor()
    const textarea = editor?.querySelector<HTMLTextAreaElement>('textarea')
    if (!textarea || textarea === boundTextarea) return
    unbindTextarea()
    const consumeComposer = () => {
      clearComposerEditor(getEditor(), textarea)
      onComposerCleared()
    }
    keydownHandler = (event: KeyboardEvent) => {
      if (!enabled) return
      if (event.isComposing || event.key === 'Process') return
      if (event.key !== 'Enter' || event.shiftKey) return
      if (event.keyCode === 229) {
        event.stopPropagation()
        return
      }
      const askPending = isAskPending?.()
      if (!askPending && !isStreaming()) return
      const editorAttachments = (editor as { attachments?: unknown[] } | null)?.attachments
      const hasAttachments = Array.isArray(editorAttachments) && editorAttachments.length > 0
      const value = (editor as { value?: string })?.value ?? textarea.value ?? ''
      if (!value.trim() && !hasAttachments) return
      event.preventDefault()
      event.stopPropagation()
      if (hasAttachments) {
        void showAlert(t('queueAttachmentsUnsupported'))
        return
      }
      if (askPending) {
        if (submitAskText?.(value)) consumeComposer()
        return
      }
      if (enqueueTextValue(value, (editor as { pastedFilePaths?: unknown })?.pastedFilePaths)) consumeComposer()
    }
    textarea.addEventListener('keydown', keydownHandler, true)
    boundTextarea = textarea
  }

  const unbindTextarea = () => {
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
    if (items.length === 0 && !paused) {
      root?.remove()
      root = null
      return
    }
    const hadRoot = root?.isConnected === true
    if (!ensureRoot() || !root) return
    bindTextarea()

    const signature = JSON.stringify({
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

    if (items.length > 0) {
      root.append(createQueueHeader(items.length))
    }

    if (paused) {
      root.append(createPausedBanner(items.length, () => {
        setPausedFlag(false)
        resumeQueue()
      }))
    }

    if (items.length === 0) {
      renderedSignature = signature
      return
    }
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

      const canJump = steeringEnabled() && isStreaming() && jumpingId !== item.id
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

      dragHandle.addEventListener('pointerdown', (pointerEvent) => {
        if (dragSession) return
        dragSession = beginRowDragSession({
          rowEl: row,
          listEl: list,
          startEvent: pointerEvent,
          onCommit: (toIndex) => {
            items = moveQueuedMessage(items, item.id, toIndex)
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
    if (!enabled) return
    const editor = getEditor()
    const textarea = editor?.querySelector<HTMLTextAreaElement>('textarea')
    if (!textarea) return
    if (isAskPending?.()) textarea.placeholder = t('askUserComposerPlaceholder')
    else if (isStreaming()) textarea.placeholder = t('messageQueuePlaceholder')
  }

  return {
    update() {
      if (!enabled) return
      bindTextarea()
      syncStreamingChrome()
      render()
    },
    getState(): MessageQueuePanelState {
      return { items: [...items], paused }
    },
    hydrate(state: MessageQueuePanelState) {
      if (!enabled) return
      items = [...state.items]
      paused = state.paused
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
    setPaused(value: boolean) {
      setPausedFlag(value)
    },
    consumeHead(): QueuedMessage | null {
      if (paused || items.length === 0) return null
      const [head, ...rest] = items
      items = rest
      notify()
      return head ?? null
    },
    restoreHead(item: QueuedMessage) {
      items = [item, ...items.filter((candidate) => candidate.id !== item.id)]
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
