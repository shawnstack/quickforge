import type { MessageEditorElement } from '../chat-utils'
import { shouldSendComposerInput } from '@/lib/chat-capabilities'
import { t } from '@/lib/i18n'

const LARGE_PASTE_ATTACHMENT_THRESHOLD = 3000

const TEXT_ATTACHMENT_DECORATION_RETRY_DELAYS = [0, 50, 150, 300, 600]

/**
 * Composer 大段粘贴文本附件 tile 装饰：给最后一块 `.qf-attachment-tile`
 * 挂上「系统文件管理器中打开」提示与点击劫持（path 存在 dataset，点击时读取，
 * 路径变化无需重绑；bound 保证每 tile 只安装一个监听，重复装饰幂等）。
 *
 * React 提交附件列表是异步的（onFilesChange → setState → 渲染），一次性
 * `setTimeout(0)` 可能在 DOM 提交前跑空，因此沿用草稿恢复的「先执行 + rAF/定时
 * 重试」策略：命中即取消，未命中按固定节奏重试有限次后放弃。
 *
 * 导出仅供测试（tests/frontend/editor-bindings.test.ts 驱动重试与幂等）。
 */
export function decorateComposerTextAttachmentTile(
  editor: MessageEditorElement,
  path: string,
  onOpenLocalFilePath?: (path: string) => void,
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
    const tile = editor.querySelector<HTMLElement>('.qf-attachment-tile:last-of-type')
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
    editor.addEventListener('drop', state.dropHandler, true)
    state.dropBound = true
  } else if (!wantDrop && state.dropBound) {
    editor.removeEventListener('drop', state.dropHandler, true)
    state.dropBound = false
  }
  editor.__quickforgeAttachmentPasteGuard = state.attachmentsEnabled ? undefined : state.pasteHandler
  editor.__quickforgeAttachmentDropGuard = state.attachmentsEnabled ? undefined : state.dropHandler
  editor.__quickforgeLargePasteHandler = state.attachmentsEnabled && state.sessionId ? state.pasteHandler : undefined
}

function ensureEditorDomListeners(
  editor: MessageEditorElement,
  next: Omit<BoundEditorListenersState, 'pasteHandler' | 'dropHandler' | 'pasteBound' | 'dropBound'>,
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
    if (!current.sessionId || hasFiles) return
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (text.length < LARGE_PASTE_ATTACHMENT_THRESHOLD || text.length > 2_000_000) return
    event.preventDefault()
    event.stopPropagation()
    const target = event.target as HTMLTextAreaElement | null
    const currentText = editor.value ?? target?.value ?? ''
    void fetch(`/api/agents/${encodeURIComponent(current.sessionId)}/text-attachment`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, fileName: `pasted-content-${new Date().toISOString().slice(0, 10)}.txt` }),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json() as { attachment?: unknown }
      if (!payload.attachment) throw new Error('Missing attachment')
      const attachment = payload.attachment as { path?: string }
      editor.attachments = [...(editor.attachments ?? []), payload.attachment]
      current.onFilesChange(editor.attachments)
      editor.requestUpdate?.()
      if (attachment.path) {
        decorateComposerTextAttachmentTile(editor, attachment.path, current.onOpenLocalFilePath)
      }
    }).catch(() => {
      editor.value = `${currentText}${currentText ? '\n\n' : ''}${text}`
      editor.requestUpdate?.()
    })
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
