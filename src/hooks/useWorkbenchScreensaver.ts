import { useEffect, useRef } from 'react'
import { useUIStore } from '@/stores/ui-store'
import {
  getWorkbenchScreensaverWriteSeq,
  loadWorkbenchScreensaverSettings,
  screensaverDue,
  type ScreensaverStyle,
} from '@/lib/workbench-screensaver-settings'

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const
const PASSIVE_ACTIVITY_EVENTS = new Set<string>(['pointermove', 'wheel'])
const SCREENSAVER_EXIT_EVENTS = new Set<string>(['pointerdown', 'keydown', 'touchstart'])
const POINTER_SWALLOW_EVENTS = new Set<string>(['pointerdown', 'touchstart'])
const CHECK_INTERVAL_MS = 5_000
const CLICK_SWALLOW_MS = 400

/** 无操作到点后接管全屏的形态：由「待机画面」设置决定是工作台待机还是经典屏保。 */
export function idleScreenMode(style: ScreensaverStyle): 'idle' | 'screensaver' {
  return style === 'screensaver' ? 'screensaver' : 'idle'
}

/** 拦截退出经典屏保或预览的那次输入，避免穿透到底层聊天界面误触发按钮或快捷键。 */
function consumeEvent(event: Event): void {
  if (typeof event.preventDefault === 'function') event.preventDefault()
  if (typeof event.stopPropagation === 'function') event.stopPropagation()
}

export function useWorkbenchScreensaver(): void {
  const enabled = useUIStore((s) => s.workbenchScreensaver.enabled)
  const idleMinutes = useUIStore((s) => s.workbenchScreensaver.idleMinutes)
  const mode = useUIStore((s) => s.workbenchScreensaverMode)
  const setWorkbenchOpen = useUIStore((s) => s.setWorkbenchOpen)
  const setWorkbenchScreensaver = useUIStore((s) => s.setWorkbenchScreensaver)
  const enterWorkbenchScreensaver = useUIStore((s) => s.enterWorkbenchScreensaver)
  const lastActivityRef = useRef(0)
  const swallowClickUntilRef = useRef(0)

  useEffect(() => {
    let alive = true
    let timer = 0
    const writeSeqAtMount = getWorkbenchScreensaverWriteSeq()
    const attempt = async () => {
      try {
        const value = await loadWorkbenchScreensaverSettings()
        if (!alive || writeSeqAtMount !== getWorkbenchScreensaverWriteSeq()) return
        setWorkbenchScreensaver(value)
      } catch {
        if (alive && writeSeqAtMount === getWorkbenchScreensaverWriteSeq()) {
          timer = window.setTimeout(() => void attempt(), 1000)
        }
      }
    }
    void attempt()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [setWorkbenchScreensaver])

  useEffect(() => {
    const current = useUIStore.getState().workbenchScreensaverMode
    if (!enabled && (current === 'idle' || current === 'screensaver')) setWorkbenchOpen(false)
  }, [enabled, setWorkbenchOpen])

  useEffect(() => {
    lastActivityRef.current = Date.now()
    const scheduleWake = () => {
      queueMicrotask(() => {
        const state = useUIStore.getState()
        if (state.workbenchScreensaverMode === 'idle') state.wakeWorkbenchScreensaver()
      })
    }
    const onActivity = (event: Event) => {
      lastActivityRef.current = Date.now()
      const current = useUIStore.getState().workbenchScreensaverMode
      if (current === 'screensaver' || current === 'preview') {
        if (!SCREENSAVER_EXIT_EVENTS.has(event.type)) return
        consumeEvent(event)
        if (POINTER_SWALLOW_EVENTS.has(event.type)) {
          swallowClickUntilRef.current = Date.now() + CLICK_SWALLOW_MS
        }
        setWorkbenchOpen(false)
        return
      }
      if (current === 'idle' && (event.type === 'keydown' || event.type === 'wheel')) {
        scheduleWake()
      }
    }
    const onClick = (event: Event) => {
      if (Date.now() <= swallowClickUntilRef.current) {
        swallowClickUntilRef.current = 0
        consumeEvent(event)
        return
      }
      if (useUIStore.getState().workbenchScreensaverMode === 'idle') {
        scheduleWake()
      }
    }
    const onTouchEnd = () => {
      if (useUIStore.getState().workbenchScreensaverMode === 'idle') {
        scheduleWake()
      }
    }
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, {
        capture: true,
        passive: PASSIVE_ACTIVITY_EVENTS.has(event),
      })
    }
    window.addEventListener('click', onClick, { capture: true })
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true })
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
      window.removeEventListener('click', onClick, { capture: true })
      window.removeEventListener('touchend', onTouchEnd, { capture: true })
      window.clearInterval(timer)
    }
  }, [enabled, idleMinutes, mode, setWorkbenchOpen, enterWorkbenchScreensaver])
}