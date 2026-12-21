export const MOBILE_SHEET_DISMISS_THRESHOLD_PX = 72

/** 计算底部抽屉下滑拖拽位移（仅响应向下位移）。 */
export function resolveSheetSwipeOffset(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY <= 0) return 0
  return Math.round(deltaY)
}

/** 判断下滑位移是否超过底部抽屉的关闭阈值。 */
export function shouldDismissSheetBySwipe(offsetY: number): boolean {
  return Number.isFinite(offsetY) && offsetY >= MOBILE_SHEET_DISMISS_THRESHOLD_PX
}
