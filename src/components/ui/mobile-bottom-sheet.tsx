import { useEffect, useRef, useState, type ReactNode, type RefObject, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import { t } from '@/lib/i18n'
import { resolveSheetSwipeOffset, shouldDismissSheetBySwipe } from './mobile-bottom-sheet-helpers'

type MobileBottomSheetProps = {
  open: boolean
  title?: string
  ariaLabel: string
  contentRef?: RefObject<HTMLDivElement | null>
  onClose: () => void
  children: ReactNode
}

/** 手机端统一底部抽屉容器：支持遮罩点击、下滑手势与 Escape 关闭，兼容安全区。 */
export function MobileBottomSheet({
  open,
  title,
  ariaLabel,
  contentRef,
  onClose,
  children,
}: MobileBottomSheetProps) {
  const pointerDownInsideSheetRef = useRef(false)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{
    startX: number
    startY: number
    eligible: boolean
    active: boolean
    offsetY: number
  } | null>(null)
  const [dragOffsetY, setDragOffsetY] = useState(0)
  const [dragging, setDragging] = useState(false)
  useModalIsolation(sheetRef, { enabled: open })
  useDialogFocusTrap(sheetRef, { enabled: open })

  useEffect(() => {
    if (!open) return undefined
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    pointerDownInsideSheetRef.current = false
    dragStateRef.current = null
    const focusFirst = () => {
      const first = sheetRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      first?.focus({ preventScroll: true })
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setDragging(false)
        setDragOffsetY(0)
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    focusFirst()
    const focusFrame = window.requestAnimationFrame(focusFirst)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('keydown', handleKeyDown)
      const previous = previousFocusRef.current
      previousFocusRef.current = null
      if (previous?.isConnected) window.setTimeout(() => previous.focus({ preventScroll: true }), 0)
    }
  }, [open, onClose])

  const closeSheet = () => {
    dragStateRef.current = null
    setDragging(false)
    setDragOffsetY(0)
    onClose()
  }

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    const target = event.target as HTMLElement | null
    const inBody = Boolean(target && bodyRef.current?.contains(target))
    const bodyAtTop = !bodyRef.current || bodyRef.current.scrollTop <= 0
    const eligible = !inBody || bodyAtTop
    dragStateRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      eligible,
      active: false,
      offsetY: 0,
    }
  }

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    if (!state || !state.eligible || event.touches.length !== 1) return
    const touch = event.touches[0]
    const deltaY = touch.clientY - state.startY
    const deltaX = Math.abs(touch.clientX - state.startX)
    if (!state.active) {
      if (deltaY <= 8) return
      if (deltaX > deltaY * 0.85) {
        state.eligible = false
        return
      }
      state.active = true
      setDragging(true)
    }
    const nextOffset = resolveSheetSwipeOffset(deltaY)
    state.offsetY = nextOffset
    setDragOffsetY(nextOffset)
  }

  const finishTouchDrag = () => {
    const state = dragStateRef.current
    dragStateRef.current = null
    if (!state || !state.active) return
    const shouldClose = shouldDismissSheetBySwipe(state.offsetY)
    setDragging(false)
    setDragOffsetY(0)
    if (shouldClose) {
      onClose()
    }
  }

  if (!open) return null

  const sheetClassName = dragging
    ? 'quickforge-mobile-sheet is-dragging'
    : 'quickforge-mobile-sheet is-snapping'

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
          closeSheet()
        }
      }}
    >
      <div
        ref={(element) => {
          sheetRef.current = element
          if (contentRef) contentRef.current = element
        }}
        className={sheetClassName}
        style={dragOffsetY > 0 ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onPointerDown={(event) => {
          pointerDownInsideSheetRef.current = true
          event.stopPropagation()
        }}
        onClick={(event) => event.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={finishTouchDrag}
        onTouchCancel={finishTouchDrag}
      >
        <div className="quickforge-mobile-sheet-handle-bar" aria-hidden="true">
          <div className="quickforge-mobile-sheet-handle" />
        </div>
        {title ? (
          <div className="quickforge-mobile-sheet-header">
            <div className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</div>
            <button
              type="button"
              className="quickforge-mobile-sheet-close"
              onClick={closeSheet}
              aria-label={t('close')}
            >
              <X className="size-4" />
            </button>
          </div>
        ) : null}
        <div ref={bodyRef} className="quickforge-mobile-sheet-body">
          {children}
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' && document.body
    ? createPortal(sheet, document.body)
    : sheet
}
