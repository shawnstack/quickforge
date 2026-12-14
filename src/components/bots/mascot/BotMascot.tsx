import { useId, useMemo, useRef, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import {
  MASCOT_ARC,
  MASCOT_BODY_SHAPE,
  MASCOT_DEFAULT,
  MASCOT_EYE_SHAPE,
  MASCOT_QUALITY,
  MASCOT_VIEW_BOX,
  deriveMascotColors,
  isMascotCatAccessory,
  isMascotDeskbotAccessory,
  isMascotShape,
  isMascotTopper,
  type MascotCatAccessoryId,
  type MascotDeskbotAccessoryId,
  type MascotShapeId,
  type MascotStateId,
  type MascotTopperId,
} from './mascot-geometry'
import {
  MASCOT_INTERACTIVE_STATES,
  MASCOT_LOOK_STATES,
  type MascotInteractHandlers,
} from './mascot-interactions'
import { renderMascotExtraDefs, renderMascotExtraShape } from './mascot-shapes'
import { renderMascotAirSymbols, renderMascotBodySymbols } from './mascot-symbols'
import { resolveMascotBodyTone } from './mascot-state'
import { useMascotGazeFollow } from './use-mascot-gaze-follow'
import { useMascotInteractions } from './use-mascot-interactions'
import './mascot-anim.css'
import './mascot-stroll.css'

export type BotMascotLook = {
  shape?: MascotShapeId
  topper?: MascotTopperId
  catAccessory?: MascotCatAccessoryId
  deskbotAccessory?: MascotDeskbotAccessoryId
  body: string
  eye: string
  animated: boolean
  showOnComposer?: boolean
}

const DEFAULT_LOOK: Required<
  Pick<BotMascotLook, 'shape' | 'topper' | 'catAccessory' | 'deskbotAccessory' | 'body' | 'eye' | 'animated'>
> = {
  shape: MASCOT_DEFAULT.shape,
  topper: MASCOT_DEFAULT.topper,
  catAccessory: MASCOT_DEFAULT.catAccessory,
  deskbotAccessory: MASCOT_DEFAULT.deskbotAccessory,
  body: MASCOT_DEFAULT.body,
  eye: MASCOT_DEFAULT.eye,
  animated: MASCOT_DEFAULT.animated,
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const Q = MASCOT_QUALITY

const SHADOW_RADII: Record<MascotShapeId, { rx: number; ry: number }> = {
  mochi: { rx: 112, ry: 18 },
  deskbot: { rx: 116, ry: 17 },
  cat: { rx: 116, ry: 18 },
  classic: { rx: 108, ry: 16 },
}

/**
 * bot 的多形态吉祥物：支持软团子（mochi）、桌面小机宠（deskbot）、极简小猫团（cat）与经典圆球（classic）。
 * 每个实例通过 useId 独立命名 SVG defs，避免同页隐藏某个实例时破坏其余实例的渐变与裁剪；
 * quietIdle 可在列表等高密度场景下让 idle 态保持静止，仅在有业务状态时动；
 * alert / waiting 态传入 onActionClick 时点击直达待处理项而不触发卖萌 poke。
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
    sheenId: `qf-mascot-sheen-${uid}`,
    shadeId: `qf-mascot-shade-${uid}`,
    rimId: `qf-mascot-rim-${uid}`,
    clipId: `qf-mascot-clip-${uid}`,
    shellId: `qf-mascot-shell-${uid}`,
    glassId: `qf-mascot-glass-${uid}`,
  }

  const shape: MascotShapeId = isMascotShape(look?.shape) ? look.shape : DEFAULT_LOOK.shape
  const topper: MascotTopperId = isMascotTopper(look?.topper) ? look.topper : DEFAULT_LOOK.topper
  const catAccessory: MascotCatAccessoryId = isMascotCatAccessory(look?.catAccessory)
    ? look.catAccessory
    : DEFAULT_LOOK.catAccessory
  const deskbotAccessory: MascotDeskbotAccessoryId = isMascotDeskbotAccessory(look?.deskbotAccessory)
    ? look.deskbotAccessory
    : DEFAULT_LOOK.deskbotAccessory
  const body = typeof look?.body === 'string' && HEX_COLOR_PATTERN.test(look.body) ? look.body : DEFAULT_LOOK.body
  const eye = typeof look?.eye === 'string' && HEX_COLOR_PATTERN.test(look.eye) ? look.eye : DEFAULT_LOOK.eye
  const animated = look?.animated ?? DEFAULT_LOOK.animated
  const motionOff = !animated || (Boolean(quietIdle) && state === 'idle')
  const isDefaultLook =
    body.toUpperCase() === DEFAULT_LOOK.body && eye.toUpperCase() === DEFAULT_LOOK.eye
  const bodyTone = isDefaultLook ? undefined : resolveMascotBodyTone(body)
  const derivedColors = isDefaultLook ? null : deriveMascotColors(body, eye)

  const centerX = MASCOT_BODY_SHAPE.cx
  const leftX = centerX - MASCOT_EYE_SHAPE.dx
  const rightX = centerX + MASCOT_EYE_SHAPE.dx
  const shadow = SHADOW_RADII[shape]

  const showSymbols = Boolean(interactive) && animated
  const actionClickable = Boolean(interactive && onActionClick && (state === 'alert' || state === 'waiting'))

  const { interact, ambient, handlers } = useMascotInteractions(
    Boolean(interactive) && animated && MASCOT_INTERACTIVE_STATES.includes(state),
    showSymbols && MASCOT_LOOK_STATES.includes(state),
  )

  useMascotGazeFollow(
    svgRef,
    Boolean(interactive && animated && state === 'idle' && !interact && !ambient),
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

  const style: CSSProperties | undefined = isDefaultLook
    ? undefined
    : ({
      '--qf-mascot-body': body,
      '--qf-mascot-eye': eye,
      '--qf-mascot-blush': derivedColors!.blush,
      '--qf-mascot-ear-inner': derivedColors!.earInner,
      '--qf-mascot-glow': derivedColors!.screenGlow,
      '--qf-mascot-catchlight': derivedColors!.catchlight,
      '--qf-mascot-catchlight-opacity': String(derivedColors!.catchlightOpacity),
    } as CSSProperties)

  const svg = (
    <svg
      ref={svgRef}
      className={cn(
        'qf-mascot',
        motionOff && 'qf-mascot--static',
        interactive && 'qf-mascot--interactive',
        className,
      )}
      data-shape={shape}
      data-topper={shape === 'mochi' ? topper : undefined}
      data-cat-accessory={shape === 'cat' ? catAccessory : undefined}
      data-deskbot-accessory={shape === 'deskbot' ? deskbotAccessory : undefined}
      data-state={state}
      data-look={isDefaultLook ? 'default' : undefined}
      data-body-tone={bodyTone}
      data-interact={interact ?? undefined}
      data-ambient={ambient ?? undefined}
      data-actionable={actionClickable ? 'true' : undefined}
      width={size}
      height={size}
      viewBox={`0 0 ${MASCOT_VIEW_BOX} ${MASCOT_VIEW_BOX}`}
      style={style}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {shape === 'classic' ? (
        <defs>
          <radialGradient id={defIds.sheenId} gradientUnits="userSpaceOnUse" cx={Q.sheen.cx} cy={Q.sheen.cy} r={Q.sheen.r}>
            <stop offset="0" stopColor="#fff" stopOpacity={0.3} />
            <stop offset="1" stopColor="#fff" stopOpacity={0} />
          </radialGradient>
          <radialGradient id={defIds.shadeId} gradientUnits="userSpaceOnUse" cx={256} cy={Q.shade.cy} r={Q.shade.r}>
            <stop offset="0.55" stopColor="#000" stopOpacity={0} />
            <stop offset="1" stopColor="#000" stopOpacity={0.17} />
          </radialGradient>
          <radialGradient id={defIds.rimId} gradientUnits="userSpaceOnUse" cx={256} cy={Q.rim.cy} r={Q.rim.r}>
            <stop offset="0" stopColor="#fff" stopOpacity={0.15} />
            <stop offset="1" stopColor="#fff" stopOpacity={0} />
          </radialGradient>
          <clipPath id={defIds.clipId}>
            <circle cx={MASCOT_BODY_SHAPE.cx} cy={MASCOT_BODY_SHAPE.cy} r={MASCOT_BODY_SHAPE.r} />
          </clipPath>
        </defs>
      ) : renderMascotExtraDefs(shape, defIds)}
      <ellipse className="qf-mascot__shadow" cx={256} cy={418} rx={shadow.rx} ry={shadow.ry} pointerEvents="none" />
      <g className="qf-mascot__body">
        <g className="qf-mascot__tilt">
          {shape === 'classic' ? (
            <>
              <circle
                className="qf-mascot__ball"
                cx={MASCOT_BODY_SHAPE.cx}
                cy={MASCOT_BODY_SHAPE.cy}
                r={MASCOT_BODY_SHAPE.r}
                fill="var(--qf-mascot-body)"
                {...ballHandlers}
              />
              <g className="qf-mascot__ovs" clipPath={`url(#${defIds.clipId})`} pointerEvents="none">
                <ellipse className="qf-mascot__ov qf-mascot__shade" cx={MASCOT_BODY_SHAPE.cx} cy={MASCOT_BODY_SHAPE.cy} rx={MASCOT_BODY_SHAPE.r} ry={MASCOT_BODY_SHAPE.r} fill={`url(#${defIds.shadeId})`} />
                <ellipse className="qf-mascot__ov qf-mascot__sheen" cx={MASCOT_BODY_SHAPE.cx} cy={MASCOT_BODY_SHAPE.cy} rx={MASCOT_BODY_SHAPE.r} ry={MASCOT_BODY_SHAPE.r} fill={`url(#${defIds.sheenId})`} />
                <ellipse className="qf-mascot__ov qf-mascot__rim" cx={MASCOT_BODY_SHAPE.cx} cy={MASCOT_BODY_SHAPE.cy} rx={MASCOT_BODY_SHAPE.r} ry={MASCOT_BODY_SHAPE.r} fill={`url(#${defIds.rimId})`} />
              </g>
              <circle
                className="qf-mascot__outline"
                cx={MASCOT_BODY_SHAPE.cx}
                cy={MASCOT_BODY_SHAPE.cy}
                r={MASCOT_BODY_SHAPE.r - 1.5}
                fill="none"
                pointerEvents="none"
              />
              <g className="qf-mascot__gaze" pointerEvents="none">
                <g className="qf-mascot__gaze-track">
                  {[
                    { side: 'l', x: leftX },
                    { side: 'r', x: rightX },
                  ].map(({ side, x }) => (
                    <g key={side} transform={`translate(${x} ${MASCOT_EYE_SHAPE.cy})`}>
                      <ellipse
                        className={`qf-mascot__part qf-mascot__eye qf-mascot__eye-${side}`}
                        rx={MASCOT_EYE_SHAPE.rx}
                        ry={MASCOT_EYE_SHAPE.ry}
                        fill="var(--qf-mascot-eye)"
                      />
                      <path
                        className={`qf-mascot__part qf-mascot__arc qf-mascot__arc-${side}`}
                        d={MASCOT_ARC.d}
                        fill="none"
                        stroke="var(--qf-mascot-eye)"
                        strokeWidth={MASCOT_ARC.width}
                        strokeLinecap="round"
                      />
                    </g>
                  ))}
                </g>
              </g>
            </>
          ) : renderMascotExtraShape(shape, { topper, catAccessory, deskbotAccessory }, defIds, ballHandlers)}
          {showSymbols && (
            renderMascotBodySymbols(shape)
          )}
        </g>
      </g>
      {showSymbols && (
        renderMascotAirSymbols(shape)
      )}
    </svg>
  )

  if (stroll === undefined) return svg

  return (
    <span
      className="qf-mascot-stroll"
      data-strolling={stroll && animated ? 'true' : 'false'}
      data-interacting={interact ? 'true' : undefined}
    >
      {svg}
    </span>
  )
}
