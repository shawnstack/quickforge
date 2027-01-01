import { memo, useCallback, useState, type ReactNode } from 'react'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { Loader2, Paperclip, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { thinkingLevelLabel, toThinkingLevel } from '@/lib/thinking-levels'
import type { Api, Attachment, Model, ThinkingLevel } from './ChatTypes'
import { AttachmentTile } from './AttachmentTile'
import { useComposerAttachments, useComposerHasText, type ComposerStore } from './composer-store'

/** 附件预览行叶子组件，仅订阅附件切片以避免输入时重渲染。 */
export const ComposerAttachmentRow = memo(function ComposerAttachmentRow({
  store,
  onRemove,
}: {
  store: ComposerStore
  onRemove: (id: string) => void
}) {
  const attachments = useComposerAttachments(store)
  if (attachments.length === 0) return null
  return (
    <div className="quickforge-composer-attachments flex flex-wrap gap-2 px-4 pb-2 pt-3">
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

/** 发送/停止按钮叶子组件，由 React 持有图标以确保流式状态切换安全。 */
export const ComposerActionButton = memo(function ComposerActionButton({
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
  const hasText = useComposerHasText(store)
  const hasAttachments = useComposerAttachments(store).length > 0
  const canSend = hasText || hasAttachments

  const handleSend = useCallback(() => {
    onSend?.(store.getText(), store.getAttachments())
  }, [onSend, store])

  if (isStreaming && !readOnly) {
    return (
      <Button
        variant="ghost"
        className={cn(
          'quickforge-stop-button h-8 w-8',
          isWaiting && 'quickforge-stop-button--waiting',
        )}
        size="icon"
        title="Stop"
        aria-label="Stop"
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

export type ComposerQueueAction = {
  kind: 'queue' | 'answer'
  submit: () => void
}

export type ComposerToolbarElement = HTMLDivElement & {
  setQueueAction?: (action: ComposerQueueAction | null) => void
}

function ComposerQueueButton({ store, action, processingFiles }: {
  store: ComposerStore
  action: ComposerQueueAction
  processingFiles: boolean
}) {
  const hasText = useComposerHasText(store)
  const hasAttachments = useComposerAttachments(store).length > 0
  if (!hasText && !hasAttachments) return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="quickforge-composer-queue-action"
      disabled={processingFiles}
      onClick={action.submit}
    >
      {action.kind === 'answer' ? t('composerFillAnswer') : t('composerQueue')}
    </Button>
  )
}

export interface MessageEditorToolbarProps {
  store: ComposerStore
  isStreaming: boolean
  isWaiting: boolean
  processingFiles: boolean
  showAttachmentButton: boolean
  showModelSelector: boolean
  currentModel?: Model<Api>
  thinkingLevel?: ThinkingLevel
  leadingControls?: ReactNode
  trailingControls?: ReactNode
  composerControlsDisabled: boolean
  composerReadOnly: boolean
  onAttachClick: () => void
  onModelSelectClick: () => void
  onSend?: (input: string, attachments: Attachment[]) => void
  onAbort?: () => void
  onBeforeAbort?: () => void
}

/** 渲染编辑器底部操作栏，包含附件入口、模型触发器与发送/停止按钮。 */
export function MessageEditorToolbar({
  store,
  isStreaming,
  isWaiting,
  processingFiles,
  showAttachmentButton,
  showModelSelector,
  currentModel,
  thinkingLevel,
  leadingControls,
  trailingControls,
  composerControlsDisabled,
  composerReadOnly,
  onAttachClick,
  onModelSelectClick,
  onSend,
  onAbort,
  onBeforeAbort,
}: MessageEditorToolbarProps) {
  const mobile = useMobileViewport()
  const [queueAction, setQueueAction] = useState<ComposerQueueAction | null>(null)
  const mobileAction = mobile && !composerReadOnly ? queueAction : null
  const bindToolbar = useCallback((element: ComposerToolbarElement | null) => {
    if (!element) return
    element.setQueueAction = setQueueAction
    return () => { delete element.setQueueAction }
  }, [])
  const thinkingLabel = currentModel?.reasoning === true && thinkingLevel
    ? thinkingLevelLabel(toThinkingLevel(thinkingLevel))
    : null

  return (
    <div ref={bindToolbar} className="quickforge-composer-toolbar flex items-center justify-between px-2 pb-2">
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
            onClick={onAttachClick}
          >
            <Paperclip className="size-4" />
          </Button>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        {showModelSelector && currentModel ? (
          <Button
            variant="ghost"
            className="quickforge-model-trigger h-8 truncate text-xs"
            aria-haspopup="menu"
            size="sm"
            disabled={composerControlsDisabled}
            onClick={onModelSelectClick}
          >
            <Sparkles className="size-4" />
            <span className="ml-1">
              {currentModel.id}
              {thinkingLabel ? (
                <span className="quickforge-model-trigger-thinking"> · {thinkingLabel}</span>
              ) : null}
            </span>
          </Button>
        ) : null}
        {trailingControls}
        {mobileAction ? (
          <ComposerQueueButton store={store} action={mobileAction} processingFiles={processingFiles} />
        ) : null}
        {isStreaming || mobileAction?.kind !== 'answer' ? (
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
        ) : null}
      </div>
    </div>
  )
}
