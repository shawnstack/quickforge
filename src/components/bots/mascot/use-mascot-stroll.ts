import { useEffect, useState } from 'react'

export const MASCOT_STROLL_DURATION_MS = 9_000

export const MASCOT_STROLL_GAP_MS = 45_000

export const MASCOT_STROLL_FIRST_DELAY_MS = 12_000

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * 空闲时「偶尔溜达一下」：隔 45 秒走一轮 9 秒，其余时间原地站着。
 *
 * 早先这里是常驻的 9 秒无限循环 —— bot 只要闲着就一直在左右晃，结果「一直在动」把
 * 真正有事的那些状态全淹没了（用户原话：「总是左右移动这个不是很好吧」）。
 * 现在默认安静，动一下才有信息量；`enabled` 转 false（有状态了、或退出 bot 模式）立刻站定。
 *
 * 定时器只在回调里 setState，不在 effect 体内同步 setState —— 这条状态纯装饰，不值得多渲染一次。
 */
export function useMascotStroll(enabled: boolean): boolean {
  const [strolling, setStrolling] = useState(false)

  useEffect(() => {
    if (!enabled || prefersReducedMotion()) {
      const stop = window.setTimeout(() => setStrolling(false), 0)
      return () => window.clearTimeout(stop)
    }

    let gapTimer: number | undefined
    let walkTimer: number | undefined

    const scheduleWalk = (delayMs: number) => {
      gapTimer = window.setTimeout(() => {
        setStrolling(true)
        walkTimer = window.setTimeout(() => {
          setStrolling(false)
          scheduleWalk(MASCOT_STROLL_GAP_MS)
        }, MASCOT_STROLL_DURATION_MS)
      }, delayMs)
    }

    scheduleWalk(MASCOT_STROLL_FIRST_DELAY_MS)

    return () => {
      if (gapTimer !== undefined) window.clearTimeout(gapTimer)
      if (walkTimer !== undefined) window.clearTimeout(walkTimer)
    }
  }, [enabled])

  return strolling
}
