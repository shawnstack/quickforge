import type { MessageEditorElement } from '../chat-utils'
import { shouldSendComposerInput } from '@/lib/chat-capabilities'
import { t } from '@/lib/i18n'
import { DEFAULT_MAX_FILES } from '../surface/message-editor-helpers'

const LARGE_PASTE_ATTACHMENT_THRESHOLD = 3000

const TEXT_ATTACHMENT_DECORATION_RETRY_DELAYS = [0, 50, 150, 300, 600]

function findAttachmentTile(editor: MessageEditorElement, attachmentId?: string): HTMLElement | null {
  if (attachmentId && typeof editor.querySelectorAll === 'function') {
    const tiles = Array.from(editor.querySelectorAll<HTMLElement>('.qf-attachment-tile'))
    const matched = tiles.find((candidate) => candidate.dataset?.attachmentId === attachmentId)
    if (matched) return matched
    return null
  }
  return editor.querySelector<HTMLElement>('.qf-attachment-tile:last-of-type')
}

/**
 * Composer 大段粘贴文本附件 tile 装饰：按附件 id（缺省回退最后一块）给
 * `.qf-attachment-tile` 挂上「系统文件管理器中打开」提示与点击劫持。
 */
export function decorateComposerTextAttachmentTile(
  editor: MessageEditorElement,
  path: string,
  onOpenLocalFilePath?: (path: string) => void,
  attachmentId?: string,
): () => void {
  let cancelled = false
  let animationFrame: number | undefined
  const timers = new Set<number>()

  const cancel = () => {
    cancelled = true
    if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame)
    animationFrame = undefined
    timers.forEach((timer) => window.clearTimeout(timer))
    timers.clear()
  }

  const apply = () => {
    if (cancelled) return
    const tile = findAttachmentTile(editor, attachmentId)
    if (!tile) return
    tile.setAttribute('title', `${t('openAttachmentInFileManager')}：${path}`)
    tile.dataset.quickforgeTextAttachmentPath = path
    if (tile.dataset.quickforgeTextAttachmentBound !== '1') {
      tile.dataset.quickforgeTextAttachmentBound = '1'
      tile.addEventListener('click', (clickEvent) => {
        const target = clickEvent.target as Element | null
        if (target?.closest?.('.qf-attachment-tile-remove')) return
        clickEvent.stopPropagation()
        const currentPath = tile.dataset.quickforgeTextAttachmentPath
        if (currentPath) onOpenLocalFilePath?.(currentPath)
      }, true)
    }
    cancel()
  }

  apply()
  if (!cancelled) {
    animationFrame = window.requestAnimationFrame(apply)
    for (const delay of TEXT_ATTACHMENT_DECORATION_RETRY_DELAYS) {
      const timer = window.setTimeout(() => {
        timers.delete(timer)
        apply()
      }, delay)
      timers.add(timer)
    }
  }
  return cancel
}

type BoundEditorListenersState = {
  attachmentsEnabled: boolean
  sessionId?: string
  onFilesChange: (files: unknown[]) => void
  onOpenLocalFilePath?: (path: string) => void
  pasteHandler: (event: ClipboardEvent) => void
  dragOverHandler: (event: DragEvent) => void
  dropHandler: (event: DragEvent) => void
  pasteBound: boolean
  dropBound: boolean
}

const boundEditorStates = new WeakMap<MessageEditorElement, BoundEditorListenersState>()

function syncEditorDomListeners(editor: MessageEditorElement, state: BoundEditorListenersState) {
  const wantPaste = !state.attachmentsEnabled || Boolean(state.sessionId)
  const wantDrop = !state.attachmentsEnabled
  if (wantPaste && !state.pasteBound) {
    editor.addEventListener('paste', state.pasteHandler, true)
    state.pasteBound = true
  } else if (!wantPaste && state.pasteBound) {
    editor.removeEventListener('paste', state.pasteHandler, true)
    state.pasteBound = false
  }
  if (wantDrop && !state.dropBound) {
    editor.addEventListener('dragover', state.dragOverHandler, true)
    editor.addEventListener('drop', state.dropHandler, true)
    state.dropBound = true
  } else if (!wantDrop && state.dropBound) {
    editor.removeEventListener('dragover', state.dragOverHandler, true)
    editor.removeEventListener('drop', state.dropHandler, true)
    state.dropBound = false
  }
  editor.__quickforgeAttachmentPasteGuard = state.attachmentsEnabled ? undefined : state.pasteHandler
  editor.__quickforgeAttachmentDropGuard = state.attachmentsEnabled ? undefined : state.dropHandler
  editor.__quickforgeLargePasteHandler = state.attachmentsEnabled && state.sessionId ? state.pasteHandler : undefined
}

