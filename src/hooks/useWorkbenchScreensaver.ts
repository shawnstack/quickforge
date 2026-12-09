import { useEffect, useRef } from 'react'
import { useUIStore } from '@/stores/ui-store'
import { loadWorkbenchScreensaverSettings, screensaverDue, type ScreensaverStyle } from '@/lib/workbench-screensaver-settings'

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
        if (alive) timer = window.setTimeout(() => void attempt(), 1000)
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
    const onActivity = (event: Event) => {
      lastActivityRef.current = Date.now()
      const current = useUIStore.getState().workbenchScreensaverMode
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