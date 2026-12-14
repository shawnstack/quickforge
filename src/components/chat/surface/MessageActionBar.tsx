import { memo, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { ChevronRight } from 'lucide-react'
import { t } from '@/lib/i18n'
import { translateErrorMessage } from '@/lib/error-messages'
import { assistantText, draftTextFromUserMessage } from '@/lib/message-utils'
import { formatMessageTime, messageTimestamp, type MessageWithUsage } from '../chat-utils'
import {
  copiedIcon,
  copyIcon,
  errorDetailsChevronIcon,
  errorWarningIcon,
  forkIcon,
  retryIcon,
  rollbackIcon,
} from '../panel-decoration/icons'
import {
  closeInlineMessageEditor,
  closeInlineMessageEditors,
  isInlineMessageEditorOpen,
  openInlineMessageEditor,
} from '../panel-decoration/inline-message-editor'
import { showRollbackConfirmPopover } from '../panel-decoration/rollback-confirm-popover'
import { turnErrorKeyOf } from '../panel-decoration/turn-error-state'
import type { MessageActionsConfig } from './message-actions-context'

const ACTION_BUTTON_CLASS = 'pointer-events-auto inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40'

export type MessageActionProcessToggle = {
  label: string
  title: string
  expanded: boolean
  controlsId: string
  onToggle: (target: HTMLElement) => void
}

type MessageActionBarProps = {
  role: 'user' | 'assistant'
  message: MessageWithUsage
  messageIndex: number
  isStreaming: boolean
  isLastUserRow?: boolean
  config: MessageActionsConfig
  processToggle?: MessageActionProcessToggle
}

/**
 * React 原生消息底部操作栏：承载复制（带卸载清理的 1200ms 反馈）、分叉、
 * 编辑/回滚、重试与时间戳，替代 `message-actions.ts` 的命令式节点创建。
 */
export const MessageActionBar = memo(function MessageActionBar({
  role,
  message,
  messageIndex,
  isStreaming,
  isLastUserRow = false,
  config,
  processToggle,
}: MessageActionBarProps) {
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }, [])

  const isAssistant = role === 'assistant'
  const copyText = isAssistant
    ? assistantText(message as Parameters<typeof assistantText>[0])
    : draftTextFromUserMessage(message as Parameters<typeof draftTextFromUserMessage>[0])

  const handleCopy = useCallback(async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (!copyText) return
    try {
      await config.onCopyAnswer(copyText)
      setCopied(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopied(false)
      }, 1200)
    } catch {
      return
    }
  }, [config, copyText])

  const handleFork = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    config.onForkFromMessage(messageIndex)
  }, [config, messageIndex])

  const handleRetry = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    config.onRetryFromMessage(messageIndex)
  }, [config, messageIndex])

  const handleRollback = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const button = event.currentTarget
    const row = button.closest<HTMLElement>('.qf-user-message')
    const panel = button.closest<HTMLElement>('.quickforge-chat-panel-host') ?? button.closest<HTMLElement>('.qf-chat-panel')
    if (config.onEditMessageAndResend && row && panel) {
      if (isInlineMessageEditorOpen(row)) {
        closeInlineMessageEditor(row)
        return
      }
      closeInlineMessageEditors(panel)
      openInlineMessageEditor({
        row,
        initialText: copyText,
        onSubmit: (text) => config.onEditMessageAndResend!(messageIndex, text),
      })
      return
    }
    if (!panel) return
    showRollbackConfirmPopover({
      panel,
      button,
      title: config.rollbackConfirmTitle ?? t('rollbackConfirmTitle'),
      description: config.rollbackConfirmDescription ?? t('rollbackConfirm'),
      onConfirm: () => config.onRollbackFromMessage(messageIndex),
    })
  }, [config, copyText, messageIndex])

  const handleToggleProcess = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    processToggle?.onToggle(event.currentTarget)
  }, [processToggle])

  if (isAssistant && !copyText && !processToggle) return null

  const disabled = config.historyActionsDisabled || isStreaming
  const showFork = isAssistant && !config.readOnly && (!config.disableFork || config.historyActionsDisabled)
  const showRollback = !isAssistant && !config.readOnly && (config.allowRollback || config.historyActionsDisabled)
  const showRetry = !isAssistant && !config.readOnly && (config.allowRetry || config.historyActionsDisabled) && isLastUserRow
  const keepVisible = Boolean(processToggle?.expanded)
  const timestamp = messageTimestamp(message)
  const formattedTime = timestamp > 0 ? formatMessageTime(timestamp) : ''
  const copyTitle = copied ? t('copied') : t('copy')

  return (
    <div
      className={`quickforge-message-actions mt-1 flex items-center gap-1 transition-opacity ${
        keepVisible
          ? 'pointer-events-auto opacity-100'
          : 'pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
      } ${isAssistant ? 'px-4 justify-start' : 'mx-4 justify-end'}`}
      data-quickforge-layout="message-bottom"
      data-qf-react-actions="true"
      data-process-expanded={keepVisible ? 'true' : undefined}
    >
      {!isAssistant && formattedTime ? (
        <span className="quickforge-message-time">{formattedTime}</span>
      ) : null}
      {copyText ? (
        <button
          type="button"
          data-quickforge-action="copy"
          title={copyTitle}
          aria-label={copyTitle}
          className={ACTION_BUTTON_CLASS}
          style={copied ? { color: 'rgb(5 150 105)' } : undefined}
          onClick={handleCopy}
          dangerouslySetInnerHTML={{ __html: copied ? copiedIcon : copyIcon }}
        />
      ) : null}
      {showFork ? (
        <button
          type="button"
          data-quickforge-action="fork"
          title={t('forkConversation')}
          aria-label={t('forkConversation')}
          className={ACTION_BUTTON_CLASS}
          disabled={disabled}
          onClick={handleFork}
          dangerouslySetInnerHTML={{ __html: forkIcon }}
        />
      ) : null}
      {isAssistant && processToggle ? (
        <button
          type="button"
          data-quickforge-action="toggle-process"
          title={processToggle.title}
          aria-controls={processToggle.controlsId}
          aria-expanded={processToggle.expanded}
          className="quickforge-message-process-toggle pointer-events-auto inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          onClick={handleToggleProcess}
        >
          <span>{processToggle.label}</span>
          <span
            className={`quickforge-message-process-chevron${processToggle.expanded ? ' quickforge-message-process-chevron-expanded' : ''}`}
            aria-hidden="true"
          >
            <ChevronRight className="size-3.5" />
          </span>
        </button>
      ) : null}
      {showRollback ? (
        <span className="quickforge-rollback-action">
          <button
            type="button"
            data-quickforge-action="rollback"
            title={t('editMessage')}
            aria-label={t('editMessage')}
            aria-haspopup={config.onEditMessageAndResend ? undefined : 'dialog'}
            aria-expanded="false"
            className={ACTION_BUTTON_CLASS}
            disabled={disabled}
            onClick={handleRollback}
            dangerouslySetInnerHTML={{ __html: rollbackIcon }}
          />
        </span>
      ) : null}
      {showRetry ? (
        <button
          type="button"
          data-quickforge-action="retry"
          title={t('retry')}
          aria-label={t('retry')}
          className={ACTION_BUTTON_CLASS}
          disabled={disabled}
          onClick={handleRetry}
          dangerouslySetInnerHTML={{ __html: retryIcon }}
        />
      ) : null}
      {isAssistant && formattedTime ? (
        <span className="quickforge-message-time">{formattedTime}</span>
      ) : null}
    </div>
  )
})

