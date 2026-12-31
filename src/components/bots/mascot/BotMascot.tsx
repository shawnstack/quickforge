import { useId, useMemo, useRef, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import {
  MASCOT_COMPACT_SIZE_THRESHOLD,
  MASCOT_DEFAULT,
  MASCOT_VIEW_BOX,
  deriveMascotAccentTokens,
  getMascotSeries,
  getMascotShapeMeta,
  isMascotCoat,
  resolveMascotShape,
  type MascotCoatId,
  type MascotShapeId,
  type MascotStateId,
} from './mascot-geometry'
import {
  MASCOT_INTERACTIVE_STATES,
  MASCOT_LOOK_STATES,
  type MascotInteractHandlers,
} from './mascot-interactions'
import { renderMascotDefs, renderMascotShape } from './mascot-shapes'
import { renderMascotAirSymbols } from './mascot-symbols'
import { useMascotGazeFollow } from './use-mascot-gaze-follow'
import { useMascotInteractions } from './use-mascot-interactions'
import './mascot-anim.css'
import './mascot-stroll.css'

export type BotMascotLook = {
  shape?: MascotShapeId | string
  coat?: MascotCoatId
  body: string
  eye?: string
  animated: boolean
  showOnComposer?: boolean
  /** 仅用于老数据迁移时辨识旧版垂耳猫。 */
  catAccessory?: string
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

/**
 * bot 的系列化纯 SVG 吉祥物：
 * - 猫猫系列（6 款不同姿态剪影）、光核系列（3 款无拟人纯 SVG 光核）、纸面轻灵（2 款杂志插画）；
 * - 尺寸 <= 28px 自动启用光学简化（compact LOD），收紧视窗至 ~82% 主体占比并加粗关键线宽；
 * - 每个实例用 useId 隔离 SVG defs，避免同页隐藏实例破坏渐变/裁剪；
 * - alert / waiting 态传入 onActionClick 时点击直达待处理项而不触发 poke。
 */
export function BotMascot({
  state = 'idle',
  size = 24,
  look,
  className,
  title,
  stroll,
  interactive,
  quietIdle,
  onActionClick,
}: {
  state?: MascotStateId
  size?: number
  look?: Partial<BotMascotLook>
  className?: string
  title?: string
  stroll?: boolean
  interactive?: boolean
  quietIdle?: boolean
  onActionClick?: () => void
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const svgRef = useRef<SVGSVGElement | null>(null)
  const defIds = {
    clipId: `qf-mascot-clip-${uid}`,
    maskId: `qf-mascot-mask-${uid}`,
    baseId: `qf-mascot-base-${uid}`,
    g1Id: `qf-mascot-g1-${uid}`,
    g2Id: `qf-mascot-g2-${uid}`,
    g3Id: `qf-mascot-g3-${uid}`,
    specId: `qf-mascot-spec-${uid}`,
    blurId: `qf-mascot-blur-${uid}`,
    coreId: `qf-mascot-core-${uid}`,
  }

  const shape: MascotShapeId = resolveMascotShape(look?.shape, look) ?? MASCOT_DEFAULT.shape
  const shapeMeta = getMascotShapeMeta(shape)
  const series = getMascotSeries(shape)
  const coat: MascotCoatId = isMascotCoat(look?.coat) ? look.coat : MASCOT_DEFAULT.coat
  const body = typeof look?.body === 'string' && HEX_COLOR_PATTERN.test(look.body) ? look.body : MASCOT_DEFAULT.body
  const animated = look?.animated ?? MASCOT_DEFAULT.animated
  const compact = size <= MASCOT_COMPACT_SIZE_THRESHOLD
  const motionOff = !animated || (Boolean(quietIdle) && state === 'idle')
  const accentTokens = useMemo(() => deriveMascotAccentTokens(body), [body])

  const showSymbols = Boolean(interactive) && animated && !compact && series !== 'orbs'
  const actionClickable = Boolean(interactive && onActionClick && (state === 'alert' || state === 'waiting'))

  const { interact, ambient, handlers } = useMascotInteractions(
    Boolean(interactive) && animated && MASCOT_INTERACTIVE_STATES.includes(state),
    showSymbols && MASCOT_LOOK_STATES.includes(state),
    series === 'cats' ? 'cat' : 'default',
  )

  useMascotGazeFollow(
    svgRef,
    Boolean(interactive && animated && !compact && state === 'idle' && !interact && !ambient),
  )

  const ballHandlers = useMemo<Partial<MascotInteractHandlers>>(() => {
    if (!interactive) return {}
    if (actionClickable && onActionClick) {
      return {
        onPointerDown: () => {
          onActionClick()
        },
      }
    }
    return handlers
  }, [actionClickable, handlers, interactive, onActionClick])

  const style = useMemo<CSSProperties>(() => ({
    '--qf-m-a': accentTokens.a,
    '--qf-m-b': accentTokens.b,
    '--qf-m-c': accentTokens.c,
    '--qf-m-stroke-l': accentTokens.strokeLight,
    '--qf-m-stroke-d': accentTokens.strokeDark,
    '--qf-m-tint-l': accentTokens.tintLight,
    '--qf-m-tint-d': accentTokens.tintDark,
    '--qf-m-tint2-l': accentTokens.tint2Light,
    '--qf-m-tint2-d': accentTokens.tint2Dark,
  } as CSSProperties), [accentTokens])

  const viewBox = compact ? shapeMeta.compactViewBox : `0 0 ${MASCOT_VIEW_BOX} ${MASCOT_VIEW_BOX}`
  const isOrb = series === 'orbs'

  const svg = (
    <svg
      ref={svgRef}
      className={cn(
        'qf-mascot',
        compact && 'qf-mascot--compact',
        motionOff && 'qf-mascot--static',
        interactive && 'qf-mascot--interactive',
        className,
      )}
      data-series={series}
      data-shape={shape}
      data-coat={series !== 'orbs' ? coat : undefined}
      data-stance={shapeMeta.stance}
      data-state={state}
      data-interact={interact ?? undefined}
      data-ambient={ambient ?? undefined}
      data-actionable={actionClickable ? 'true' : undefined}
      width={size}
      height={size}
      viewBox={viewBox}
      style={style}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {renderMascotDefs(shape, defIds, compact)}
      {isOrb && !compact ? (
        <circle className="qf-mascot__ripple" cx={60} cy={60} r={37} fill="none" stroke="var(--qf-m-a)" strokeWidth={1.5} pointerEvents="none" />
      ) : null}
      <g className={cn('qf-mascot__body', isOrb && 'qf-mascot__body--orb')}>
        <g className="qf-mascot__tilt">
          {renderMascotShape(shape, defIds, compact, ballHandlers)}
        </g>
      </g>
      {showSymbols ? renderMascotAirSymbols(shape) : null}
    </svg>
  )

  if (stroll === undefined) return svg

  return (
    <span
      className="qf-mascot-stroll"
      data-stance={shapeMeta.stance}
      data-strolling={stroll && animated ? 'true' : 'false'}
      data-interacting={interact ? 'true' : undefined}
    >
      {svg}
    </span>
  )
}
