/* eslint-disable react-refresh/only-export-components -- exports the MessageEditor component plus pure keyboard/limit helpers; the re-exported attachment loader is covered by tests. */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CSSProperties, type ClipboardEvent, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Loader2, Paperclip, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t, type AppTextKey } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { showAlert } from '@/components/ui/confirm-dialog'
import { thinkingLevelLabel, toThinkingLevel } from '@/lib/thinking-levels'
import type { Api, Attachment, Model, ThinkingLevel } from './ChatTypes'
import { AttachmentTile } from './AttachmentTile'
import { loadSurfaceAttachment } from './attachment-loader'
import { isDesktopApp } from '@/lib/desktop-app'
import { getDesktopPastedFilePaths } from '@/lib/desktop-file-bridge'
import { canResolveWebPastedPaths, resolveWebPastedPaths } from '@/lib/web-pasted-file-paths'
import { editedRange, expandPathBatches, splicePathBatches, type PathBatch } from './composer-path-chips'
import { useComposerAttachments, useComposerText, type ComposerStore } from './composer-store'

// Re-exported so the surface barrel keeps `loadSurfaceAttachment` on MessageEditor.
export { loadSurfaceAttachment }

/**
 * Message composer.
 *
 * Composer contract:
 * - the text and attachment list live in a `ComposerStore` (see
 *   `composer-store.ts`), NOT in a parent component's state. The parent
 *   (`ChatSurface`) therefore does not re-render per keystroke; only the three
 *   leaf components below subscribe to the slice they actually read.
 * - Enter sends, Shift+Enter inserts a newline, IME composition never
 *   triggers send, Escape aborts while streaming.
 * - Paste/drop/file-picker accept attachments; `maxFiles` / `maxFileSize`
 *   are enforced (defaults 10 files / 20MB).
 *
 * `onInput` / `onFilesChange` are **notifications**, not value sources: they
 * tell the host (draft persistence + the suggestion controllers) what the user
 * just did. The store is already updated by the time they fire.
 */

export const DEFAULT_MAX_FILES = 10
export const DEFAULT_MAX_FILE_SIZE = 20 * 1024 * 1024 // 20MB
export const DEFAULT_ACCEPTED_TYPES =
  'image/*,application/pdf,.docx,.pptx,.xlsx,.xls,.txt,.md,.json,.xml,.html,.css,.js,.ts,.jsx,.tsx,.yml,.yaml'

export { formatPastedFilePaths } from './composer-path-chips'

/** 在当前选区插入路径文本，并返回新的光标位置。 */
export function insertPastedText(textarea: HTMLTextAreaElement, text: string): string {
  const start = textarea.selectionStart ?? textarea.value.length
  const end = textarea.selectionEnd ?? start
  const next = `${textarea.value.slice(0, start)}${text}${textarea.value.slice(end)}`
  const cursor = start + text.length
  textarea.value = next
  textarea.setSelectionRange(cursor, cursor)
  return next
}

/** Minimal keyboard-event shape so the decision logic is unit-testable. */
export interface EditorKeyEventLike {
  key: string
  shiftKey?: boolean
  /** IME composition flag (KeyboardEvent.isComposing); "Process" keys are Safari's variant. */
  isComposing?: boolean
}

export interface EditorKeyDownContext {
  isStreaming: boolean
  processingFiles: boolean
  /** Parent-computed sendability: non-empty text or at least one attachment. */
  canSend: boolean
}

export interface EditorKeyDownDecision {
  action: 'none' | 'send' | 'abort'
  preventDefault: boolean
}

/**
 * Pure keyboard decision for the composer textarea:
 * - IME composition (`isComposing` or the `Process` key) never acts.
 * - Enter without Shift always prevents default; sends only when the editor
 *   can send and no files are being processed.
 * - Escape aborts (and prevents default) while streaming.
 */
export function resolveEditorKeyDown(event: EditorKeyEventLike, context: EditorKeyDownContext): EditorKeyDownDecision {
  // Ignore key events during IME composition (e.g. CJK input).
  if (event.isComposing || event.key === 'Process') {
    return { action: 'none', preventDefault: false }
  }

  if (event.key === 'Enter' && !event.shiftKey) {
    const canSendNow = !context.isStreaming && !context.processingFiles && context.canSend
    return { action: canSendNow ? 'send' : 'none', preventDefault: true }
  }

  if (event.key === 'Escape' && context.isStreaming) {
    return { action: 'abort', preventDefault: true }
  }

  return { action: 'none', preventDefault: false }
}

