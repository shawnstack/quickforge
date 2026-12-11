import type { ConversationTurn } from './turn-navigation-data'

export type IndexedRow = {
  element: HTMLElement
  messageIndex: number
}

export type TurnAnchor = {
  ordinal: number
  element: HTMLElement
}

/**
 * 行是否参与布局。
 *
 * `display: none` 的行没有任何 client rect；它的盒模型几何读出来是全 0，
 * 直接当锚点会把视口带到无关位置（0 也恒小于任何高亮阈值）。没有
 * `getClientRects` 的环境（测试桩）按「有布局」处理。
 */
export function isLaidOutRow(element: HTMLElement): boolean {
  if (typeof element.getClientRects !== 'function') return true
  return element.getClientRects().length > 0
}

/**
 * 收集 `.qf-message-list` 的直接子行中带绝对下标的那些。
 *
 * 只看直接子级：subagent 过程列表会嵌套另一份 `.qf-message-list`，它的行
 * 不属于当前对话的轮次。缺下标（React 尚未提交 `useLayoutEffect`）的行直接
 * 跳过 —— 宁可本轮不高亮，也不要按序号猜。
 */
export function collectIndexedRows(list: HTMLElement): IndexedRow[] {
  const rows: IndexedRow[] = []
  const children = list.children as HTMLCollectionOf<HTMLElement> | undefined
  if (!children) return rows
  for (const element of Array.from(children)) {
    const raw = element.dataset?.messageIndex
    if (raw === undefined || raw === '') continue
    const messageIndex = Number(raw)
    if (!Number.isFinite(messageIndex)) continue
    rows.push({ element, messageIndex })
  }
  return rows
}

/**
 * 解析一条轮次的滚动目标。
 *
 * - 轮次自身的 user 行可见 → 就是它（正常路径）。
 * - 自身行被隐藏（goal 续跑 / 后台通知）→ 该轮次之后第一个可见行；没有则退到
 *   之前最后一个可见行。这样这些节点的点击与高亮仍然落在有内容的邻近位置。
 * - 自身行根本不在 DOM 里（被窗口裁掉、或尚未渲染）→ `null`，不猜。
 */
export function resolveTurnAnchor(rows: IndexedRow[], messageIndex: number): HTMLElement | null {
  const own = rows.find((row) => row.messageIndex === messageIndex)
  if (!own) return null
  if (isLaidOutRow(own.element)) return own.element

  const later = rows.find((row) => row.messageIndex > messageIndex && isLaidOutRow(row.element))
  if (later) return later.element

  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]
    if (row.messageIndex < messageIndex && isLaidOutRow(row.element)) return row.element
  }
  return null
}

/** 每个（当前渲染出来的）轮次对应哪个滚动目标，按轮次顺序返回。 */
export function collectTurnAnchors(list: HTMLElement, turns: ConversationTurn[]): TurnAnchor[] {
  const rows = collectIndexedRows(list)
  if (rows.length === 0) return []
  const rowPosByMessageIndex = new Map<number, number>()
  for (let i = 0; i < rows.length; i += 1) {
    if (!rowPosByMessageIndex.has(rows[i].messageIndex)) {
      rowPosByMessageIndex.set(rows[i].messageIndex, i)
    }
  }
  const anchors: TurnAnchor[] = []
  turns.forEach((turn, ordinal) => {
    const pos = rowPosByMessageIndex.get(turn.messageIndex)
    if (pos === undefined) return
    const own = rows[pos]
    let element: HTMLElement | null = null
    if (isLaidOutRow(own.element)) {
      element = own.element
    } else {
      for (let i = pos + 1; i < rows.length; i += 1) {
        if (rows[i].messageIndex > turn.messageIndex && isLaidOutRow(rows[i].element)) {
          element = rows[i].element
          break
        }
      }
      if (!element) {
        for (let i = pos - 1; i >= 0; i -= 1) {
          if (rows[i].messageIndex < turn.messageIndex && isLaidOutRow(rows[i].element)) {
            element = rows[i].element
            break
          }
        }
      }
    }
    if (element) anchors.push({ ordinal, element })
  })
  return anchors
}
