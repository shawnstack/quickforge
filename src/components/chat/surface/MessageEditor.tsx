/* eslint-disable react-refresh/only-export-components -- exports the MessageEditor component plus pure keyboard/limit helpers; the re-exported attachment loader is covered by tests. */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { t, type AppTextKey } from '@/lib/i18n'
import { showAlert } from '@/components/ui/confirm-dialog'
import type { Api, Attachment, Model, ThinkingLevel } from './ChatTypes'
import { loadSurfaceAttachment } from './attachment-loader'
import { hasDesktopFileBridge, partitionDesktopFiles } from '@/lib/desktop-file-bridge'
import { canResolveWebPastedPaths, resolveWebPastedPaths } from '@/lib/web-pasted-file-paths'
import type { ComposerStore } from './composer-store'
import {
  DEFAULT_ACCEPTED_TYPES,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_PATH_REFERENCES,
  DEFAULT_MAX_TOTAL_FILE_SIZE,
  filterFilesByLimits,
  insertPastedText,
  resolveEditorKeyDown,
  resolveInlinePredictionKeyDown,
  resolveInlinePredictionSuffix,
  type EditorFileLike,
  type EditorKeyDownContext,
  type EditorKeyDownDecision,
  type EditorKeyEventLike,
  type FileLimitDecision,
  type InlinePredictionKeyContext,
  type InlinePredictionKeyEventLike,
  type InlinePredictionSuffixOptions,
} from './message-editor-helpers'
import type { InlineComposerPrediction } from './use-next-intents-surface'
import { ComposerTextarea } from './ComposerTextarea'
import { ComposerAttachmentRow, MessageEditorToolbar } from './MessageEditorToolbar'

export { loadSurfaceAttachment }
export { formatPastedFilePaths } from './composer-path-chips'
export {
  DEFAULT_ACCEPTED_TYPES,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_PATH_REFERENCES,
  filterFilesByLimits,
  insertPastedText,
  resolveEditorKeyDown,
  resolveInlinePredictionKeyDown,
  resolveInlinePredictionSuffix,
  type EditorFileLike,
  type EditorKeyDownContext,
  type EditorKeyDownDecision,
  type EditorKeyEventLike,
  type FileLimitDecision,
  type InlinePredictionKeyContext,
  type InlinePredictionKeyEventLike,
  type InlinePredictionSuffixOptions,
}

export interface MessageEditorProps {
  store: ComposerStore
  isStreaming?: boolean
  isWaiting?: boolean
  currentModel?: Model<Api>
  thinkingLevel?: ThinkingLevel
  allowWebPathPaste?: boolean
  allowDesktopFilePaths?: boolean
  showAttachmentButton?: boolean
  showModelSelector?: boolean
  leadingControls?: ReactNode
  trailingControls?: ReactNode
  pickAttachment?: (open: () => void) => void
  composerControlsDisabled?: boolean
  composerReadOnly?: boolean
  composerReadOnlyPlaceholderKey?: AppTextKey
  inlinePrediction?: InlineComposerPrediction | null
  onAcceptInlinePrediction?: (signature: string) => void
  onDismissInlinePrediction?: (signature: string) => void
  maxFiles?: number
  maxPathReferences?: number
  maxFileSize?: number
  acceptedTypes?: string
  onInput?: (value: string) => void
  onSend?: (input: string, attachments: Attachment[]) => void
  onAbort?: () => void
  onBeforeAbort?: () => void
  onModelSelect?: () => void
  onFilesChange?: (files: Attachment[]) => void
  loadAttachmentFile?: (file: File) => Promise<Attachment>
}