/**
 * Minimal file shape so limit checks are unit-testable without real Files and
 * work for both `File` and persisted `Attachment` values (which expose
 * `fileName` instead of `name`).
 */
export interface EditorFileLike {
  size: number
}

export interface FileLimitDecision<TFile extends EditorFileLike> {
  /** Files that pass both the count and size limits. */
  accepted: TFile[]
  /** True when the whole batch was rejected because of the max-file limit. */
  countExceeded: boolean
  /** Files within the count limit but larger than maxFileSize. */
  oversized: TFile[]
}

/**
 * Enforce attachment limits. Mirrors the package behavior: exceeding
 * maxFiles rejects the whole batch; oversized files are dropped individually.
 */
export function filterFilesByLimits<TFile extends EditorFileLike>(
  files: TFile[],
  currentCount: number,
  maxFiles: number,
  maxFileSize: number,
): FileLimitDecision<TFile> {
  if (files.length === 0) {
    return { accepted: [], countExceeded: false, oversized: [] }
  }
  if (files.length + currentCount > maxFiles) {
    return { accepted: [], countExceeded: true, oversized: [] }
  }
  const accepted: TFile[] = []
  const oversized: TFile[] = []
  for (const file of files) {
    if (file.size > maxFileSize) oversized.push(file)
    else accepted.push(file)
  }
  return { accepted, countExceeded: false, oversized }
}

const textareaStyle = {
  maxHeight: '200px',
  minHeight: '1lh',
  height: 'auto',
  fieldSizing: 'content',
} as CSSProperties

export interface MessageEditorProps {
  /**
   * Composer hot-path state. Created once by the parent (`ChatSurface`) and
   * stable for the surface's lifetime, so this component and its leaves never
   * re-render because of a prop identity change.
   */
  store: ComposerStore
  isStreaming?: boolean
  /**
   * Streaming but no assistant output yet. Drives the waiting ring on the stop
   * button. React owns this class so the decoration layer no longer has to
   * toggle it (which used to write a class onto React-owned DOM every pass).
   */
  isWaiting?: boolean
  currentModel?: Model<Api>
  /**
   * 当前会话的思考等级。仅用于在模型触发按钮上做只读展示
   * （`模型 · 高`），真正的修改入口在模型弹层底部的滑杆里。
   */
  thinkingLevel?: ThinkingLevel
  allowWebPathPaste?: boolean
  showAttachmentButton?: boolean
  showModelSelector?: boolean
  /**
   * Left-hand control row prefix. The QuickForge "+" menu is rendered here by
   * React; the decoration layer used to prepend it into this row on every pass.
   */
  leadingControls?: ReactNode
  /** Right-hand control row suffix (the QuickForge thinking selector). */
  trailingControls?: ReactNode
  /** Exposes the hidden file input so a sibling control can open the picker. */
  pickAttachment?: (open: () => void) => void
  /**
   * Render the QuickForge composer controls disabled (Side Chat keeps them
   * visible but inert). The model trigger uses this; the "+" and thinking
   * controls receive it as their own `disabled` prop.
   */
  composerControlsDisabled?: boolean
  /**
   * 会话写入租约：本页不是持有者时作曲区只读。
   *
   * 与 `composerControlsDisabled` 的区别是语义：后者让控件「可见但 inert」
   * （Side Chat），这里连输入与发送都必须失效 —— 服务端会以 409
   * `SESSION_LEASE_HELD` 拒绝任何写请求，所以本页不能让人以为能发。
   */
  composerReadOnly?: boolean
  /**
   * 只读时的占位文案键。旁观者（别的窗口在写）和降级（拿不到租约）是两件
   * 不同的事，共用一句「另一个窗口正在写入」会让人以为是自己多开了窗口。
   */
  composerReadOnlyPlaceholderKey?: AppTextKey
  maxFiles?: number
  maxFileSize?: number
  acceptedTypes?: string
  /**
   * Notification only — the store is already updated. The host uses it for the
   * draft map and the three suggestion controllers, exactly like the legacy
   * `onInput` bridge property.
   */
  onInput?: (value: string) => void
  onSend?: (input: string, attachments: Attachment[]) => void
  onAbort?: () => void
  /**
   * Clear any open command/mention suggestion popover before aborting.
   *
   * The decoration layer used to call this from its capture-phase stop handler:
   * aborting while a `@`/`/` popover is open used to leave the popover floating
   * over the stopped conversation.
   */
  onBeforeAbort?: () => void
  onModelSelect?: () => void
  /** Notification only — the store is already updated. */
  onFilesChange?: (files: Attachment[]) => void
  /** Injectable loader (tests pass a fake; defaults to the local loader). */
  loadAttachmentFile?: (file: File) => Promise<Attachment>
}

