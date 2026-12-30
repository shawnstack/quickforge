import { memo, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { ChevronRight } from 'lucide-react'
import { ExportAnswerButton, type FinalAnswer } from './ExportAnswerButton'
import { t } from '@/lib/i18n'
import { describeTurnError, type TurnErrorKind } from '@/lib/error-messages'
import { assistantText, draftTextFromUserMessage } from '@/lib/message-utils'
import { formatMessageTime, messageTimestamp, type MessageWithUsage } from '../chat-utils'
import {
  copiedIcon,
  copyIcon,
  errorClockIcon,
  errorDetailsChevronIcon,
  errorGaugeIcon,
  errorKeyIcon,
  errorLayersIcon,
  errorWarningIcon,
  errorWifiOffIcon,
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
import { hasFailedPromptStash, runTurnErrorRetry, turnErrorKeyOf } from '../panel-decoration/turn-error-state'
import { isGoalActive, isGoalV2, type GoalState } from '@/lib/goal'
import type { MessageActionsConfig } from './message-actions-context'

const ACTION_BUTTON_CLASS = 'pointer-events-auto inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40'

export type MessageActionProcessToggle = {
  kind?: 'toggle' | 'open-panel'
  label: string
  title: string
  expanded: boolean
  controlsId?: string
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
  finalAnswer?: FinalAnswer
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
  finalAnswer,
}: MessageActionBarProps) {
  const [copied, setCopied] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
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
  const keepVisible = Boolean(exportMenuOpen || processToggle?.expanded || (isAssistant && !copyText && processToggle?.kind === 'open-panel'))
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
      {showFork && finalAnswer ? (
        <ExportAnswerButton answer={finalAnswer} timestamp={timestamp} title={config.sessionTitle} className={ACTION_BUTTON_CLASS} disabled={false} onMenuOpenChange={setExportMenuOpen} />
      ) : null}
      {isAssistant && processToggle ? (
        <button
          type="button"
          data-quickforge-action={processToggle.kind === 'open-panel' ? 'open-bot-process' : 'toggle-process'}
          title={processToggle.title}
          aria-controls={processToggle.kind === 'open-panel' ? undefined : processToggle.controlsId}
          aria-expanded={processToggle.kind === 'open-panel' ? undefined : processToggle.expanded}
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
  config: MessageActionsConfig | null
}

function goalBlocksRetry(goal: GoalState | null | undefined): boolean {
  return Boolean(goal && (isGoalV2(goal) ? goal.phase !== 'complete' : isGoalActive(goal.status)))
}

function iconForTurnErrorKind(kind: TurnErrorKind): string {
  switch (kind) {
    case 'timeout':
      return errorClockIcon
    case 'rate-limit':
      return errorGaugeIcon
    case 'auth':
    case 'quota':
      return errorKeyIcon
    case 'context-limit':
      return errorLayersIcon
    case 'stream':
    case 'network':
      return errorWifiOffIcon
    default:
      return errorWarningIcon
  }
}

function readMessageModelLabel(message: MessageWithUsage): string | null {
  const model = (message as { model?: unknown }).model
  if (typeof model !== 'string') return null
  const trimmed = model.trim()
  if (!trimmed || trimmed === 'unknown') return null
  return trimmed
}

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
  const [copiedRaw, setCopiedRaw] = useState(false)
  const copyRawTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (copyRawTimerRef.current !== null) {
      window.clearTimeout(copyRawTimerRef.current)
      copyRawTimerRef.current = null
    }
  }, [])

  const effectiveRetrying = retrying || (clickedRetryingToken === retryToken && terminal)
  const detailsOpen = detailsOpenKey === errorKey && !effectiveRetrying
  const descriptor = describeTurnError(rawError)
  const hasRaw = rawError.trim().length > 0
  const isInteractive = config !== null && !config.readOnly
  const effectiveTone = effectiveRetrying
    ? 'muted'
    : (!terminal && config !== null ? 'muted' : descriptor.tone)
  const goalBlocked = goalBlocksRetry(config?.goal)
  const showRetryAction = terminal && !effectiveRetrying && !goalBlocked && Boolean(config?.onRetryAfterError) && (lastUserMessageIndex >= 0 || hasFailedPromptStash(message)) && isInteractive && Boolean(config?.allowRetry || config?.historyActionsDisabled)
  const showOpenGoalAction = terminal && !effectiveRetrying && goalBlocked && isInteractive && Boolean(config?.onOpenGoal)
  const retryDisabled = Boolean(config?.historyActionsDisabled) || isStreaming
  const showEscalate = terminal && escalated && !effectiveRetrying && config !== null
  const showSwitchModelAction = terminal && !effectiveRetrying && !showEscalate && isInteractive && Boolean(config?.onSwitchModel) && Boolean(descriptor.preferSwitchModel)
  const showDetails = !effectiveRetrying && hasRaw
  const showHint = terminal && !effectiveRetrying && !showEscalate && isInteractive && Boolean(descriptor.hint)
  const showCodeBadge = effectiveTone !== 'muted' && Boolean(descriptor.code) && descriptor.code !== 'IDLE_TIMEOUT' && descriptor.code !== 'TOTAL_TIMEOUT' && descriptor.code !== 'STREAM_EOF'
  const modelLabel = readMessageModelLabel(message)
  const detailsMeta = [modelLabel, descriptor.code].filter(Boolean).join(' · ')

  const handleRetryClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (retryDisabled || !config?.onRetryAfterError) return
    config.turnErrorTracker?.noteRetryClicked(errorKey)
    setClickedRetryingToken(retryToken)
    runTurnErrorRetry(
      () => config.onRetryAfterError?.(message, () => (
        lastUserMessageIndex >= 0 ? config.onRetryFromMessage(lastUserMessageIndex) : false
      )),
      () => {
        config.turnErrorTracker?.cancelRetry(errorKey)
        setClickedRetryingToken((current) => (current === retryToken ? null : current))
      },
    )
  }, [config, errorKey, lastUserMessageIndex, message, retryDisabled, retryToken])

  const handleToggleDetails = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    setDetailsOpenKey((current) => (current === errorKey ? null : errorKey))
  }, [errorKey])

  const handleSwitchModel = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    config?.onSwitchModel?.(event.currentTarget)
  }, [config])

  const handleOpenGoal = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    config?.onOpenGoal?.()
  }, [config])

  const handleCopyRaw = useCallback(async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (!hasRaw) return
    try {
      if (config?.onCopyAnswer) {
        await config.onCopyAnswer(rawError)
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(rawError)
      } else {
        return
      }
      setCopiedRaw(true)
      if (copyRawTimerRef.current !== null) window.clearTimeout(copyRawTimerRef.current)
      copyRawTimerRef.current = window.setTimeout(() => {
        copyRawTimerRef.current = null
        setCopiedRaw(false)
      }, 1200)
    } catch {
      return
    }
  }, [config, hasRaw, rawError])

  const retryButton = showRetryAction ? (
    <button
      type="button"
      data-quickforge-action="error-retry"
      className={descriptor.primarySwitchModel && showSwitchModelAction ? 'quickforge-error-retry quickforge-error-action-ghost' : 'quickforge-error-retry'}
      title={t(descriptor.retryLabelKey)}
      aria-label={t(descriptor.retryLabelKey)}
      disabled={retryDisabled}
      onClick={handleRetryClick}
    >
      <span dangerouslySetInnerHTML={{ __html: retryIcon }} />
      {t(descriptor.retryLabelKey)}
    </button>
  ) : null

  const openGoalButton = showOpenGoalAction ? (
    <button
      type="button"
      data-quickforge-action="error-open-goal"
      className="quickforge-error-retry"
      title={t('errorOpenGoal')}
      aria-label={t('errorOpenGoal')}
      onClick={handleOpenGoal}
    >
      {t('errorOpenGoal')}
    </button>
  ) : null

  const switchModelButton = showSwitchModelAction ? (
    <button
      type="button"
      data-quickforge-action="error-switch-model"
      className={descriptor.primarySwitchModel ? 'quickforge-error-retry' : 'quickforge-error-action-ghost'}
      title={t('errorSwitchModel')}
      aria-label={t('errorSwitchModel')}
      onClick={handleSwitchModel}
    >
      {t('errorSwitchModel')}
    </button>
  ) : null

  return (
    <div
      className={effectiveRetrying ? 'quickforge-error-line quickforge-error-retrying' : 'quickforge-error-line'}
      data-qf-react-turn-error="true"
      data-tone={effectiveTone}
      data-error-kind={descriptor.kind}
    >
      <div className="quickforge-error-top">
        <span
          className="quickforge-error-icon"
          dangerouslySetInnerHTML={{ __html: effectiveRetrying ? retryIcon : iconForTurnErrorKind(descriptor.kind) }}
        />
        <div className="quickforge-error-text">
          {effectiveRetrying ? (
            <>
              <span className="quickforge-error-title">{t('errorRetryingLabel')}</span>
              {modelLabel ? <span className="quickforge-error-summary">{modelLabel}</span> : null}
            </>
          ) : (
            <>
              <span className="quickforge-error-title">{descriptor.title}</span>
              {descriptor.summary ? <span className="quickforge-error-summary">{descriptor.summary}</span> : null}
              {showCodeBadge ? <span className="quickforge-error-code">{descriptor.code}</span> : null}
            </>
          )}
        </div>
        {!effectiveRetrying && (showRetryAction || showOpenGoalAction || showSwitchModelAction || showDetails) ? (
          <div className="quickforge-error-actions">
            {showOpenGoalAction ? openGoalButton : null}
            {descriptor.primarySwitchModel ? (
              <>
                {switchModelButton}
                {retryButton}
              </>
            ) : (
              <>
                {retryButton}
                {switchModelButton}
              </>
            )}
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
        ) : null}
      </div>
      {goalBlocked ? <div className="quickforge-error-hint">{t('errorGoalActiveHint')}</div> : showHint ? <div className="quickforge-error-hint">{descriptor.hint}</div> : null}
      {showEscalate ? (
        <div className="quickforge-error-escalate">
          <span>{t('errorRetryEscalate', { count: String(retryCount) })}</span>
          {config?.onSwitchModel ? (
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
          ) : null}
        </div>
      ) : null}
      {showDetails ? (
        <div className={detailsOpen ? 'quickforge-error-details quickforge-error-details-open' : 'quickforge-error-details'}>
          <div className="quickforge-error-details-bar">
            <span className="quickforge-error-details-meta">{detailsMeta}</span>
            <button
              type="button"
              data-quickforge-action="error-copy-raw"
              className={copiedRaw ? 'quickforge-error-copy-raw is-copied' : 'quickforge-error-copy-raw'}
              title={copiedRaw ? t('errorCopiedRaw') : t('errorCopyRaw')}
              aria-label={copiedRaw ? t('errorCopiedRaw') : t('errorCopyRaw')}
              onClick={handleCopyRaw}
            >
              <span dangerouslySetInnerHTML={{ __html: copiedRaw ? copiedIcon : copyIcon }} />
              {copiedRaw ? t('errorCopiedRaw') : t('errorCopyRaw')}
            </button>
          </div>
          <pre>{rawError}</pre>
        </div>
      ) : null}
    </div>
  )
})
