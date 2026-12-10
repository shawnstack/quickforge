import { useCallback, useRef, useState, type RefObject } from 'react'
import {
  hasPinnedSummaryDragThreshold,
  resolvePinnedSummaryLayout,
  type PinnedSummaryLayoutMode,
  type PinnedSummaryPosition,
} from '@/lib/pinned-summary-drag'
import {
  getPinnedSummaryViewportSize,
  type DesktopMode,
  type DragPointerEvent,
  type DragSource,
  type DragState,
} from '@/components/git/pinned-summary-layout-geometry'

type PinnedSummarySize = {
  width: number
  height: number
}

type UsePinnedSummaryDragOptions = {
  desktopDraggable: boolean
  suspended: boolean
  desktopMode: DesktopMode
  desktopWidgetRef: RefObject<HTMLDivElement | null>
  positionRef: RefObject<PinnedSummaryPosition | undefined>
  getActiveTargetSize: () => PinnedSummarySize
  applyWidgetPosition: (next: PinnedSummaryPosition) => void
  applyResolvedLayout: (
    current: PinnedSummaryPosition,
    targetSize: PinnedSummarySize,
    mode: PinnedSummaryLayoutMode,
  ) => PinnedSummaryPosition
  setBranchMenuOpen: (open: boolean) => void
  setPanelMaxHeight: (maxHeight: number) => void
}

/**
 * Manages desktop pointer drag tracking, threshold-gated pointer capture,
 * rAF position throttling, and post-drag layout clamping.
 */
export function usePinnedSummaryDrag({
  desktopDraggable,
  suspended,
  desktopMode,
  desktopWidgetRef,
  positionRef,
  getActiveTargetSize,
  applyWidgetPosition,
  applyResolvedLayout,
  setBranchMenuOpen,
  setPanelMaxHeight,
}: UsePinnedSummaryDragOptions) {
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)
  const dragFrameRef = useRef<number | null>(null)
  const previousBodyUserSelectRef = useRef<string | null>(null)
  const dragTrackingCleanupRef = useRef<(() => void) | null>(null)
  const [dragging, setDragging] = useState(false)

  const restoreDragBodyStyle = useCallback(() => {
    if (previousBodyUserSelectRef.current === null) return
    document.body.style.userSelect = previousBodyUserSelectRef.current
    previousBodyUserSelectRef.current = null
  }, [])

  const finishDrag = useCallback((pointerId?: number) => {
    const drag = dragRef.current
    if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return
    dragTrackingCleanupRef.current?.()
    dragTrackingCleanupRef.current = null
    dragRef.current = null
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current)
      dragFrameRef.current = null
    }
    if (drag.moved) {
      applyResolvedLayout(
        drag.current,
        getActiveTargetSize(),
        desktopMode === 'panel' ? 'panel' : 'capsule',
      )
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }
    if (drag.captureTarget) {
      try {
        drag.captureTarget.releasePointerCapture(drag.pointerId)
      } catch {
        void 0
      }
    }
    restoreDragBodyStyle()
    setDragging(false)
  }, [applyResolvedLayout, desktopMode, getActiveTargetSize, restoreDragBodyStyle])

  const moveDrag = useCallback((event: DragPointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const currentPointer = { x: event.clientX, y: event.clientY }
    if (!drag.moved && hasPinnedSummaryDragThreshold(drag.start, currentPointer)) {
      drag.moved = true
      drag.captureTarget = drag.pointerTarget
      try {
        drag.pointerTarget.setPointerCapture(event.pointerId)
      } catch {
        void 0
      }
      suppressClickRef.current = true
      setBranchMenuOpen(false)
      previousBodyUserSelectRef.current = document.body.style.userSelect
      document.body.style.userSelect = 'none'
      setDragging(true)
    }
    if (!drag.moved) return
    const layout = resolvePinnedSummaryLayout(
      {
        x: drag.origin.x + currentPointer.x - drag.start.x,
        y: drag.origin.y + currentPointer.y - drag.start.y,
      },
      getActiveTargetSize(),
      getPinnedSummaryViewportSize(),
      desktopMode === 'panel' ? 'panel' : 'capsule',
    )
    drag.current = layout.position
    if (desktopMode === 'panel') setPanelMaxHeight(layout.panelMaxHeight)
    if (dragFrameRef.current !== null) return
    dragFrameRef.current = window.requestAnimationFrame(() => {
      dragFrameRef.current = null
      const currentDrag = dragRef.current
      if (!currentDrag?.moved) return
      applyWidgetPosition(currentDrag.current)
    })
  }, [applyWidgetPosition, desktopMode, getActiveTargetSize, setBranchMenuOpen, setPanelMaxHeight])

  const beginDrag = useCallback((event: React.PointerEvent<HTMLElement>, source: DragSource) => {
    if (!desktopDraggable || suspended || event.button !== 0) return
    if (source === 'header' && (event.target as HTMLElement).closest('button')) return
    const widget = desktopWidgetRef.current
    if (!widget) return
    finishDrag()
    const rect = widget.getBoundingClientRect()
    const origin = positionRef.current ?? { x: rect.left, y: rect.top }
    dragRef.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin,
      current: origin,
      moved: false,
      source,
      pointerTarget: event.currentTarget,
    }
    const handlePointerMove = (pointerEvent: PointerEvent) => moveDrag(pointerEvent)
    const handlePointerEnd = (pointerEvent: PointerEvent) => finishDrag(pointerEvent.pointerId)
    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerEnd)
    window.addEventListener('pointercancel', handlePointerEnd)
    dragTrackingCleanupRef.current = () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerEnd)
      window.removeEventListener('pointercancel', handlePointerEnd)
    }
  }, [desktopDraggable, desktopWidgetRef, finishDrag, moveDrag, positionRef, suspended])

  return {
    dragRef,
    suppressClickRef,
    dragFrameRef,
    dragging,
    restoreDragBodyStyle,
    finishDrag,
    beginDrag,
  }
}