type TurnErrorLineProps = {
  message: MessageWithUsage
  rawError: string
  terminal: boolean
  isStreaming: boolean
  retrying: boolean
  escalated: boolean
  retryCount: number
  lastUserMessageIndex: number
  config: MessageActionsConfig
}

/**
 * React 原生回合错误行：直接渲染译文、就地重试过渡、升级切换模型与原文详情折叠，
 * 取代先渲染红块再由 `decorateTurnErrorRow` 隐藏并注入同级节点的双写方式。
 */
export const TurnErrorLine = memo(function TurnErrorLine({
  message,
  rawError,
  terminal,
  isStreaming,
  retrying,
  escalated,
  retryCount,
  lastUserMessageIndex,
  config,
}: TurnErrorLineProps) {
  const errorKey = turnErrorKeyOf(message)
  const retryToken = `${errorKey}:${retryCount}:${isStreaming ? '1' : '0'}`
  const [clickedRetryingToken, setClickedRetryingToken] = useState<string | null>(null)
  const [detailsOpenKey, setDetailsOpenKey] = useState<string | null>(null)

  const effectiveRetrying = retrying || (clickedRetryingToken === retryToken && terminal)
  const detailsOpen = detailsOpenKey === errorKey && !effectiveRetrying
  const translated = translateErrorMessage(rawError)
  const display = translated || rawError
  const detailsAvailable = translated !== rawError
  const showRetryAction = terminal
    && !effectiveRetrying
    && Boolean(config.onRetryAfterError)
    && lastUserMessageIndex >= 0
    && !config.readOnly
    && (config.allowRetry || config.historyActionsDisabled)
  const retryDisabled = config.historyActionsDisabled || isStreaming
  const showEscalate = terminal && escalated && !effectiveRetrying
  const showDetails = terminal && !effectiveRetrying && detailsAvailable

  const handleRetryClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (retryDisabled) return
    config.turnErrorTracker?.noteRetryClicked(errorKey)
    setClickedRetryingToken(retryToken)
    config.onRetryAfterError?.(message, () => {
      if (lastUserMessageIndex >= 0) config.onRetryFromMessage(lastUserMessageIndex)
    })
  }, [config, errorKey, lastUserMessageIndex, message, retryDisabled, retryToken])

  const handleToggleDetails = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    setDetailsOpenKey((current) => (current === errorKey ? null : errorKey))
  }, [errorKey])

  const handleSwitchModel = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    config.onSwitchModel?.(event.currentTarget)
  }, [config])

  return (
    <>
      <div
        className={effectiveRetrying ? 'quickforge-error-line quickforge-error-retrying' : 'quickforge-error-line'}
        data-qf-react-turn-error="true"
      >
        <span
          className="quickforge-error-icon"
          dangerouslySetInnerHTML={{ __html: effectiveRetrying ? retryIcon : errorWarningIcon }}
        />
        <span className="quickforge-error-text">
          {effectiveRetrying ? t('errorRetryingLabel') : `${t('errorLinePrefix')} · ${display}`}
        </span>
        {showRetryAction ? (
          <button
            type="button"
            data-quickforge-action="error-retry"
            className="quickforge-error-retry"
            title={t('retry')}
            aria-label={t('retry')}
            disabled={retryDisabled}
            onClick={handleRetryClick}
          >
            <span dangerouslySetInnerHTML={{ __html: retryIcon }} />
            {t('retry')}
          </button>
        ) : null}
        {showDetails ? (
          <button
            type="button"
            data-quickforge-action="error-details"
            className="quickforge-error-details-toggle"
            title={t('errorDetailsLabel')}
            aria-label={t('errorDetailsLabel')}
            aria-expanded={detailsOpen}
            onClick={handleToggleDetails}
          >
            <span dangerouslySetInnerHTML={{ __html: errorDetailsChevronIcon }} />
            {t('errorDetailsLabel')}
          </button>
        ) : null}
      </div>
      {showEscalate ? (
        <div className="quickforge-error-escalate">
          {t('errorRetryEscalate', { count: String(retryCount) })}
          <button
            type="button"
            data-quickforge-action="error-switch-model"
            className="quickforge-error-switch-model"
            title={t('errorSwitchModel')}
            aria-label={t('errorSwitchModel')}
            onClick={handleSwitchModel}
          >
            {t('errorSwitchModel')}
          </button>
        </div>
      ) : null}
      {showDetails ? (
        <div className={detailsOpen ? 'quickforge-error-details quickforge-error-details-open' : 'quickforge-error-details'}>
          <pre>{rawError}</pre>
        </div>
      ) : null}
    </>
  )
})
