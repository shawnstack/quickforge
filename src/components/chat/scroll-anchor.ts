const MESSAGE_LIST_SELECTOR = '.qf-message-list'

export type ScrollAnchor = {
  messageIndex: string | undefined
  ordinal: number
  offsetFromTop: number
  scrollTop: number
}

type ReadAnchorOptions = {
  requireMessageIndex?: boolean
}

function candidateRows(container: HTMLElement, options: ReadAnchorOptions): HTMLElement[] {
  const list = container.querySelector<HTMLElement>(MESSAGE_LIST_SELECTOR)
  if (!list) return []
  if (options.requireMessageIndex) {
    return Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-message-index]'))
  }
  return Array.from(list.children as HTMLCollectionOf<HTMLElement>)
}

/**
 * 读取当前顶部可见行作为锚点。找不到可用行时返回 null。
 */
export function readScrollAnchor(container: HTMLElement, options: ReadAnchorOptions = {}): ScrollAnchor | null {
  const rows = candidateRows(container, options)
  if (rows.length === 0) return null
  const containerTop = container.getBoundingClientRect().top
  let low = 0
  let high = rows.length - 1
  let matchedIndex = -1
  let matchedTop = 0
  while (low <= high) {
    const mid = (low + high) >>> 1
    const rect = rows[mid].getBoundingClientRect()
    if (rect.bottom > containerTop) {
      matchedIndex = mid
      matchedTop = rect.top
      high = mid - 1
    } else {
      low = mid + 1
    }
  }
  if (matchedIndex < 0) return null
  const anchor = rows[matchedIndex]
  return {
    messageIndex: anchor.dataset.messageIndex,
    ordinal: matchedIndex,
    offsetFromTop: matchedTop - containerTop,
    scrollTop: container.scrollTop,
  }
}

/**
 * 变更后重新定位锚点行。优先按绝对下标找，找不到再按 ordinal 回退。
 */
export function resolveAnchorRow(
  container: HTMLElement,
  anchor: ScrollAnchor,
  options: ReadAnchorOptions = {},
): HTMLElement | null {
  if (anchor.messageIndex !== undefined) {
    const byIndex = container.querySelector<HTMLElement>(
      `${MESSAGE_LIST_SELECTOR} > [data-message-index="${anchor.messageIndex}"]`,
    )
    if (byIndex) return byIndex
  }
  const rows = candidateRows(container, options)
  return (rows[anchor.ordinal] as HTMLElement | undefined) ?? null
}

/**
 * 变更后应写入的 scrollTop。返回 null 表示无需调整（锚点行已消失或未位移）。
 */
export function anchoredScrollTop(
  container: HTMLElement,
  anchor: ScrollAnchor,
  options: ReadAnchorOptions = {},
): number | null {
  const retained = resolveAnchorRow(container, anchor, options)
  if (!retained) return null
  const containerTop = container.getBoundingClientRect().top
  const delta = (retained.getBoundingClientRect().top - containerTop) - anchor.offsetFromTop
  if (delta === 0) return null
  return anchor.scrollTop + delta
}
