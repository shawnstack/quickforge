import type { MascotStateId } from './mascot-geometry'

export const MASCOT_INTERACTIVE_STATES: readonly MascotStateId[] = ['idle', 'sleepy', 'walk']

export const MASCOT_LOOK_STATES: readonly MascotStateId[] = ['idle']

export type MascotInteract = 'hover' | 'hover-exit' | 'poke' | 'dizzy' | 'surprise'
export type MascotAmbient = 'look' | null

export const MASCOT_POKE_MS = 600
export const MASCOT_DIZZY_MS = 1500
export const MASCOT_HOVER_EXIT_MS = 320
export const MASCOT_DIZZY_WINDOW_MS = 1600
export const MASCOT_DIZZY_CLICKS = 5
export const MASCOT_SURPRISE_MS = 1200
export const MASCOT_SURPRISE_CLICKS = 3

export const MASCOT_LOOK_MS = 3300
export const MASCOT_LOOK_GAP_MIN_MS = 15000
export const MASCOT_LOOK_GAP_MAX_MS = 25000

export type MascotInteractHandlers = {
  onPointerEnter: () => void
  onPointerLeave: () => void
  onPointerDown: () => void
}

export type MascotInteractController = MascotInteractHandlers & {
  setEnabled: (enabled: boolean) => void
  setAmbientEnabled: (enabled: boolean) => void
  reset: () => void
  dispose: () => void
}

/**
 * schedule / cancel / now / random 都可注入，测试里用假时钟驱动；
 * 默认走 window.setTimeout、performance.now 与 Math.random。
 */
export function createMascotInteractController(
  setInteract: (value: MascotInteract | null) => void,
  opts: {
    setAmbient?: (value: MascotAmbient) => void
    schedule?: (handler: () => void, ms: number) => number
    cancel?: (handle: number) => void
    now?: () => number
    random?: () => number
    enabled?: boolean
    ambientEnabled?: boolean
  } = {},
): MascotInteractController {
  const schedule = opts.schedule ?? ((handler: () => void, ms: number) => window.setTimeout(handler, ms))
  const cancel = opts.cancel ?? ((handle: number) => window.clearTimeout(handle))
  const now = opts.now ?? (() => performance.now())
  const random = opts.random ?? Math.random
  const setAmbient = opts.setAmbient ?? (() => {})

  let enabled = opts.enabled ?? false
  let ambientEnabled = opts.ambientEnabled ?? false
  let acting: 'poke' | 'dizzy' | 'surprise' | null = null
  let hovering = false
  let clicks: number[] = []
  let endTimer: number | undefined
  let current: MascotInteract | null = null
  let looking = false
  let ambientTimer: number | undefined

  const apply = (value: MascotInteract | null) => {
    current = value
    setInteract(value)
  }
  const clearEndTimer = () => {
    if (endTimer !== undefined) {
      cancel(endTimer)
      endTimer = undefined
    }
  }
  const finishOneShot = () => {
    acting = null
    apply(hovering ? 'hover' : null)
  }

  // ---- 东张西望：随机间隔来一段，任何互动立即打断 ----
  const clearAmbientTimer = () => {
    if (ambientTimer !== undefined) {
      cancel(ambientTimer)
      ambientTimer = undefined
    }
  }
  const lookGap = () =>
    MASCOT_LOOK_GAP_MIN_MS + random() * (MASCOT_LOOK_GAP_MAX_MS - MASCOT_LOOK_GAP_MIN_MS)

  const scheduleLook = () => {
    if (ambientTimer !== undefined || looking) return
    ambientTimer = schedule(() => {
      ambientTimer = undefined
      if (!ambientEnabled || !enabled || acting || hovering || current !== null) {
        scheduleLook()
        return
      }
      looking = true
      setAmbient('look')
      ambientTimer = schedule(() => {
        looking = false
        ambientTimer = undefined
        setAmbient(null)
        scheduleLook()
      }, MASCOT_LOOK_MS)
    }, lookGap())
  }
  /** 打断张望并从新的间隔重新起算（悬停 / 点击 / 转晕都会调它）。 */
  const stopLook = () => {
    looking = false
    clearAmbientTimer()
    setAmbient(null)
    scheduleLook()
  }

  return {
    setEnabled(next: boolean) {
      enabled = next
    },

    setAmbientEnabled(next: boolean) {
      if (ambientEnabled === next) return
      ambientEnabled = next
      if (next) {
        scheduleLook()
        return
      }
      looking = false
      clearAmbientTimer()
      setAmbient(null)
    },

    reset() {
      hovering = false
      clicks = []
      acting = null
      looking = false
      clearEndTimer()
      clearAmbientTimer()
      apply(null)
      setAmbient(null)
      if (ambientEnabled) scheduleLook()
    },

    dispose() {
      clearEndTimer()
      clearAmbientTimer()
    },

    onPointerEnter() {
      if (!enabled) return
      if (looking) stopLook()
      hovering = true
      if (acting) return // 一次性动画播完会自己落到 hover
      clearEndTimer()
      apply('hover')
    },

    onPointerLeave() {
      if (!enabled) return
      hovering = false
      if (acting) return // 播完时 finishOneShot 会按 hovering 归位
      if (current === 'hover') {
        apply('hover-exit')
        clearEndTimer()
        endTimer = schedule(() => apply(null), MASCOT_HOVER_EXIT_MS)
      } else {
        apply(null)
      }
    },

    onPointerDown() {
      if (!enabled || acting === 'dizzy') return
      if (looking) stopLook()
      const t = now()
      clicks = clicks.filter((c) => t - c < MASCOT_DIZZY_WINDOW_MS)
      clicks.push(t)
      if (clicks.length >= MASCOT_DIZZY_CLICKS) {
        clicks = []
        clearEndTimer() // 转晕可以直接打断还没播完的 poke / surprise
        acting = 'dizzy'
        apply('dizzy')
        endTimer = schedule(finishOneShot, MASCOT_DIZZY_MS)
        return
      }
      if (acting) return // poke / surprise 播放中的点击只计数，攒够 3/5 下就升级
      if (clicks.length >= MASCOT_SURPRISE_CLICKS) {
        clearEndTimer()
        acting = 'surprise'
        apply('surprise')
        endTimer = schedule(finishOneShot, MASCOT_SURPRISE_MS)
        return
      }
      acting = 'poke'
      apply('poke')
      endTimer = schedule(finishOneShot, MASCOT_POKE_MS)
    },
  }
}
