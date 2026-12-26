import { useEffect, useRef, useState } from 'react'
import { CheckCircle, XCircle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { BackgroundTaskStatus } from '@/lib/types'

export type ToastItem = {
  id: string
  sessionId: string
  title: string
  status: BackgroundTaskStatus
  message?: string
  createdAt: number
}

type ToastProps = {
  toast: ToastItem
  onDismiss: (id: string) => void
  onClick: (sessionId: string) => void
}

type ToastPresentation = {
  tone: 'success' | 'error' | 'aborted' | 'running' | 'neutral'
  message: string
}

function getToastPresentation(status: BackgroundTaskStatus): ToastPresentation {
  if (status === 'idle') {
    return { tone: 'success', message: t('taskCompleted') }
  }
  if (status === 'error') {
    return { tone: 'error', message: t('taskError') }
  }
  if (status === 'aborted') {
    return { tone: 'aborted', message: t('processAborted') }
  }
  if (status === 'running') {
    return { tone: 'running', message: t('taskRunning') }
  }
  return { tone: 'neutral', message: t('taskRunning') }
}

const toastExitMs = 140

function Toast({ toast, onDismiss, onClick }: ToastProps) {
  const [visible, setVisible] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const dismissTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const enterTimer = window.setTimeout(() => setVisible(true), 10)

    dismissTimerRef.current = window.setTimeout(() => {
      setLeaving(true)
      dismissTimerRef.current = window.setTimeout(() => onDismiss(toast.id), toastExitMs)
    }, 5000)

    return () => {
      window.clearTimeout(enterTimer)
      if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current)
    }
  }, [toast.id, onDismiss])

  const handleDismiss = () => {
    setLeaving(true)
    if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current)
    dismissTimerRef.current = window.setTimeout(() => onDismiss(toast.id), toastExitMs)
  }

  const presentation = getToastPresentation(toast.status)
  const isError = presentation.tone === 'error'
  const isSuccess = presentation.tone === 'success'
  const iconClassName = cn(
    'size-5',
    isError && 'text-destructive',
    isSuccess && 'text-[var(--success)]',
    presentation.tone === 'aborted' && 'text-[var(--warning)]',
    presentation.tone === 'running' && 'text-[var(--info)]',
    presentation.tone === 'neutral' && 'text-muted-foreground',
  )

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? undefined : 'polite'}
      className={cn(
        'pointer-events-auto flex w-full max-w-80 items-start gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-quickforge transition-[translate,opacity] ease-(--quickforge-ease-out) motion-reduce:transition-none sm:w-80',
        visible && !leaving
          ? 'duration-(--quickforge-dur-base) translate-x-0 opacity-100'
          : 'duration-(--quickforge-dur-exit) translate-x-4 opacity-0',
      )}
    >
      <button
        type="button"
        onClick={() => onClick(toast.sessionId)}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="mt-0.5 shrink-0">
          {isSuccess ? (
            <CheckCircle className={iconClassName} />
          ) : (
            <XCircle className={iconClassName} />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {toast.title}
          </span>
          <span className="mt-0.5 line-clamp-3 block text-xs text-muted-foreground">
            {toast.message || presentation.message}
          </span>
        </span>
      </button>

      <button
        type="button"
        onClick={handleDismiss}
        className="shrink-0 cursor-pointer rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t('close')}
      >
        <X className="size-4" />
      </button>
    </div>
  )
}

type ToastContainerProps = {
  toasts: ToastItem[]
  onDismiss: (id: string) => void
  onClick: (sessionId: string) => void
}

export function ToastContainer({ toasts, onDismiss, onClick }: ToastContainerProps) {
  if (toasts.length === 0) return null

  return (
    <div className="pointer-events-none fixed inset-x-4 top-[max(4rem,calc(var(--qf-safe-top)+0.75rem))] z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4">
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          toast={toast}
          onDismiss={onDismiss}
          onClick={onClick}
        />
      ))}
    </div>
  )
}