/**
 * Textarea leaf. The ONLY component that subscribes to the text slice besides
 * the action button, so a keystroke re-renders one `<textarea>` and nothing
 * else — not the message list, not even the composer card.
 */
const ComposerTextarea = memo(function ComposerTextarea({
  store,
  textareaRef,
  isStreaming,
  processingFiles,
  readOnly = false,
  readOnlyPlaceholderKey = 'sessionLeaseComposerPlaceholder',
  onInput,
  onSend,
  onAbort,
  onPaste,
}: {
  store: ComposerStore
  textareaRef: RefObject<HTMLTextAreaElement | null>
  isStreaming: boolean
  processingFiles: boolean
  readOnly?: boolean
  /** 只读时的占位文案键：旁观者与「无法确认写入权限」的原因不同，措辞也不同。 */
  readOnlyPlaceholderKey?: AppTextKey
  onInput?: (value: string) => void
  onSend?: (input: string, attachments: Attachment[]) => void
  onAbort?: () => void
  /** Paste belongs to the attachment pipeline, which the parent owns. */
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>, insertPaths: (paths: string[]) => void) => void
}) {
  const value = useComposerText(store)
  const nextId = useRef(0)
  const [projection, setProjection] = useState<{ text: string; canonical: string; batches: PathBatch[] } | null>(null)
  // Metadata is disposable: an external store write (restore, clear, etc.)
  // is already complete text and must never have old paths expanded into it.
  const localValue = useRef<string | null>(null)
  useLayoutEffect(() => store.subscribeText(() => {
    if (localValue.current !== store.getText()) setProjection(null)
  }), [store])
  const current = projection?.canonical === value ? projection : null
  const visible = current?.text ?? value
  const batches = current?.batches ?? []

  const commit = (text: string, groups: PathBatch[]) => {
    const ranges: { start: number; end: number }[] = []
    const canonical = expandPathBatches(text, groups, ranges)
    setProjection(groups.length ? { text, canonical, batches: groups } : null)
    localValue.current = canonical
    store.setText(canonical, ranges)
    localValue.current = null
    onInput?.(canonical)
  }

  const insertPaths = (paths: string[]) => {
    const textarea = textareaRef.current!
    const { selectionStart: start, selectionEnd: end } = textarea
    const batch = { id: ++nextId.current, at: start, paths: paths.map(path => ({ id: ++nextId.current, path })) }
    const text = insertPastedText(textarea, '')
    commit(text, splicePathBatches(batches, start, end, 0, batch))
  }

  const removePath = (batchId: number, pathId: number) => {
    const groups = batches.map(batch => batch.id !== batchId ? batch : {
      ...batch, paths: batch.paths.filter(item => item.id !== pathId),
    }).filter(batch => batch.paths.length)
    commit(visible, groups)
    textareaRef.current?.focus()
  }
  const hasAttachments = useComposerAttachments(store).length > 0
  const canSend = !!value.trim() || hasAttachments

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) {
      // 只读：回车不能发送，但也不拦截默认行为以外的东西（Escape 等无效）。
      if (event.key === 'Enter' && !event.shiftKey) event.preventDefault()
      return
    }
    const decision = resolveEditorKeyDown(
      { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
      { isStreaming, processingFiles, canSend },
    )
    if (decision.preventDefault) event.preventDefault()
    if (decision.action === 'send') onSend?.(store.getText(), store.getAttachments())
    else if (decision.action === 'abort') onAbort?.()
  }

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.currentTarget.value
    if (!current) {
      store.setText(next)
      onInput?.(next)
      return
    }
    const { start, end, insertedLength } = editedRange(visible, next, event.currentTarget.selectionStart)
    commit(next, splicePathBatches(batches, start, end, insertedLength))
  }

  return (<>
    {batches.length > 0 && <div className="flex flex-wrap gap-1 px-4 pt-3">
      {batches.flatMap(batch => batch.paths.map(({ id, path }) => (
        <span key={id} className="quickforge-context-chip" title={path}>
          <span className="quickforge-context-chip-label">{path.split(/[\\/]/).at(-1)}</span>
          <button type="button" className="quickforge-context-chip-remove" disabled={readOnly}
            aria-label={t('removeFileReference', { path })} onClick={() => removePath(batch.id, id)}>×</button>
        </span>
      )))}
    </div>}
    <textarea
      ref={textareaRef}
      className="w-full resize-none overflow-y-auto bg-transparent p-4 text-foreground placeholder-muted-foreground outline-none"
      placeholder={readOnly ? t(readOnlyPlaceholderKey) : t('composerPlaceholder')}
      // 可访问名称与占位文案分开：占位符只在空值时可见，读屏用户输入后仍需知道这是消息输入框。
      aria-label={t('composerInputLabel')}
      rows={1}
      style={textareaStyle}
      value={visible}
      readOnly={readOnly}
      aria-readonly={readOnly || undefined}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onPaste={event => onPaste(event, insertPaths)}
    />
  </>)
})

