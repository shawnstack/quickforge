export type PinnedSummaryPosition = {
  x: number
  y: number
}

type PinnedSummarySize = {
  width: number
  height: number
}

type PinnedSummaryAnchorRect = {
  bottom: number
  right: number
}

type ResolvePinnedSummaryInitialPositionInput = {
  anchorRect?: PinnedSummaryAnchorRect
  fallbackRect: PinnedSummaryPosition & { right: number }
  targetSize: PinnedSummarySize
}

export type PinnedSummaryLayoutMode = 'panel' | 'capsule'

type PinnedSummaryLayout = {
  position: PinnedSummaryPosition
  panelMaxHeight: number
}

export const PINNED_SUMMARY_INITIAL_GAP = 10
export const PINNED_SUMMARY_INITIAL_RIGHT_INSET = 12
const PINNED_SUMMARY_VIEWPORT_INSET = 12
export const PINNED_SUMMARY_PANEL_MIN_HEIGHT = 180

function finiteOr(value: number, fallback: number) {
  return Number.isFinite(value) ? value : fallback
}

export function resolvePinnedSummaryInitialPosition({
  anchorRect,
  fallbackRect,
  targetSize,
}: ResolvePinnedSummaryInitialPositionInput): PinnedSummaryPosition {
  if (!anchorRect) {
    return {
      x: finiteOr(fallbackRect.right, 0) - Math.max(0, finiteOr(targetSize.width, 0)),
      y: finiteOr(fallbackRect.y, 0),
    }
  }

  return {
    x: finiteOr(anchorRect.right, fallbackRect.right) - Math.max(0, finiteOr(targetSize.width, 0)) - PINNED_SUMMARY_INITIAL_RIGHT_INSET,
    y: Math.ceil(finiteOr(anchorRect.bottom, fallbackRect.y)) + PINNED_SUMMARY_INITIAL_GAP,
  }
}

export function resolvePinnedSummaryLayout(
  position: PinnedSummaryPosition,
  targetSize: PinnedSummarySize,
  viewport: PinnedSummarySize,
  mode: PinnedSummaryLayoutMode,
  inset = PINNED_SUMMARY_VIEWPORT_INSET,
): PinnedSummaryLayout {
  const safeInset = Math.max(0, finiteOr(inset, PINNED_SUMMARY_VIEWPORT_INSET))
  const width = Math.max(0, finiteOr(targetSize.width, 0))
  const height = Math.max(0, finiteOr(targetSize.height, 0))
  const viewportWidth = Math.max(0, finiteOr(viewport.width, 0))
  const viewportHeight = Math.max(0, finiteOr(viewport.height, 0))
  const verticalInset = Math.min(safeInset, viewportHeight / 2)
  const topBoundary = verticalInset
  const bottomBoundary = Math.max(topBoundary, viewportHeight - verticalInset)
  const maxX = Math.max(safeInset, viewportWidth - width - safeInset)
  const x = Math.min(Math.max(safeInset, finiteOr(position.x, safeInset)), maxX)
  const requestedY = Math.min(Math.max(topBoundary, finiteOr(position.y, topBoundary)), bottomBoundary)

  let y: number
  if (mode === 'panel') {
    const viewportPanelHeight = Math.max(0, bottomBoundary - topBoundary)
    const minimumPanelHeight = Math.min(PINNED_SUMMARY_PANEL_MIN_HEIGHT, viewportPanelHeight)
    const availableBelow = Math.max(0, bottomBoundary - requestedY)
    y = availableBelow < minimumPanelHeight
      ? Math.max(topBoundary, bottomBoundary - minimumPanelHeight)
      : requestedY
  } else {
    const maxY = Math.max(topBoundary, bottomBoundary - height)
    y = Math.min(requestedY, maxY)
  }

  return {
    position: { x, y },
    panelMaxHeight: Math.max(0, bottomBoundary - y),
  }
}

export type PinnedSummaryOutsideAction = 'stay' | 'close'

