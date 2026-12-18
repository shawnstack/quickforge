/**
 * 置顶摘要浮窗与对话正文之间的「让位」协议。
 *
 * 浮窗是 `position: fixed`，盖在对话正文上。桌面面板展开时，浮窗把自己的左边界
 * 发布到 `<html>` 的 CSS 变量上，对话面板据此量出重叠、把正文列向左让开；
 * 其余形态（关闭 / 胶囊 / 窄屏）不发布，正文保持原位。
 *
 * 两端只通过这里读写，互不 import：发布方是置顶摘要布局 hook，消费方是对话
 * 面板，二者分属不同模块，直接互相引用会形成跨模块的编译期耦合。
 */

const LEFT_VAR = '--quickforge-pinned-summary-left'

export type PinnedSummaryContentReservationListener = (widgetLeft: number | null) => void

const listeners = new Set<PinnedSummaryContentReservationListener>()
let observedRoot: HTMLElement | null = null
let observer: MutationObserver | null = null
let lastPublishedLeft: number | null = null

function readPublishedLeft(root: HTMLElement): number | null {
  if (root.getAttribute('data-quickforge-pinned-summary') !== 'panel') return null
  const raw = root.style.getPropertyValue(LEFT_VAR).trim()
  if (!raw) return null
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : null
}

function notify() {
  const next = observedRoot ? readPublishedLeft(observedRoot) : null
  if (next === lastPublishedLeft) return
  lastPublishedLeft = next
  for (const listener of listeners) listener(next)
}

function ensureObserving() {
  if (observedRoot || typeof document === 'undefined') return
  observedRoot = document.documentElement
  lastPublishedLeft = readPublishedLeft(observedRoot)
  if (typeof MutationObserver === 'undefined') return
  observer = new MutationObserver((records) => {
    if (records.some((record) => record.attributeName === 'style' || record.attributeName === 'data-quickforge-pinned-summary')) notify()
  })
  observer.observe(observedRoot, { attributes: true, attributeFilter: ['style', 'data-quickforge-pinned-summary'] })
}

/** 发布浮窗左边界；传 `null` 表示当前没有需要正文让位的面板。 */
export function publishPinnedSummaryLeft(widgetLeft: number | null) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (widgetLeft === null || !Number.isFinite(widgetLeft)) {
    root.style.removeProperty(LEFT_VAR)
    root.removeAttribute('data-quickforge-pinned-summary')
  } else {
    ensureObserving()
    root.style.setProperty(LEFT_VAR, `${Math.round(widgetLeft)}px`)
    root.setAttribute('data-quickforge-pinned-summary', 'panel')
  }
  notify()
}

/** 当前已发布的浮窗左边界；没有需要正文让位的面板时为 null。 */
export function readPinnedSummaryLeft(): number | null {
  if (typeof document === 'undefined') return null
  return readPublishedLeft(document.documentElement)
}

/** 订阅浮窗左边界变化；返回取消订阅函数。挂载时同步回调一次当前值。 */
export function subscribePinnedSummaryLeft(listener: PinnedSummaryContentReservationListener): () => void {
  listeners.add(listener)
  ensureObserving()
  listener(lastPublishedLeft)
  return () => {
    listeners.delete(listener)
  }
}
