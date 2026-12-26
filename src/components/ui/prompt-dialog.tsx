/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type PromptOptions = {
  title: string
  description?: string
  defaultValue?: string
  confirmLabel?: string
  cancelLabel?: string
  placeholder?: string
}

function PromptDialogInner({
  options,
  onResolve,
}: {
  options: PromptOptions
  onResolve: (value: string | null) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(options.defaultValue ?? '')
  const valueRef = useRef(value)
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const resolvedRef = useRef(false)

  useDialogFocusTrap(dialogRef, { restoreFocus: true })
  useModalIsolation(dialogRef)

  const resolveOnce = useCallback((next: string | null) => {
    if (resolvedRef.current) return
    resolvedRef.current = true
    onResolve(next)
  }, [onResolve])

  useEffect(() => {
    valueRef.current = value
  }, [value])

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        resolveOnce(null)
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
        if (valueRef.current.trim()) {
          event.preventDefault()
          resolveOnce(valueRef.current.trim())
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [resolveOnce])

  return createPortal(
    <div
      className="quickforge-dialog-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 quickforge-dialog-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) resolveOnce(null)
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={options.description ? descriptionId : undefined}
        className={cn(
          'quickforge-dialog-panel-in w-full max-w-sm rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-quickforge quickforge-dialog-panel',
          'mx-4',
        )}
      >
        <h2 id={titleId} className="text-base font-semibold text-foreground">{options.title}</h2>
        {options.description ? (
          <p id={descriptionId} className="mt-2 text-sm text-muted-foreground">{options.description}</p>
        ) : null}
        <div className="mt-4">
          <Input
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={options.placeholder}
            aria-label={options.title}
            className="w-full"
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => resolveOnce(null)}
          >
            {options.cancelLabel ?? 'Cancel'}
          </Button>
          <Button
            size="sm"
            onClick={() => value.trim() ? resolveOnce(value.trim()) : undefined}
            disabled={!value.trim()}
          >
            {options.confirmLabel ?? 'Save'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function showPrompt(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    const root = createRoot(container)

    function cleanup() {
      root.unmount()
      setTimeout(() => container.remove(), 0)
    }

    function handleResolve(value: string | null) {
      cleanup()
      resolve(value)
    }

    root.render(<PromptDialogInner options={options} onResolve={handleResolve} />)
  })
}
