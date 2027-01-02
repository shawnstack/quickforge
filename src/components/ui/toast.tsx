/* eslint-disable react-refresh/only-export-components -- exports ToastContainer plus the pure tone/duration helpers covered by tests. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, Loader2, StopCircle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { BackgroundTaskStatus } from '@/lib/types'

export type ToastTone = 'success' | 'error' | 'warning' | 'running' | 'info' | 'neutral'

export type ToastAction = {
  label: string
  onClick: () => void
}

export type ToastItem = {
  id: string
  sessionId?: string
  title: string
  /** 兼容旧调用方的任务状态字段；未传 tone 时自动映射为语义色调。 */
  status?: BackgroundTaskStatus
  /** 显式语义色调，优先于 status。 */
  tone?: ToastTone
  message?: string
  /** 来源微标（如「后台任务」「定时任务」「Bot」）。 */
  source?: string
  /** 仅后台/定时任务等场景开启默认状态副文案回退，避免普通操作误显「对话任务完成」。 */
  fallbackStatusMessage?: boolean
  /** 行内/底部动作按钮（如「撤销」「重试」），点击后自动关闭该通知。 */
  action?: ToastAction
  /** 相同 dedupeKey 在 store 中原地更新，避免同源通知刷屏。 */
  dedupeKey?: string
  /** 自定义停留时长（毫秒）；0 表示不自动关闭。 */
  durationMs?: number
  createdAt: number
}

type ToastProps = {
  toast: ToastItem
  activeSessionId?: string
  paused: boolean
  stackDepth: 0 | 1 | 2
  onDismiss: (id: string) => void
  onClick: (sessionId: string) => void
}

const toastExitMs = 140
const MAX_VISIBLE_TOASTS = 3
const COMPACT_DURATION_MS = 3200
const RICH_DURATION_MS = 5000
const ERROR_DURATION_MS = 8000

/** 根据显式 tone 或历史 BackgroundTaskStatus 解析语义色调。 */
export function resolveToastTone(toast: Pick<ToastItem, 'tone' | 'status'>): ToastTone {
  if (toast.tone) return toast.tone
  const status = toast.status as string | undefined
  if (status === 'idle' || status === 'completed') return 'success'
  if (status === 'error') return 'error'
  if (status === 'aborted') return 'warning'
  if (status === 'running') return 'running'
  return 'neutral'
}

/** 仅在明确标记为任务通知时提供默认状态副文案。 */
function resolveToastMessage(toast: ToastItem): string | undefined {
  const explicit = toast.message?.trim()
  if (explicit) return explicit
  if (!toast.fallbackStatusMessage) return undefined
  if (toast.status === 'idle') return t('taskCompleted')
  if (toast.status === 'error') return t('taskError')
  if (toast.status === 'aborted') return t('processAborted')
  if (toast.status === 'running') return t('taskRunning')
  return undefined
}

/** 按通知形态与语义计算默认停留时间（0 表示常驻）。 */
export function resolveToastDurationMs(
  toast: Pick<ToastItem, 'tone' | 'status' | 'message' | 'source' | 'fallbackStatusMessage' | 'action' | 'durationMs'>,
  isCompact: boolean,
): number {
  if (typeof toast.durationMs === 'number' && Number.isFinite(toast.durationMs)) {
    return Math.max(0, toast.durationMs)
  }
  const tone = resolveToastTone(toast)
  if (tone === 'running') return 0
  if (tone === 'error') return ERROR_DURATION_MS
  if (toast.action || !isCompact) return RICH_DURATION_MS
  return COMPACT_DURATION_MS
}

function ToastToneIcon({ tone }: { tone: ToastTone }) {
  const baseClassName = 'size-4 shrink-0'
  if (tone === 'success') return <CheckCircle2 className={cn(baseClassName, 'text-[var(--success)]')} aria-hidden="true" />
  if (tone === 'error') return <AlertCircle className={cn(baseClassName, 'text-destructive')} aria-hidden="true" />
  if (tone === 'warning') return <StopCircle className={cn(baseClassName, 'text-[var(--warning)]')} aria-hidden="true" />
  if (tone === 'running') return <Loader2 className={cn(baseClassName, 'animate-spin text-[var(--info)]')} aria-hidden="true" />
  if (tone === 'info') return <Info className={cn(baseClassName, 'text-[var(--info)]')} aria-hidden="true" />
  return <Info className={cn(baseClassName, 'text-muted-foreground')} aria-hidden="true" />
}

