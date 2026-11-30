import { useEffect, useRef } from 'react'
import { useUIStore } from '@/stores/ui-store'
import { loadWorkbenchScreensaverSettings, screensaverDue, type ScreensaverStyle } from '@/lib/workbench-screensaver-settings'

/**
 * 空闲接管屏幕的引擎：设置开启后，页面无操作达到配置时长（默认 10 分钟），
 * 按「待机画面」设置让工作台待机形态或经典屏保画面自动接管全屏；期间任意操作立即退出。
 * 手动打开的工作台不受活动影响，也不会自己变成待机。
 * 设置页发起的预览走同一条路，只被点击/按键/滚轮关掉——鼠标划过要能继续看效果。
 */

// 不监听 scroll：流式输出与自动滚动也会派发 scroll，会把「无人操作」永远判成有人在。
// 用户真的滚动时，wheel / touchstart / pointerdown / keydown 已经覆盖。
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const
const PREVIEW_EXIT_EVENTS = new Set<string>(['pointerdown', 'keydown', 'wheel', 'touchstart'])
const CHECK_INTERVAL_MS = 5_000

/** 无操作到点后接管全屏的形态：由「待机画面」设置决定是工作台待机还是经典屏保。 */
export function idleScreenMode(style: ScreensaverStyle): 'idle' | 'screensaver' {
  return style === 'screensaver' ? 'screensaver' : 'idle'
}

export function useWorkbenchScreensaver(): void {
  const enabled = useUIStore((s) => s.workbenchScreensaver.enabled)
  const idleMinutes = useUIStore((s) => s.workbenchScreensaver.idleMinutes)
  const mode = useUIStore((s) => s.workbenchScreensaverMode)
  const setWorkbenchOpen = useUIStore((s) => s.setWorkbenchOpen)
  const setWorkbenchScreensaver = useUIStore((s) => s.setWorkbenchScreensaver)
  const enterWorkbenchScreensaver = useUIStore((s) => s.enterWorkbenchScreensaver)
  const lastActivityRef = useRef(0)

  useEffect(() => {
    let alive = true
    let timer = 0
    const attempt = async () => {
      try {
        const value = await loadWorkbenchScreensaverSettings()
        if (alive) setWorkbenchScreensaver(value)
      } catch {
        // AppStorage 由 pi-chat 异步装配；未就绪时重试，避免屏保设置读不到。
        if (alive) timer = window.setTimeout(() => void attempt(), 1000)
      }
    }
    void attempt()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [setWorkbenchScreensaver])

  // 设置里关掉开关时，如果到点画面正好在全屏上，一并退出（预览是用户主动点的，不动）。
  useEffect(() => {
    const current = useUIStore.getState().workbenchScreensaverMode
    if (!enabled && (current === 'idle' || current === 'screensaver')) setWorkbenchOpen(false)
  }, [enabled, setWorkbenchOpen])

  useEffect(() => {
    lastActivityRef.current = Date.now()
    const onActivity = (event: Event) => {
      lastActivityRef.current = Date.now()
      const current = useUIStore.getState().workbenchScreensaverMode
      // 到点自动接管的两种画面都是「碰一下就退出」，与屏保习惯一致；预览只认点击/按键/滚轮。
      if (current === 'idle' || current === 'screensaver') {
        setWorkbenchOpen(false)
        return
      }
      if (current === 'preview' && PREVIEW_EXIT_EVENTS.has(event.type)) setWorkbenchOpen(false)
    }
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { capture: true, passive: true })
    }
    const timer = window.setInterval(() => {
      const state = useUIStore.getState()
      const settings = state.workbenchScreensaver
      if (screensaverDue(lastActivityRef.current, Date.now(), settings.enabled, state.workbenchOpen, settings.idleMinutes)) {
        lastActivityRef.current = Date.now()
        enterWorkbenchScreensaver(idleScreenMode(settings.style))
      }
    }, CHECK_INTERVAL_MS)
    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity, { capture: true })
      }
      window.clearInterval(timer)
    }
  }, [enabled, idleMinutes, mode, setWorkbenchOpen, enterWorkbenchScreensaver])
}