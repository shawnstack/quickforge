import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DIALOG_FOCUSABLE_SELECTOR, useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

export const DIALOG_BACKDROP_CLASS =
  'quickforge-dialog-backdrop quickforge-dialog-backdrop-in fixed inset-0 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]'

export const DIALOG_PANEL_CLASS =
  'quickforge-dialog-panel quickforge-dialog-panel-in w-full rounded-2xl border border-border bg-popover text-popover-foreground shadow-quickforge'

export const DIALOG_HEADER_BORDER_CLASS =
  'border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)]'

export type DialogProps = {
  open?: boolean
  onClose?: () => void
  closeDisabled?: boolean
  closeOnBackdrop?: boolean
  closeOnEscape?: boolean
  stopEscapePropagation?: boolean
  portal?: boolean
  zIndexClass?: string
  backdropClassName?: string
  panelClassName?: string
  asForm?: boolean
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  ariaLabelledBy?: string
  ariaDescribedBy?: string
  ariaLabel?: string
  autoFocusSelector?: string
  skipInitialFocus?: boolean
  children: ReactNode
}

/** 统一模态弹窗壳体：集中管理遮罩、进入动效、背景 inert 隔离、Tab 焦点陷阱、Escape 关闭与焦点归还。 */
export function Dialog({
  open = true,
  onClose,
  closeDisabled = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  stopEscapePropagation = false,
  portal = false,
  zIndexClass = 'z-50',
  backdropClassName,
  panelClassName,
  asForm = false,
  onSubmit,
  ariaLabelledBy,
  ariaDescribedBy,
  ariaLabel,
  autoFocusSelector,
  skipInitialFocus = false,
  children,
}: DialogProps) {
  const panelRef = useRef<HTMLElement>(null)

  useModalIsolation(panelRef, { enabled: open })
  useDialogFocusTrap(panelRef, { enabled: open, restoreFocus: true })

  useEffect(() => {
    if (!open || skipInitialFocus) return
    const dialog = panelRef.current
    if (!dialog) return
    if (document.activeElement instanceof HTMLElement && dialog.contains(document.activeElement)) return
    const initialTarget = (autoFocusSelector ? dialog.querySelector<HTMLElement>(autoFocusSelector) : null)
      ?? dialog.querySelector<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)
      ?? dialog
    initialTarget.focus({ preventScroll: true })
  }, [open, skipInitialFocus, autoFocusSelector])

  useEffect(() => {
    if (!open || !closeOnEscape || !onClose) return undefined
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || closeDisabled) return
      event.preventDefault()
      if (stopEscapePropagation) event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, closeOnEscape, closeDisabled, stopEscapePropagation, onClose])

  if (!open) return null

  const commonPanelProps = {
    tabIndex: -1,
    role: 'dialog' as const,
    'aria-modal': true,
    'aria-labelledby': ariaLabelledBy,
    'aria-describedby': ariaDescribedBy,
    'aria-label': ariaLabel,
    onMouseDown: (event: React.MouseEvent) => event.stopPropagation(),
    className: cn(DIALOG_PANEL_CLASS, panelClassName),
  }

  const content = (
    <div
      className={cn(DIALOG_BACKDROP_CLASS, zIndexClass, backdropClassName)}
      onMouseDown={(event) => {
        if (closeOnBackdrop && !closeDisabled && onClose && event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      {asForm ? (
        <form
          ref={panelRef as React.RefObject<HTMLFormElement | null>}
          onSubmit={onSubmit}
          {...commonPanelProps}
        >
          {children}
        </form>
      ) : (
        <div
          ref={panelRef as React.RefObject<HTMLDivElement | null>}
          {...commonPanelProps}
        >
          {children}
        </div>
      )}
    </div>
  )

  if (portal && typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body)
  }
  return content
}

export type DialogHeaderProps = {
  titleId?: string
  title: ReactNode
  icon?: ReactNode
  onClose?: () => void
  closeDisabled?: boolean
  closeButtonDataAttr?: string
  className?: string
}

/** 统一弹窗标题栏：图标 + 标题 + 统一 60% 分割线 + 可访问关闭按钮。 */
export function DialogHeader({
  titleId,
  title,
  icon,
  onClose,
  closeDisabled = false,
  className,
}: DialogHeaderProps) {
  return (
    <div className={cn('flex items-center justify-between px-5 py-3.5', DIALOG_HEADER_BORDER_CLASS, className)}>
      <div className="flex min-w-0 items-center gap-2">
        {icon}
        <h2 id={titleId} className="truncate text-sm font-semibold text-foreground">{title}</h2>
      </div>
      {onClose ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          onClick={onClose}
          disabled={closeDisabled}
          aria-label={t('close')}
        >
          <X className="size-4" />
        </Button>
      ) : null}
    </div>
  )
}
