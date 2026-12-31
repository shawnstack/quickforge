import { useEffect, useMemo, useState } from 'react'
import {
  createMascotInteractController,
  type MascotAmbient,
  type MascotInteract,
  type MascotInteractHandlers,
  type MascotInteractMode,
} from './mascot-interactions'

/**
 * 把互动控制器接进 React：返回当前互动值、当前张望值和挂在主体上的指针事件。
 *
 * `enabled` / `ambientEnabled` 由调用方按「interactive && 开启动画 && 状态允许」
 * 算好传入；状态切到不允许时，已挂上的互动会在下一个 tick 清掉——
 * 开关放在定时器回调里，不在 effect 体内同步 setState（与 useMascotState 同一约定）。
 */
export function useMascotInteractions(
  enabled: boolean,
  ambientEnabled = false,
  mode: MascotInteractMode = 'default',
): {
  interact: MascotInteract | null
  ambient: MascotAmbient
  handlers: MascotInteractHandlers
} {
  const [interact, setInteract] = useState<MascotInteract | null>(null)
  const [ambient, setAmbient] = useState<MascotAmbient>(null)
  const [controller] = useState(() => createMascotInteractController(setInteract, { setAmbient, mode }))
  const handlers = useMemo<MascotInteractHandlers>(
    () => ({
      onPointerEnter: controller.onPointerEnter,
      onPointerLeave: controller.onPointerLeave,
      onPointerDown: controller.onPointerDown,
    }),
    [controller],
  )

  useEffect(() => {
    controller.setEnabled(enabled)
    controller.setAmbientEnabled(ambientEnabled)
    const syncMode = window.setTimeout(() => controller.setMode(mode), 0)
    if (enabled || ambientEnabled) {
      return () => window.clearTimeout(syncMode)
    }
    const stop = window.setTimeout(() => controller.reset(), 0)
    return () => {
      window.clearTimeout(syncMode)
      window.clearTimeout(stop)
    }
  }, [enabled, ambientEnabled, mode, controller])

  useEffect(() => () => controller.dispose(), [controller])

  return { interact, ambient, handlers }
}
