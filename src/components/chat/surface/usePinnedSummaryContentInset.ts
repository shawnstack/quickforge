import { useEffect, type RefObject } from 'react'
import { resolvePinnedSummaryContentInset } from '@/lib/pinned-summary-drag'
import { readPinnedSummaryLeft, subscribePinnedSummaryLeft } from '@/lib/pinned-summary-content-inset'

const INSET_VAR = '--quickforge-pinned-summary-content-inset'
const RESERVE_ATTR = 'data-pinned-summary-reserve'

type PinnedSummaryContentInsetTarget = {
  panelRef: RefObject<HTMLElement | null>
  enabled: boolean
}

/** 读不到列宽上限时的回退值：56rem × 16px，与 `foundation.css` 的默认列宽一致。 */
const DEFAULT_COLUMN_MAX_WIDTH = 896

/** 读取列宽上限（px），跟随外观设置的 `--quickforge-chat-content-max-width`。 */
function readColumnMaxWidth(panel: HTMLElement): number {
  const raw = getComputedStyle(panel).getPropertyValue('--quickforge-chat-content-max-width').trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_COLUMN_MAX_WIDTH
  if (raw.endsWith('rem')) {
    const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    return value * rootFontSize
  }
  return value
}

/**
 * 让对话正文为置顶摘要浮窗让出右侧空间。
 *
 * 订阅置顶摘要布局发布的浮窗左边界，用面板宽度与列宽上限的闭式解算出该留
 * 多少，把结果写到面板根元素的 CSS 变量与 data 属性上，由样式表据此让消息
 * 列、输入框列与空态内容在剩余空间里重新居中。
 *
 * 只观察面板自身宽度——它不受让位影响，所以不会出现「让位 → 列变窄 → 重算
 * → 再让位」的反馈环。每次都从协议模块读取「当前」左边界再同步写入，不缓存
 * 上一次的值、也不排异步帧：浮窗位置与面板宽度可能相继变化，缓存或延迟都会
 * 让旧值盖住新值。
 */
export function usePinnedSummaryContentInset({ panelRef, enabled }: PinnedSummaryContentInsetTarget) {
  useEffect(() => {
    if (!enabled) return undefined
    const panel = panelRef.current
    if (!panel) return undefined

    const clear = () => {
      panel.style.removeProperty(INSET_VAR)
      panel.removeAttribute(RESERVE_ATTR)
    }

    const apply = () => {
      const widgetLeft = readPinnedSummaryLeft()
      if (widgetLeft === null) {
        clear()
        return
      }
      const rect = panel.getBoundingClientRect()
      const reserved = resolvePinnedSummaryContentInset({
        panelLeft: rect.left,
        panelWidth: rect.width,
        columnMaxWidth: readColumnMaxWidth(panel),
        widgetLeft,
      })
      if (reserved <= 0) {
        clear()
        return
      }
      panel.style.setProperty(INSET_VAR, `${Math.ceil(reserved)}px`)
      panel.setAttribute(RESERVE_ATTR, 'true')
    }

    const unsubscribe = subscribePinnedSummaryLeft(apply)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
    observer?.observe(panel)
    window.addEventListener('resize', apply)

    return () => {
      unsubscribe()
      observer?.disconnect()
      window.removeEventListener('resize', apply)
      clear()
    }
  }, [enabled, panelRef])
}