type PinnedSummarySuspensionInput = {
  inspectorOpen: boolean
  desktopInspectorViewport: boolean
  mobileShell: boolean
}

export function shouldSuspendPinnedSummary({
  inspectorOpen,
  desktopInspectorViewport,
  mobileShell,
}: PinnedSummarySuspensionInput) {
  return inspectorOpen && desktopInspectorViewport && !mobileShell
}

export function shouldClosePinnedSummaryBeforeInspectorOpen(canSuspendPinnedSummaryOnInspectorOpen: boolean) {
  return !canSuspendPinnedSummaryOnInspectorOpen
}

export function getPinnedSummaryOutsideAction(desktopDraggable: boolean): PinnedSummaryOutsideAction {
  return desktopDraggable ? 'stay' : 'close'
}

/** 桌面浮窗与对话正文之间保留的间距（px）。 */
export const PINNED_SUMMARY_CONTENT_GAP = 12

/** 正文让位后至少保留的宽度；让位会把正文列挤到该值以下时只让到该值为止，剩余部分仍由浮窗盖住（窄窗口兜底）。 */
export const PINNED_SUMMARY_MIN_CONTENT_RESERVE = 180

/** 正文列两侧自带的最小留白（与 `.max-w-3xl` 的 `calc(100% - 2rem)` 对应）。 */
const COLUMN_SIDE_INSET = 16

/**
 * 计算对话面板要为置顶摘要浮窗完全让开时、右侧需要留出的宽度。
 *
 * 不测量正文列：列居中、宽度有上限，让位又会反过来改变列的位置，量出来的
 * 重叠会一路漂移。这里改用闭式解——输入都是不受让位影响的量：`panelWidth`
 * 是对话面板宽度，`columnMaxWidth` 是列宽上限，`widgetLeft` 是浮窗左边界的
 * 视口坐标，`panelLeft` 是面板左边界（把浮窗坐标换算到面板内）。
 *
 * 列在剩余空间里仍居中，所以要完全让开重叠 p，右侧需留 2p。先按「列宽未
 * 触及上限」解，解完若发现列会被压窄，再改用压窄分支的解；两个分支各自
 * 闭式、不迭代，且都与列的实际宽度无关，所以不会与让位互相影响。
 * 宽屏下列本来就够靠左时返回 0，不无谓左移；结果不超过「面板宽 − minReserve」。
 *
 * 注意：这是「完全让开」的量。样式表只使用其中一部分（右留白 = 本值，
 * 即列左移本值的一半），以免正文左移过多——见 `messages.css`。
 */
export function resolvePinnedSummaryContentInset({
  panelLeft,
  panelWidth,
  columnMaxWidth,
  widgetLeft,
  gap = PINNED_SUMMARY_CONTENT_GAP,
  minReserve = PINNED_SUMMARY_MIN_CONTENT_RESERVE,
}: {
  panelLeft: number
  panelWidth: number
  columnMaxWidth: number
  widgetLeft: number
  gap?: number
  minReserve?: number
}) {
  const width = Math.max(0, finiteOr(panelWidth, 0))
  const widget = finiteOr(widgetLeft, 0) - finiteOr(panelLeft, 0)
  const safeGap = Math.max(0, finiteOr(gap, PINNED_SUMMARY_CONTENT_GAP))
  const reserve = Math.max(0, finiteOr(minReserve, PINNED_SUMMARY_MIN_CONTENT_RESERVE))
  const maxColumn = Math.max(0, finiteOr(columnMaxWidth, 0))
  if (width <= 0 || widget <= 0) return 0

  const sideInset = COLUMN_SIDE_INSET * 2
  const relaxedReserved = Math.max(0, (width + maxColumn) / 2 + safeGap - widget) * 2
  const relaxedFits = width - relaxedReserved - sideInset >= maxColumn
  const reserved = relaxedFits
    ? relaxedReserved
    : Math.max(0, width - widget + safeGap - COLUMN_SIDE_INSET)

  return Math.min(reserved, Math.max(0, width - reserve))
}