export const MessageEditor = memo(function MessageEditor({
  store,
  isStreaming = false,
  isWaiting = false,
  currentModel,
  thinkingLevel,
  allowWebPathPaste = false,
  allowDesktopFilePaths = true,
  showAttachmentButton = true,
  showModelSelector = true,
  leadingControls,
  trailingControls,
  pickAttachment,
  composerControlsDisabled = false,
  composerReadOnly = false,
  composerReadOnlyPlaceholderKey = 'sessionLeaseComposerPlaceholder',
  inlinePrediction = null,
  onAcceptInlinePrediction,
  onDismissInlinePrediction,
  maxFiles = DEFAULT_MAX_FILES,
  maxPathReferences = DEFAULT_MAX_PATH_REFERENCES,
  maxFileSize = DEFAULT_MAX_FILE_SIZE,
  acceptedTypes,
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
  const insertPathsRef = useRef<((paths: string[]) => void) | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const canAttachDesktopPaths = allowDesktopFilePaths && !composerControlsDisabled && !composerReadOnly && hasDesktopFileBridge()
  const effectiveAcceptedTypes = acceptedTypes ?? (canAttachDesktopPaths ? undefined : DEFAULT_ACCEPTED_TYPES)

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    pickAttachment?.(() => fileInputRef.current?.click())
  }, [pickAttachment])

  const insertDesktopPaths = useCallback(
    (paths: string[], insert: (nextPaths: string[]) => void): boolean => {
      if (paths.length === 0) return false
      const existingCount = store.getPastedFilePaths().length
      if (existingCount + paths.length > maxPathReferences) {
        void showAlert(t('composerMaxFiles', { count: maxPathReferences }))
        return false
      }
      insert(paths)
      return true
    },
    [maxPathReferences, store],
  )

  const addFiles = useCallback(
    async (files: File[], stillCurrent?: () => boolean): Promise<void> => {
      if (files.length === 0) return

      const existingAttachments = store.getAttachments()
      const existingBytes = existingAttachments.reduce((sum, item) => sum + (Number.isFinite(item.size) ? item.size : 0), 0)
      const decision = filterFilesByLimits(files, existingAttachments.length, maxFiles, maxFileSize, existingBytes, DEFAULT_MAX_TOTAL_FILE_SIZE)
      if (decision.countExceeded) {
        void showAlert(t('composerMaxFiles', { count: maxFiles }))
        return
      }
      const oversizedMessages = decision.oversized.map((file) => (
        t('composerFileTooLarge', { name: file.name, size: Math.round(maxFileSize / 1024 / 1024) })
      ))
      if (decision.totalSizeExceeded) {
        oversizedMessages.push(t('composerTotalSizeExceeded', { size: Math.round(DEFAULT_MAX_TOTAL_FILE_SIZE / 1024 / 1024) }))
      }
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
      const current = store.getAttachments()
      const currentBytes = current.reduce((sum, item) => sum + (Number.isFinite(item.size) ? item.size : 0), 0)
      const settled = filterFilesByLimits(newAttachments, current.length, maxFiles, maxFileSize, currentBytes, DEFAULT_MAX_TOTAL_FILE_SIZE)
      if (settled.countExceeded) {
        void showAlert(t('composerMaxFiles', { count: maxFiles }))
      } else {
        if (settled.totalSizeExceeded) {
          void showAlert(t('composerTotalSizeExceeded', { size: Math.round(DEFAULT_MAX_TOTAL_FILE_SIZE / 1024 / 1024) }))
        }
        if (settled.accepted.length > 0) {
          const merged = [...current, ...settled.accepted]
          store.setAttachments(merged)
          onFilesChange?.(merged)
        }
      }
      setProcessingBatches((count) => count - 1)
    },
    [store, loadAttachmentFile, maxFiles, maxFileSize, onFilesChange],
  )

  const addIncomingFiles = useCallback(
    async (files: File[]): Promise<void> => {
      if (files.length === 0) return
      if (!canAttachDesktopPaths) {
        await addFiles(files)
        return
      }
      const { imageFiles, desktopPaths, fallbackFiles } = partitionDesktopFiles(files)
      if (desktopPaths.length > 0 && insertPathsRef.current) {
        if (insertDesktopPaths(desktopPaths, insertPathsRef.current)) {
          textareaRef.current?.focus()
        }
      }
      const uploadFiles = [...imageFiles, ...fallbackFiles]
      if (uploadFiles.length > 0) await addFiles(uploadFiles)
    },
    [addFiles, canAttachDesktopPaths, insertDesktopPaths],
  )

  const handlePaste = useCallback(async (event: ClipboardEvent<HTMLTextAreaElement>, insertPaths: (paths: string[]) => void) => {
    if (composerReadOnly) return
    const items = event.clipboardData?.items
    if (!items) return

    const textarea = event.currentTarget
    const fileItems = Array.from(items).filter(item => item.kind === 'file')
    const files = fileItems.map(item => item.getAsFile())
    if (canAttachDesktopPaths && fileItems.length > 0) {
      const resolvedFiles = files.filter((file): file is File => !!file)
      if (resolvedFiles.length > 0) {
        const { imageFiles, desktopPaths } = partitionDesktopFiles(resolvedFiles)
        if (desktopPaths.length > 0 || imageFiles.length > 0) {
          event.preventDefault()
          if (desktopPaths.length > 0) insertDesktopPaths(desktopPaths, insertPaths)
          if (imageFiles.length > 0) await addFiles(imageFiles)
          return
        }
      }
    }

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
      if (paths) insertDesktopPaths(paths, insertPaths)
      else await addFiles(images, stillCurrent)
    } else if (images.length) {
      event.preventDefault()
      await addFiles(images)
    }
  }, [addFiles, allowWebPathPaste, canAttachDesktopPaths, composerControlsDisabled, composerReadOnly, insertDesktopPaths])

  const handleFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    if (files.length > 0) await addIncomingFiles(files)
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
    await addIncomingFiles(Array.from(event.dataTransfer?.files ?? []))
  }

  const handleAttachClick = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handleModelSelectClick = useCallback(() => {
    textareaRef.current?.focus()
    requestAnimationFrame(() => onModelSelect?.())
  }, [onModelSelect])

  return (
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
          insertPathsRef={insertPathsRef}
          isStreaming={isStreaming}
          processingFiles={processingFiles}
          readOnly={composerReadOnly}
          readOnlyPlaceholderKey={composerReadOnlyPlaceholderKey}
          inlinePrediction={inlinePrediction}
          onAcceptInlinePrediction={onAcceptInlinePrediction}
          onDismissInlinePrediction={onDismissInlinePrediction}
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
          accept={effectiveAcceptedTypes}
          aria-label={t('composerAttachFiles')}
          onChange={handleFilesSelected}
        />

        <MessageEditorToolbar
          store={store}
          isStreaming={isStreaming}
          isWaiting={isWaiting}
          processingFiles={processingFiles}
          showAttachmentButton={showAttachmentButton}
          showModelSelector={showModelSelector}
          currentModel={currentModel}
          thinkingLevel={thinkingLevel}
          leadingControls={leadingControls}
          trailingControls={trailingControls}
          composerControlsDisabled={composerControlsDisabled}
          composerReadOnly={composerReadOnly}
          onAttachClick={handleAttachClick}
          onModelSelectClick={handleModelSelectClick}
          onSend={onSend}
          onAbort={onAbort}
          onBeforeAbort={onBeforeAbort}
        />
      </div>
    </div>
  )
})
