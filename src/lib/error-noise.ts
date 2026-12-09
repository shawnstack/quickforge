const RESIZE_OBSERVER_LOOP_PATTERN = /ResizeObserver loop/

export function isResizeObserverLoopError(value: unknown): boolean {
  if (typeof value === 'string') return RESIZE_OBSERVER_LOOP_PATTERN.test(value)
  if (value instanceof Error) return RESIZE_OBSERVER_LOOP_PATTERN.test(value.message)
  return false
}