function Toast({ toast, activeSessionId, paused, stackDepth, onDismiss, onClick }: ToastProps) {
  const [visible, setVisible] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const enterTimerRef = useRef<number | null>(null)
  const autoDismissTimerRef = useRef<number | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const leavingRef = useRef(false)
  const timerStartRef = useRef<number | null>(null)

  const tone = resolveToastTone(toast)
  const isError = tone === 'error'
  const message = resolveToastMessage(toast)
  const canNavigate = Boolean(toast.sessionId && toast.sessionId !== activeSessionId)
  const isCompact = !message && !toast.source && !canNavigate
  const durationMs = resolveToastDurationMs(toast, isCompact)
  const remainingMsRef = useRef(durationMs)

  const startLeave = useCallback(() => {
    if (leavingRef.current) return
    leavingRef.current = true
    setLeaving(true)
    if (autoDismissTimerRef.current !== null) {
      window.clearTimeout(autoDismissTimerRef.current)
      autoDismissTimerRef.current = null
    }
    timerStartRef.current = null
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null
      onDismiss(toast.id)
    }, toastExitMs)
  }, [onDismiss, toast.id])

  useEffect(() => {
    enterTimerRef.current = window.setTimeout(() => {
      enterTimerRef.current = null
      setVisible(true)
    }, 10)
    return () => {
      if (enterTimerRef.current !== null) window.clearTimeout(enterTimerRef.current)
      if (autoDismissTimerRef.current !== null) window.clearTimeout(autoDismissTimerRef.current)
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current)
    }
  }, [])

  // 同 dedupeKey 原地更新时重置剩余停留时长。
  useEffect(() => {
    remainingMsRef.current = durationMs
    timerStartRef.current = null
  }, [toast.id, toast.createdAt, durationMs])

  useEffect(() => {
    if (leaving || durationMs <= 0) {
      if (autoDismissTimerRef.current !== null) {
        window.clearTimeout(autoDismissTimerRef.current)
        autoDismissTimerRef.current = null
      }
      timerStartRef.current = null
      return
    }

    if (paused) {
      if (autoDismissTimerRef.current !== null) {
        window.clearTimeout(autoDismissTimerRef.current)
        autoDismissTimerRef.current = null
      }
      if (timerStartRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - timerStartRef.current)
        remainingMsRef.current = Math.max(250, remainingMsRef.current - elapsed)
        timerStartRef.current = null
      }
      return
    }

    const waitMs = Math.max(0, remainingMsRef.current)
    timerStartRef.current = Date.now()
    autoDismissTimerRef.current = window.setTimeout(() => {
      autoDismissTimerRef.current = null
      timerStartRef.current = null
      startLeave()
    }, waitMs)

    return () => {
      if (autoDismissTimerRef.current !== null) {
        window.clearTimeout(autoDismissTimerRef.current)
        autoDismissTimerRef.current = null
      }
      if (!leavingRef.current && timerStartRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - timerStartRef.current)
        remainingMsRef.current = Math.max(250, remainingMsRef.current - elapsed)
        timerStartRef.current = null
      }
    }
  }, [paused, leaving, durationMs, toast.id, toast.createdAt, startLeave])

  const handleNavigate = () => {
    if (!canNavigate || !toast.sessionId) return
    onClick(toast.sessionId)
    startLeave()
  }

  const handleAction = () => {
    toast.action?.onClick()
    startLeave()
  }

  const content = (
    <>
      <span className={cn('shrink-0', !isCompact && 'mt-0.5')}>
        <ToastToneIcon tone={tone} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="block truncate text-sm font-medium">
            {toast.title}
          </span>
          {toast.source ? (
            <span className="quickforge-toast-source">{toast.source}</span>
          ) : null}
        </span>
        {message ? (
          <span className="mt-0.5 line-clamp-3 block text-xs text-muted-foreground">
            {message}
          </span>
        ) : null}
      </span>
    </>
  )

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? undefined : 'polite'}
      data-tone={tone}
      data-variant={isCompact ? 'compact' : 'rich'}
      aria-hidden={stackDepth > 0 || undefined}
      className={cn(
        'quickforge-toast pointer-events-auto flex w-full max-w-80 gap-2 transition-[translate,opacity] ease-(--quickforge-ease-out) motion-reduce:transition-none sm:w-80',
        isCompact ? 'quickforge-toast--compact' : 'quickforge-toast--rich',
        stackDepth === 1 && 'quickforge-toast--stacked-1',
        stackDepth === 2 && 'quickforge-toast--stacked-2',
        visible && !leaving
          ? 'duration-(--quickforge-dur-base) translate-x-0 opacity-100'
          : 'duration-(--quickforge-dur-exit) translate-x-4 opacity-0',
      )}
    >
      <div className={cn('flex min-w-0 flex-1', isCompact ? 'items-center gap-2' : 'flex-col gap-1.5')}>
        {canNavigate ? (
          <button
            type="button"
            onClick={handleNavigate}
            aria-label={t('toastOpenSessionAria', { title: toast.title })}
            className="quickforge-toast-body-clickable -m-1 flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-lg p-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {content}
          </button>
        ) : (
          <div className={cn('flex min-w-0 flex-1', isCompact ? 'items-center gap-2' : 'items-start gap-2.5')}>
            {content}
          </div>
        )}

        {toast.action ? (
          <div className={cn('flex shrink-0 items-center', !isCompact && 'pl-6.5')}>
            <button
              type="button"
              onClick={handleAction}
              className="quickforge-toast-action"
            >
              {toast.action.label}
            </button>
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={startLeave}
        className="quickforge-toast-close"
        aria-label={t('close')}
      >
        <X className="size-3.5" />
      </button>

      {durationMs > 0 && stackDepth === 0 ? (
        <div className="quickforge-toast-progress" aria-hidden="true">
          <div
            key={`${toast.id}:${toast.createdAt}`}
            className="quickforge-toast-progress-fill"
            style={{ animationDuration: `${durationMs}ms` }}
          />
        </div>
      ) : null}
    </div>
  )
}

