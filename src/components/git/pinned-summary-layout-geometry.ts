import type { CSSProperties, RefObject } from 'react'
import type { PinnedSummaryPosition } from '@/lib/pinned-summary-drag'

export const PINNED_SUMMARY_DESKTOP_QUERY = '(min-width: 768px)'
export const PINNED_BRANCH_MENU_WIDTH = 340
export const PINNED_BRANCH_MENU_GAP = 4
export const PINNED_BRANCH_MENU_VIEWPORT_INSET = 12
export const PINNED_BRANCH_MENU_MAX_HEIGHT = 352
export const PINNED_BRANCH_MENU_MIN_HEIGHT = 160

export type DragSource = 'capsule' | 'header'
export type DesktopMode = 'panel' | 'capsule' | 'closed'

export type PinnedSummaryWidgetStyle = CSSProperties & {
  '--quickforge-pinned-summary-width'?: string
  '--quickforge-pinned-summary-height'?: string
  '--quickforge-pinned-summary-panel-max-height'?: string
}

export type DragState = {
  pointerId: number
  start: PinnedSummaryPosition
  origin: PinnedSummaryPosition
  current: PinnedSummaryPosition
  moved: boolean
  source: DragSource
  pointerTarget: HTMLElement
  captureTarget?: HTMLElement
}

export type DragPointerEvent = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>

export type PinnedBranchMenuPlacement = {
  side: 'left' | 'right'
  top: number
  maxHeight: number
}

export type UsePinnedSummaryLayoutOptions = {
  expanded: boolean
  suspended: boolean
  mobileShell: boolean
  onExpandedChange: (expanded: boolean) => void
  initialAnchorRef: RefObject<HTMLElement | null>
  onResetDetails: () => void
  finishedSubagentRunsCollapsed: boolean
  showAllTasks: boolean
}

export function isPinnedSummaryDesktopViewport() {
  return (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(PINNED_SUMMARY_DESKTOP_QUERY).matches
  )
}

export function getPinnedSummaryViewportSize() {
  return { width: window.innerWidth, height: window.innerHeight }
}

export function getPinnedSummaryActiveElement(
  desktopMode: DesktopMode,
  panel: HTMLElement | null,
  capsule: HTMLElement | null,
  widget: HTMLElement,
) {
  return desktopMode === 'panel' ? (panel ?? widget) : (capsule ?? widget)
}

export function writePinnedSummaryWidgetPosition(
  widget: HTMLElement | null,
  next: PinnedSummaryPosition,
) {
  if (!widget) return
  widget.style.left = `${Math.round(next.x)}px`
  widget.style.top = `${Math.round(next.y)}px`
}
