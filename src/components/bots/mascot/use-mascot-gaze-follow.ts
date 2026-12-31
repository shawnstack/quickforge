import { useEffect, type RefObject } from 'react'

export const MASCOT_GAZE_MAX_X = 3.4
export const MASCOT_GAZE_MAX_Y = 2.4
const MASCOT_GAZE_MIN_RADIUS = 160

export type MascotGazeRect = {
  left: number
  top: number
  width: number
  height: number
}

export type MascotGazePoint = {
  x: number
  y: number
}

/** 按光标相对宠物中心的方向与距离做软饱和偏移计算（512 viewBox 坐标系）。 */
export function computeMascotGazeOffset(
  cursor: MascotGazePoint,
  rect: MascotGazeRect,
): MascotGazePoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 }
  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  const dx = cursor.x - centerX
  const dy = cursor.y - centerY
  const distance = Math.hypot(dx, dy)
  if (!Number.isFinite(distance) || distance === 0) return { x: 0, y: 0 }
  const radius = Math.max(rect.width * 2.2, MASCOT_GAZE_MIN_RADIUS)
  const strength = distance / (distance + radius)
  const ux = dx / distance
  const uy = dy / distance
  const x = Math.max(-MASCOT_GAZE_MAX_X, Math.min(MASCOT_GAZE_MAX_X, ux * strength * MASCOT_GAZE_MAX_X))
  const y = Math.max(-MASCOT_GAZE_MAX_Y, Math.min(MASCOT_GAZE_MAX_Y, uy * strength * MASCOT_GAZE_MAX_Y))
  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
  }
}

function setSvgGazeVars(svg: SVGSVGElement | null, x: number, y: number): void {
  if (!svg) return
  svg.style.setProperty('--qf-mascot-look-x', `${x}px`)
  svg.style.setProperty('--qf-mascot-look-y', `${y}px`)
}

/** 仅在空闲交互态轻追鼠标，用 CSS 变量驱动独立包裹层避免与张望动画冲突。 */
export function useMascotGazeFollow(
  svgRef: RefObject<SVGSVGElement | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const svg = svgRef.current
    if (!enabled || typeof window === 'undefined') {
      setSvgGazeVars(svg, 0, 0)
      return
    }
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    if (reducedMotion) {
      setSvgGazeVars(svg, 0, 0)
      return
    }

    let rafId: number | null = null
    let lastPoint: MascotGazePoint | null = null

    const flush = () => {
      rafId = null
      const target = svgRef.current
      if (!target || !lastPoint) return
      const rect = target.getBoundingClientRect()
      const offset = computeMascotGazeOffset(lastPoint, rect)
      setSvgGazeVars(target, offset.x, offset.y)
    }

    const onPointerMove = (event: PointerEvent) => {
      lastPoint = { x: event.clientX, y: event.clientY }
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(flush)
    }

    const reset = () => {
      lastPoint = null
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      setSvgGazeVars(svgRef.current, 0, 0)
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('mouseleave', reset)
    window.addEventListener('blur', reset)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('mouseleave', reset)
      window.removeEventListener('blur', reset)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      setSvgGazeVars(svg, 0, 0)
    }
  }, [svgRef, enabled])
}