function ensureEditorDomListeners(
  editor: MessageEditorElement,
  next: Omit<BoundEditorListenersState, 'pasteHandler' | 'dragOverHandler' | 'dropHandler' | 'pasteBound' | 'dropBound'>,
) {
  const existing = boundEditorStates.get(editor)
  if (existing) {
    existing.attachmentsEnabled = next.attachmentsEnabled
    existing.sessionId = next.sessionId
    existing.onFilesChange = next.onFilesChange
    existing.onOpenLocalFilePath = next.onOpenLocalFilePath
    syncEditorDomListeners(editor, existing)
    return
  }

  const handlePaste = (event: ClipboardEvent) => {
    const current = boundEditorStates.get(editor)
    if (!current) return
    const hasFiles = [...(event.clipboardData?.items ?? [])].some((item) => item.kind === 'file')
    if (!current.attachmentsEnabled) {
      if (!hasFiles) return
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (!current.sessionId || current.sessionId.startsWith('pending-') || hasFiles) return
    if ((editor.attachments?.length ?? 0) >= DEFAULT_MAX_FILES) return
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (text.length < LARGE_PASTE_ATTACHMENT_THRESHOLD || text.length > 2_000_000) return
    event.preventDefault()
    event.stopPropagation()
    const target = event.target as HTMLTextAreaElement | null
    const requestSessionId = current.sessionId
    void fetch(`/api/agents/${encodeURIComponent(requestSessionId)}/text-attachment`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, fileName: `pasted-content-${new Date().toISOString().slice(0, 10)}.txt` }),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json() as { attachment?: unknown }
      if (!payload.attachment) throw new Error('Missing attachment')
      const latest = boundEditorStates.get(editor)
      if (!latest || latest.sessionId !== requestSessionId || !latest.attachmentsEnabled) return
      const existingAttachments = editor.attachments ?? []
      if (existingAttachments.length >= DEFAULT_MAX_FILES) throw new Error('Max attachments reached')
      const attachment = payload.attachment as { id?: string; path?: string }
      editor.attachments = [...existingAttachments, payload.attachment]
      latest.onFilesChange(editor.attachments)
      editor.requestUpdate?.()
      if (attachment.path) {
        decorateComposerTextAttachmentTile(editor, attachment.path, latest.onOpenLocalFilePath, attachment.id)
      }
    }).catch(() => {
      const latest = boundEditorStates.get(editor)
      if (latest && latest.sessionId !== requestSessionId) return
      const liveText = editor.value ?? target?.value ?? ''
      const nextText = `${liveText}${liveText ? '\n\n' : ''}${text}`
      editor.value = nextText
      editor.onInput?.(nextText)
      editor.requestUpdate?.()
    })
  }

  const handleDragOver = (event: DragEvent) => {
    const current = boundEditorStates.get(editor)
    if (!current || current.attachmentsEnabled) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
  }

  const handleDrop = (event: DragEvent) => {
    const current = boundEditorStates.get(editor)
    if (!current || current.attachmentsEnabled) return
    if ((event.dataTransfer?.files.length ?? 0) === 0) return
    event.preventDefault()
    event.stopPropagation()
  }

  const state: BoundEditorListenersState = {
    ...next,
    pasteHandler: handlePaste,
    dragOverHandler: handleDragOver,
    dropHandler: handleDrop,
    pasteBound: false,
    dropBound: false,
  }
  boundEditorStates.set(editor, state)
  syncEditorDomListeners(editor, state)
}

export function bindEditorCallbacks(options: {
  editor: MessageEditorElement | null
  onInput: (value: string) => void
  onFilesChange: (files: unknown[]) => void
  removeCommandSuggestions: () => void
  updateCommandSuggestions: (value?: string) => void
  removeCapabilitySuggestions: () => void
  updateCapabilitySuggestions: (value?: string) => void
  removeFileReferenceSuggestions?: () => void
  updateFileReferenceSuggestions?: (value?: string) => void
  attachmentsEnabled?: boolean
  onBeforeSend?: (input: string) => void
  sessionId?: string
  onOpenLocalFilePath?: (path: string) => void
}) {
  const {
    editor,
    onInput,
    onFilesChange,
    removeCommandSuggestions,
    updateCommandSuggestions,
    removeCapabilitySuggestions,
    updateCapabilitySuggestions,
    removeFileReferenceSuggestions = () => {},
    updateFileReferenceSuggestions = () => {},
    attachmentsEnabled = true,
    onBeforeSend,
    sessionId,
    onOpenLocalFilePath,
  } = options
  if (!editor) return

  const firstBind = !boundEditorStates.has(editor)
  ensureEditorDomListeners(editor, {
    attachmentsEnabled,
    sessionId,
    onFilesChange,
    onOpenLocalFilePath,
  })
  if (!attachmentsEnabled) {
    editor.attachments = []
    editor.onFilesChange = () => onFilesChange([])
  } else {
    editor.onFilesChange = (attachments) => {
      onFilesChange(attachments ? [...attachments] : [])
    }
  }

  editor.onInput = (value) => {
    onInput(value)
    updateCommandSuggestions(value)
    updateCapabilitySuggestions(value)
    updateFileReferenceSuggestions(value)
  }
  const currentOnSend = editor.onSend
  if (currentOnSend && currentOnSend !== editor.__quickforgePlanWrappedOnSend) {
    editor.__quickforgePlanBaseOnSend = currentOnSend
  }
  const baseOnSend = editor.__quickforgePlanBaseOnSend
  if (baseOnSend) {
    const wrappedOnSend = (input: string, attachments: unknown[]) => {
      const rawText = String(input ?? '')
      if (!shouldSendComposerInput({ attachments: attachmentsEnabled }, rawText, attachments)) return
      onBeforeSend?.(rawText)
      updateCommandSuggestions('')
      removeCommandSuggestions()
      removeCapabilitySuggestions()
      removeFileReferenceSuggestions()
      baseOnSend(rawText, attachmentsEnabled ? attachments : [])
    }
    editor.__quickforgePlanWrappedOnSend = wrappedOnSend
    editor.onSend = wrappedOnSend
  }
  if (firstBind || Boolean(editor.value)) {
    updateCommandSuggestions()
    updateCapabilitySuggestions()
    updateFileReferenceSuggestions()
  }
}