/**
 * Attachment tile row leaf. Subscribes to the attachment slice only, so
 * adding/removing a file never re-renders the textarea and vice versa.
 */
const ComposerAttachmentRow = memo(function ComposerAttachmentRow({
  store,
  onRemove,
}: {
  store: ComposerStore
  onRemove: (id: string) => void
}) {
  const attachments = useComposerAttachments(store)
  if (attachments.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 px-4 pb-2 pt-3">
      {attachments.map((attachment) => (
        <AttachmentTile
          key={attachment.id}
          attachment={attachment}
          showDelete
          onDelete={() => onRemove(attachment.id)}
        />
      ))}
    </div>
  )
})

/**
 * Send/stop leaf. Subscribes to the text slice for `canSend` only, so the send
 * button's disabled state stays live while the rest of the composer does not
 * re-render on every keystroke.
 */
const ComposerActionButton = memo(function ComposerActionButton({
  store,
  isStreaming,
  isWaiting,
  processingFiles,
  readOnly = false,
  onSend,
  onAbort,
  onBeforeAbort,
}: {
  store: ComposerStore
  isStreaming: boolean
  isWaiting: boolean
  processingFiles: boolean
  readOnly?: boolean
  onSend?: (input: string, attachments: Attachment[]) => void
  onAbort?: () => void
  onBeforeAbort?: () => void
}) {
  const value = useComposerText(store)
  const hasAttachments = useComposerAttachments(store).length > 0
  const canSend = !!value.trim() || hasAttachments

  const handleSend = useCallback(() => {
    onSend?.(store.getText(), store.getAttachments())
  }, [onSend, store])

  if (isStreaming && !readOnly) {
    return (
      <Button
        variant="ghost"
        className={cn(
          'quickforge-stop-button h-8 w-8',
          // The waiting ring used to be toggled by the panel decoration on
          // every pass; React owns it now so the decoration only reads state.
          isWaiting && 'quickforge-stop-button--waiting',
        )}
        size="icon"
        // Literal "Stop" (not `t('stop')`) because that is what the
        // decoration layer has always written into `title`/`aria-label`
        // while streaming. Rendering the translated string instead would
        // change the visible tooltip in non-English locales.
        title="Stop"
        aria-label="Stop"
        // Abort on pointerdown in the capture phase: the decoration used
        // to install a capture listener so the abort fired before any
        // bubble-phase handler could run. `stopImmediatePropagation` then
        // guarantees no other pointerdown handler reacts to this press.
        onPointerDownCapture={(event) => {
          event.preventDefault()
          event.stopPropagation()
          event.nativeEvent.stopImmediatePropagation()
          onBeforeAbort?.()
          onAbort?.()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          onBeforeAbort?.()
          onAbort?.()
        }}
      >
        {/* Same solid square the panel decoration used to graft in.
            Rendering it here keeps the icon React-owned so the
            isStreaming flip never swaps foreign DOM under React. */}
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-4">
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
      </Button>
    )
  }

  return (
    <Button
      variant="ghost"
      className="quickforge-send-button h-8 w-8"
      size="icon"
      title={t('composerSend')}
      disabled={readOnly || !canSend || processingFiles}
      onClick={handleSend}
    >
      {/* Upward arrow (was lucide Send rotated -45deg + a decorator
          graft). React-owned so the streaming flip stays safe; the
          panel decoration only toggles state classes on the button. */}
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="size-4"
      >
        <path d="M12 19V5" />
        <path d="m5 12 7-7 7 7" />
      </svg>
    </Button>
  )
})

