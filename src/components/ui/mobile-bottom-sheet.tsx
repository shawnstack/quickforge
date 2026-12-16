import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { t } from '@/lib/i18n'

type MobileBottomSheetProps = {
  open: boolean
  title?: string
  ariaLabel: string
  contentRef?: RefObject<HTMLDivElement | null>
  onClose: () => void
  children: ReactNode
}

/** 手机端统一底部抽屉容器：支持遮罩点击与 Escape 关闭，兼容安全区。 */
export function MobileBottomSheet({
  open,
  title,
  ariaLabel,
  contentRef,
  onClose,
  children,
}: MobileBottomSheetProps) {
  const pointerDownInsideSheetRef = useRef(false)

  useEffect(() => {
    if (!open) return undefined
    pointerDownInsideSheetRef.current = false
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  const sheet = (
    <div
      className="quickforge-mobile-sheet-backdrop"
      onPointerDown={(event) => {
        event.stopPropagation()
        pointerDownInsideSheetRef.current = event.target !== event.currentTarget
      }}
      onClick={(event) => {
        event.stopPropagation()
        const startedInsideSheet = pointerDownInsideSheetRef.current
        pointerDownInsideSheetRef.current = false
        if (!startedInsideSheet && event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={contentRef}
        className="quickforge-mobile-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onPointerDown={(event) => {
          pointerDownInsideSheetRef.current = true
          event.stopPropagation()
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="quickforge-mobile-sheet-handle-bar" aria-hidden="true">
          <div className="quickforge-mobile-sheet-handle" />
        </div>
        {title ? (
          <div className="flex shrink-0 items-center justify-between border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-4 pb-2.5 pt-1">
            <div className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</div>
            <button
              type="button"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={onClose}
              aria-label={t('close')}
            >
              <X className="size-4" />
            </button>
          </div>
        ) : null}
        <div className="quickforge-mobile-sheet-body">
          {children}
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' && document.body
    ? createPortal(sheet, document.body)
    : sheet
}