type ToastContainerProps = {
  toasts: ToastItem[]
  activeSessionId?: string
  onDismiss: (id: string) => void
  onClick: (sessionId: string) => void
  onClearAll?: () => void
}

export function ToastContainer({ toasts, activeSessionId, onDismiss, onClick, onClearAll }: ToastContainerProps) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [expanded, setExpanded] = useState(false)

  if (toasts.length === 0) return null

  const paused = hovered || focused
  const isExpanded = expanded || paused || toasts.length <= MAX_VISIBLE_TOASTS
  // store 按时间顺序追加，展示时最新项排在索引 0（紧贴停靠角）。
  const ordered = [...toasts].reverse()
  const visibleItems = isExpanded ? ordered : ordered.slice(0, MAX_VISIBLE_TOASTS + 2)
  const overflowCount = Math.max(0, ordered.length - MAX_VISIBLE_TOASTS)

  return (
    <div
      data-paused={paused ? 'true' : 'false'}
      className="quickforge-toast-region pointer-events-none fixed inset-x-4 top-[max(4.75rem,calc(var(--qf-safe-top)+4.25rem))] z-[80] flex flex-col items-end gap-2 md:inset-x-auto md:top-auto md:right-4 md:bottom-4"
    >
      <div
        className="quickforge-toast-stack"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false)
          setExpanded(false)
        }}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setFocused(false)
            setExpanded(false)
          }
        }}
      >
        {visibleItems.map((toast, index) => {
          const stackDepth: 0 | 1 | 2 = !isExpanded && index >= MAX_VISIBLE_TOASTS
            ? (index === MAX_VISIBLE_TOASTS ? 1 : 2)
            : 0
          return (
            <Toast
              key={toast.id}
              toast={toast}
              activeSessionId={activeSessionId}
              paused={paused}
              stackDepth={stackDepth}
              onDismiss={onDismiss}
              onClick={onClick}
            />
          )
        })}

        {!isExpanded && overflowCount > 0 ? (
          <button
            type="button"
            className="quickforge-toast-overflow-pill"
            onClick={() => setExpanded(true)}
          >
            {t('toastMoreCount', { count: overflowCount })}
          </button>
        ) : null}

        {toasts.length >= 2 && (paused || expanded) && onClearAll ? (
          <div className="quickforge-toast-stack-bar">
            <span>{t('toastCount', { count: toasts.length })}</span>
            <button
              type="button"
              className="quickforge-toast-clear-btn"
              onClick={onClearAll}
            >
              {t('toastClearAll')}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