export function MessageEditor({
  store,
  isStreaming = false,
  isWaiting = false,
  currentModel,
  thinkingLevel,
  allowWebPathPaste = false,
  showAttachmentButton = true,
  showModelSelector = true,
  leadingControls,
  trailingControls,
  pickAttachment,
  composerControlsDisabled = false,
  composerReadOnly = false,
  composerReadOnlyPlaceholderKey = 'sessionLeaseComposerPlaceholder',
  maxFiles = DEFAULT_MAX_FILES,
  maxFileSize = DEFAULT_MAX_FILE_SIZE,
  acceptedTypes = DEFAULT_ACCEPTED_TYPES,
  onInput,
  onSend,
  onAbort,
  onBeforeAbort,
  onModelSelect,
  onFilesChange,
  loadAttachmentFile = loadSurfaceAttachment,
}: MessageEditorProps) {
  const [processingBatches, setProcessingBatches] = useState(0)
  const processingFiles = processingBatches > 0
  const pasteRevision = useRef(0)
  const invalidatePaste = useCallback(() => { pasteRevision.current++ }, [])
  useLayoutEffect(() => {
    const unsubscribeText = store.subscribeText(invalidatePaste)
    const unsubscribeAttachments = store.subscribeAttachments(invalidatePaste)
    return () => {
      invalidatePaste()
      unsubscribeText()
      unsubscribeAttachments()
    }
  }, [store, allowWebPathPaste, composerReadOnly, composerControlsDisabled, invalidatePaste])
  const [isDragging, setIsDragging] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  /**
   * 触发按钮上展示的思考等级文案。
   *
   * 只管展示，不参与任何写回：修改入口仍是弹层底部的滑杆。
   * - 非推理模型（`reasoning !== true`）不显示 —— 切到这类模型时
   *   `useModelActions` 会把等级强制成 `off`，显示「关」只会造成「模型不支持
   *   思考」与「思考被关掉」的混淆。
   * - 档位先过 `toThinkingLevel()`：上游 `ThinkingLevel` 含滑杆没有的 `minimal`，
   *   直接喂给 `thinkingLevelLabel()` 会落到「关」，显示错的等级。
   */
  const thinkingLabel = currentModel?.reasoning === true && thinkingLevel
    ? thinkingLevelLabel(toThinkingLevel(thinkingLevel))
    : null

  // Mount-time focus, mirroring the legacy `<message-editor>`'s
  // `firstUpdated()` → `textarea.focus()`. The surface is keyed per session,
  // so this also re-focuses on session switches. Mount-only (`[]` deps): a
  // per-render focus would steal focus from dialogs and menus opened later.
  // Focus is not motion, so reduced-motion users are unaffected; the textarea
  // is the panel's primary input, so taking focus on mount matches the
  // package behavior (read-only surfaces never mount this composer at all).
  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  // Let a sibling control (the QuickForge "+" menu) open the file picker. The
  // input element stays owned by this component, so no DOM lookup is needed —
  // the decoration used to click `input[type=file]` found by querySelector.
  useEffect(() => {
    pickAttachment?.(() => fileInputRef.current?.click())
  }, [pickAttachment])

  /**
   * Merge a parsed batch into the store. Reads the *current* attachments at
   * flush time (`store.getAttachments()`) instead of a batch-start snapshot:
   * `loadAttachmentFile` awaits document parses that can run for seconds (PDF /
   * DOCX up to 30s), during which the user may delete tiles or start another
   * batch. Merging against the live list is what the `attachmentsRef` mirror
   * used to provide.
   */
  const addFiles = useCallback(
    async (files: File[], stillCurrent?: () => boolean): Promise<void> => {
      if (files.length === 0) return

      const decision = filterFilesByLimits(files, store.getAttachments().length, maxFiles, maxFileSize)
      if (decision.countExceeded) {
        void showAlert(t('composerMaxFiles', { count: maxFiles }))
        return
      }
      const oversizedMessages = decision.oversized.map((file) => (
        t('composerFileTooLarge', { name: file.name, size: Math.round(maxFileSize / 1024 / 1024) })
      ))
      if (oversizedMessages.length > 0) void showAlert(oversizedMessages.join('\n'))
      if (decision.accepted.length === 0) return

      setProcessingBatches((count) => count + 1)
      const newAttachments: Attachment[] = []
      for (const file of decision.accepted) {
        try {
          newAttachments.push(await loadAttachmentFile(file))
        } catch (error) {
          if (!stillCurrent || stillCurrent()) void showAlert(t('composerFileFailed', { name: file.name, error: String(error) }))
        }
        if (stillCurrent && !stillCurrent()) {
          setProcessingBatches((count) => count - 1)
          return
        }
      }
      // The parses above may have outlived composer changes (deleted files,
      // other completed batches): re-check the limits and merge against the
      // freshest attachment list instead of the batch-start snapshot.
      const current = store.getAttachments()
      const settled = filterFilesByLimits(newAttachments, current.length, maxFiles, maxFileSize)
      if (settled.countExceeded) {
        void showAlert(t('composerMaxFiles', { count: maxFiles }))
      } else {
        const merged = [...current, ...settled.accepted]
        store.setAttachments(merged)
        onFilesChange?.(merged)
      }
      setProcessingBatches((count) => count - 1)
    },
    [store, loadAttachmentFile, maxFiles, maxFileSize, onFilesChange],
  )

  const handlePaste = async (event: ClipboardEvent<HTMLTextAreaElement>, insertPaths: (paths: string[]) => void) => {
    if (composerReadOnly) return
    const items = event.clipboardData?.items
    if (!items) return

    const textarea = event.currentTarget
    const desktopPaths = isDesktopApp() && getDesktopPastedFilePaths(items)
    if (desktopPaths) {
      event.preventDefault()
      insertPaths(desktopPaths)
      return
    }

    // Clipboard items become unreadable once dispatch ends. Keep File objects, not the event.
    const fileItems = Array.from(items).filter(item => item.kind === 'file')
    const files = fileItems.map(item => item.getAsFile())
    const images = files.filter((file, i): file is File => !!file && fileItems[i].type.startsWith('image/'))
    if (allowWebPathPaste && !composerControlsDisabled && files.length && files.every((file): file is File => !!file?.name)
      && canResolveWebPastedPaths()) {
      event.preventDefault()
      const revision = pasteRevision.current
      const { value, selectionStart, selectionEnd } = textarea
      const stillCurrent = () => pasteRevision.current === revision && textareaRef.current === textarea
        && !textarea.readOnly && textarea.value === value && textarea.selectionStart === selectionStart && textarea.selectionEnd === selectionEnd
      const paths = await resolveWebPastedPaths(files.map(file => file.name))
      if (!stillCurrent()) return
      if (paths) insertPaths(paths)
      else await addFiles(images, stillCurrent)
    } else if (images.length) {
      event.preventDefault()
      await addFiles(images)
    }
  }

  const handleFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    if (files.length > 0) await addFiles(files)
    input.value = ''
  }

  const removeFile = useCallback((fileId: string) => {
    const next = store.getAttachments().filter((file) => file.id !== fileId)
    store.setAttachments(next)
    onFilesChange?.(next)
  }, [store, onFilesChange])

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (composerReadOnly) return
    event.preventDefault()
    event.stopPropagation()
    if (!isDragging) setIsDragging(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (composerReadOnly) return
    event.preventDefault()
    event.stopPropagation()
    // Only clear the highlight when leaving the component bounds entirely.
    const rect = event.currentTarget.getBoundingClientRect()
    const { clientX: x, clientY: y } = event
    if (x <= rect.left || x >= rect.right || y <= rect.top || y >= rect.bottom) {
      setIsDragging(false)
    }
  }

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)
    if (composerReadOnly) return
    await addFiles(Array.from(event.dataTransfer?.files ?? []))
  }

  return (
    // DOM contract with src/styles/chat/composer.css: the panel decoration adds
    // `quickforge-composer` to this `.qf-message-editor` node, and the composer
    // card styles are anchored on `.quickforge-composer > div:first-child`
    // (the card) plus `.quickforge-composer > div:first-child > .px-2.pb-2`
    // (the control row). The card therefore has to be the first child div of
    // this wrapper — never a sibling (drag/attachment rows live inside the
    // card). Drag handlers stay on the wrapper so the whole composer reacts.
    <div
      className="qf-message-editor"
      onPasteCapture={invalidatePaste}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div
        className={cn(
          'relative rounded-xl border bg-card shadow-sm',
          isDragging ? 'border-2 border-primary bg-primary/5' : 'border-border',
        )}
      >
        {isDragging ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-primary/10">
            <div className="font-medium text-primary">{t('composerDropFiles')}</div>
          </div>
        ) : null}

        <ComposerAttachmentRow store={store} onRemove={removeFile} />

        <ComposerTextarea
          store={store}
          textareaRef={textareaRef}
          isStreaming={isStreaming}
          processingFiles={processingFiles}
          readOnly={composerReadOnly}
          readOnlyPlaceholderKey={composerReadOnlyPlaceholderKey}
          onInput={onInput}
          onSend={onSend}
          onAbort={onAbort}
          onPaste={handlePaste}
        />

        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          multiple
          accept={acceptedTypes}
          aria-label={t('composerAttachFiles')}
          onChange={handleFilesSelected}
        />

        <div className="flex items-center justify-between px-2 pb-2">
          <div className="flex items-center gap-2">
            {leadingControls}
            {processingFiles ? (
              <div className="flex h-8 w-8 items-center justify-center">
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              </div>
            ) : showAttachmentButton ? (
              <Button
                variant="ghost"
                className="h-8 w-8"
                size="icon"
                title={t('composerAttachFiles')}
                onClick={() => fileInputRef.current?.click()}
              >
                <Paperclip className="size-4" />
              </Button>
            ) : null}
            {/*
              思考等级不再单独渲染原生 select：它已并入模型选择弹层底部的滑杆
              （custom-model-selector.ts + lib/thinking-slider.ts）。保留
              `showThinkingSelector` / `onThinkingChange` 两个 prop 是为了不影响
              接线契约，但这里不再产出可见控件。
            */}
          </div>

          <div className="flex items-center gap-2">
            {showModelSelector && currentModel ? (
              <Button
                variant="ghost"
                // The decoration layer used to tag this button with
                // `quickforge-model-trigger` on every pass and derive
                // `aria-expanded` from a document-wide menu lookup. React owns
                // the tag now. `aria-expanded` is deliberately NOT declared
                // here: the custom model menu (lib/custom-model-selector.ts)
                // sets it to "true" when it opens and "false" when it closes,
                // and a React-declared value would be re-applied on every
                // surface re-render (streaming events), wiping out the open
                // highlight.
                className="quickforge-model-trigger h-8 truncate text-xs"
                aria-haspopup="menu"
                size="sm"
                // Side Chat renders the trigger in a native disabled state (the
                // decoration used to set `button.disabled`); without this the
                // click would still open the model selector there.
                disabled={composerControlsDisabled}
                onClick={() => {
                  // Focus the textarea first so focus returns after the dialog closes.
                  textareaRef.current?.focus()
                  requestAnimationFrame(() => onModelSelect?.())
                }}
              >
                <Sparkles className="size-4" />
                {/*
                  思考等级只是只读展示：修改入口在弹层底部的滑杆里。
                  它必须是 `.ml-1` 这个 span 的子节点而不是兄弟 —— 紧凑态
                  与移动端只把 `.quickforge-model-trigger > span.ml-1`
                  sr-only 化（2rem 图标按钮），兄弟节点会在那个形态下继续
                  显示并撑破按钮。
                */}
                <span className="ml-1">
                  {currentModel.id}
                  {thinkingLabel ? (
                    <span className="quickforge-model-trigger-thinking"> · {thinkingLabel}</span>
                  ) : null}
                </span>
              </Button>
            ) : null}
            {/* The QuickForge thinking selector sits after the model trigger in
                the right-hand row, where the decoration inserted it
                (`modelButton.insertAdjacentElement('afterend', …)`). */}
            {trailingControls}
            <ComposerActionButton
              store={store}
              isStreaming={isStreaming}
              isWaiting={isWaiting}
              processingFiles={processingFiles}
              readOnly={composerReadOnly}
              onSend={onSend}
              onAbort={onAbort}
              onBeforeAbort={onBeforeAbort}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
