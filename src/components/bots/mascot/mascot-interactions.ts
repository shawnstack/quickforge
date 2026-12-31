import type { MascotStateId } from './mascot-geometry'

export const MASCOT_INTERACTIVE_STATES: readonly MascotStateId[] = ['idle', 'sleepy', 'walk']

export const MASCOT_LOOK_STATES: readonly MascotStateId[] = ['idle']

export type MascotInteractMode = 'default' | 'cat'
export type MascotInteract =
  | 'hover'
  | 'hover-exit'
  | 'poke'
  | 'dizzy'
  | 'surprise'
  | 'hiss'
  | 'scratch'
  | 'sulking'
export type MascotAmbient = 'look' | null

export const MASCOT_POKE_MS = 600
export const MASCOT_DIZZY_MS = 1500
export const MASCOT_HOVER_EXIT_MS = 320
export const MASCOT_DIZZY_WINDOW_MS = 1600
export const MASCOT_DIZZY_CLICKS = 5
export const MASCOT_SURPRISE_MS = 1200
export const MASCOT_SURPRISE_CLICKS = 3

export const MASCOT_CAT_WINDOW_MS = 2800
export const MASCOT_CAT_HISS_CLICKS = 2
export const MASCOT_CAT_SCRATCH_CLICKS = 3
export const MASCOT_HISS_MS = 1050
export const MASCOT_SCRATCH_MS = 1150
export const MASCOT_SULKING_MS = 2400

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
  setMode: (mode: MascotInteractMode) => void
  reset: () => void
  dispose: () => void
}

/**
 * schedule / cancel / now / random 都可注入，测试里用假时钟驱动；
 * 默认走 window.setTimeout、performance.now 与 Math.random。
 *
 * 两种点击梯度：
 * - default（光核 / 纸面轻灵）：1 击 poke → 3 击 surprise → 5 击 dizzy（1.6s 窗口）；
 * - cat（猫猫系列）：1 击 poke → 2 击奶凶先哈气 hiss → 3 击小山竹猫猫拳 scratch → 2.4s 傲娇闷气 sulking（期间再戳立刻反手再挠）。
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
    mode?: MascotInteractMode
  } = {},
): MascotInteractController {
  const schedule = opts.schedule ?? ((handler: () => void, ms: number) => window.setTimeout(handler, ms))
  const cancel = opts.cancel ?? ((handle: number) => window.clearTimeout(handle))
  const now = opts.now ?? (() => performance.now())
  const random = opts.random ?? Math.random
  const setAmbient = opts.setAmbient ?? (() => {})

  let enabled = opts.enabled ?? false
  let ambientEnabled = opts.ambientEnabled ?? false
  let mode: MascotInteractMode = opts.mode ?? 'default'
  let acting: 'poke' | 'dizzy' | 'surprise' | 'hiss' | 'scratch' | 'sulking' | null = null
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
  const triggerCatScratch = () => {
    clicks = []
    clearEndTimer()
    acting = 'scratch'
    apply('scratch')
    endTimer = schedule(() => {
      acting = 'sulking'
      apply('sulking')
      endTimer = schedule(finishOneShot, MASCOT_SULKING_MS)
    }, MASCOT_SCRATCH_MS)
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
  /** 打断张望并从新的间隔重新起算（悬停 / 点击 / 转晕 / 哈气挠人都会调它）。 */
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

    setMode(next: MascotInteractMode) {
      if (mode === next) return
      mode = next
      clicks = []
      if (acting === 'hiss' || acting === 'scratch' || acting === 'sulking' || acting === 'dizzy' || acting === 'surprise') {
        clearEndTimer()
        finishOneShot()
      }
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
      if (acting) return // 一次性动画或闷气冷却播完会自己落到 hover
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
      if (!enabled) return
      if (looking) stopLook()

      if (mode === 'cat') {
        if (acting === 'scratch') return
        if (acting === 'sulking') {
          triggerCatScratch()
          return
        }
        const t = now()
        clicks = clicks.filter((c) => t - c < MASCOT_CAT_WINDOW_MS)
        clicks.push(t)
        if (clicks.length >= MASCOT_CAT_SCRATCH_CLICKS) {
          triggerCatScratch()
          return
        }
        if (clicks.length >= MASCOT_CAT_HISS_CLICKS) {
          clearEndTimer()
          acting = 'hiss'
          apply('hiss')
          endTimer = schedule(finishOneShot, MASCOT_HISS_MS)
          return
        }
        clearEndTimer()
        acting = 'poke'
        apply('poke')
        endTimer = schedule(finishOneShot, MASCOT_POKE_MS)
        return
      }

      if (acting === 'dizzy') return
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
