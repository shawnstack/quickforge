const MESSAGE_ROW_SELECTOR = 'user-message, assistant-message, .qf-user-message, .qf-assistant-message'
const MESSAGE_LIST_SELECTOR = '.qf-message-list'

/**
 * The selector keeps the legacy `user-message` / `assistant-message` tags even
 * though the React surface renders only `div.qf-*` (measured: 0 matches).
 * Dropping them saves ~2ms on a 618-row list, which is below the longtask
 * threshold — while `message-actions.test.ts` explicitly locks legacy-tag
 * compatibility through its fixture. Not worth trading a locked contract for an
 * unmeasurable win.
 */

export function getPrimaryMessageList(panel: HTMLElement): HTMLElement | null {
  return panel.querySelector<HTMLElement>(MESSAGE_LIST_SELECTOR)
}

/**
 * 消息行，按文档顺序。仅包含直接归属该列表的行（嵌套列表的行被排除），
 * 并跳过流式尾行（它归过程折叠所有，不参与行级装饰）。
 */
export function readMessageRows(panel: HTMLElement): HTMLElement[] {
  const messageList = getPrimaryMessageList(panel)
  if (!messageList) return []
  const rows: HTMLElement[] = []
  for (const element of messageList.querySelectorAll<HTMLElement>(MESSAGE_ROW_SELECTOR)) {
    if ((element as { isStreaming?: boolean }).isStreaming === true) continue
    const owner = element.closest('.qf-message-list') ?? element.closest('message-list')
    if (owner !== messageList) continue
    rows.push(element)
  }
  return rows
}

/**
 * 一次装饰 pass 内的行快照。
 *
 * 传入 `panel` 时按需枚举并记住结果；之后再调用直接返回同一数组。变换一律
 * 在 pass 内同步完成（装饰是同步的），所以不存在跨异步边界的失效问题。若某个
 * 装饰器改动了行结构，它必须在同一 pass 内重新调用 `readMessageRows`。
 */
export function createMessageRowSnapshot(panel: HTMLElement): {
  rows: () => HTMLElement[]
  invalidate: () => void
} {
  let cached: HTMLElement[] | null = null
  return {
    rows() {
      if (!cached) cached = readMessageRows(panel)
      return cached
    },
    invalidate() {
      cached = null
    },
  }
}
