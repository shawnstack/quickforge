import { useEffect, useState, type RefObject } from 'react'

export const DIALOG_FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export type DialogFocusTrapOptions = {
  enabled?: boolean
  restoreFocus?: boolean
}

function captureActiveElement(): HTMLElement | null {
  if (typeof document === 'undefined' || typeof HTMLElement === 'undefined') return null
  return document.activeElement instanceof HTMLElement ? document.activeElement : null
}

export function useDialogFocusTrap<T extends HTMLElement>(
  dialogRef: RefObject<T | null>,
  options: DialogFocusTrapOptions = {},
): void {
  const { enabled = true, restoreFocus = false } = options
  const wantRestore = enabled && restoreFocus
  const [capturedFocus, setCapturedFocus] = useState<{ active: boolean; element: HTMLElement | null }>(() => ({
    active: wantRestore,
    element: wantRestore ? captureActiveElement() : null,
  }))

  if (capturedFocus.active !== wantRestore) {
    setCapturedFocus({
      active: wantRestore,
      element: wantRestore ? captureActiveElement() : null,
    })
  }

  useEffect(() => {
    if (!wantRestore) return undefined
    const previous = capturedFocus.element
    return () => {
      if (!previous) return
      setTimeout(() => {
        if (previous.isConnected) previous.focus()
      }, 0)
    }
  }, [wantRestore, capturedFocus.element])

  useEffect(() => {
    if (!enabled) return undefined
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      const focusInsideDialog = active instanceof HTMLElement && dialog.contains(active)
      if (event.shiftKey) {
        if (active === first || !focusInsideDialog) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !focusInsideDialog) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [enabled, dialogRef])
}
