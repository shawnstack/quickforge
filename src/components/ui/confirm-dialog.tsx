/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type ConfirmOptions = {
  title?: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'default' | 'destructive'
}

type AlertOptions = {
  title?: string
  description: string
  confirmLabel?: string
}

type DialogAction = {
  label: string
  onClick: () => void
  variant?: ButtonProps['variant']
  autoFocus?: boolean
  enter?: boolean
}

function MessageDialog({
  title,
  description,
  actions,
  onCancel,
}: {
  title?: string
  description: string
  actions: DialogAction[]
  onCancel: () => void
}) {
  const focusRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const resolvedRef = useRef(false)

  useDialogFocusTrap(dialogRef)
  useModalIsolation(dialogRef)

  const resolveCancelOnce = useCallback(() => {
    if (resolvedRef.current) return
    resolvedRef.current = true
    onCancel()
  }, [onCancel])

  const runAction = useCallback((action: DialogAction) => {
    if (resolvedRef.current) return
    resolvedRef.current = true
    action.onClick()
  }, [])

  useEffect(() => {
    focusRef.current?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        resolveCancelOnce()
        return
      }
      if (event.key === 'Enter') {
        const dialog = dialogRef.current
        const active = document.activeElement
        if (active instanceof HTMLButtonElement && dialog?.contains(active)) {
          event.preventDefault()
          active.click()
          return
        }
        let primary: DialogAction | undefined
        for (let i = actions.length - 1; i >= 0; i--) {
          if (actions[i].enter !== false) {
            primary = actions[i]
            break
          }
        }
        if (primary) {
          event.preventDefault()
          runAction(primary)
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [resolveCancelOnce, runAction, actions])

  return createPortal(
    <div
      className="quickforge-dialog-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 py-6 quickforge-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) resolveCancelOnce()
      }}
    >
      <div
        ref={dialogRef}
        className={cn(
          'quickforge-dialog-panel-in w-full max-w-[420px] rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-quickforge quickforge-dialog-panel',
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? 'message-dialog-title' : undefined}
        aria-describedby="message-dialog-description"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {title ? <h2 id="message-dialog-title" className="text-base font-semibold text-foreground">{title}</h2> : null}
        <p id="message-dialog-description" className={cn('text-sm leading-6 text-muted-foreground', title ? 'mt-2' : undefined)}>{description}</p>
        <div className="mt-6 flex justify-end gap-2">
          {actions.map((action, index) => (
            <Button
              key={`${action.label}-${index}`}
              ref={action.autoFocus ? focusRef : undefined}
              variant={action.variant}
              size="sm"
              onClick={() => runAction(action)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}

let messageDialogActive = false

function renderMessageDialog<T>(
  rejectedWith: () => T,
  build: (resolve: (value: T) => void) => ReactElement,
): Promise<T> {
  if (messageDialogActive) {
    return Promise.resolve(rejectedWith())
  }
  messageDialogActive = true
  return new Promise((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null

    const root = createRoot(container)

    function cleanup() {
      root.unmount()
      setTimeout(() => {
        container.remove()
        if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus()
      }, 0)
    }

    function handleResolve(value: T) {
      messageDialogActive = false
      cleanup()
      resolve(value)
    }

    try {
      root.render(build(handleResolve))
    } catch (error) {
      messageDialogActive = false
      cleanup()
      throw error
    }
  })
}

export function showConfirm(options: ConfirmOptions): Promise<boolean> {
  return renderMessageDialog(() => false, (resolve) => (
    <MessageDialog
      title={options.title}
      description={options.description}
      onCancel={() => resolve(false)}
      actions={[
        {
          label: options.cancelLabel ?? 'Cancel',
          variant: 'outline',
          onClick: () => resolve(false),
          autoFocus: options.variant === 'destructive',
        },
        {
          label: options.confirmLabel ?? 'Confirm',
          variant: options.variant === 'destructive' ? 'destructive' : 'default',
          autoFocus: options.variant !== 'destructive',
          enter: options.variant !== 'destructive',
          onClick: () => resolve(true),
        },
      ]}
    />
  ))
}

export function showAlert(options: AlertOptions | string): Promise<void> {
  const normalized = typeof options === 'string' ? { description: options } : options
  return renderMessageDialog<void>(() => undefined, (resolve) => (
    <MessageDialog
      title={normalized.title}
      description={normalized.description}
      onCancel={() => resolve()}
      actions={[
        {
          label: normalized.confirmLabel ?? 'OK',
          autoFocus: true,
          onClick: () => resolve(),
        },
      ]}
    />
  ))
}
