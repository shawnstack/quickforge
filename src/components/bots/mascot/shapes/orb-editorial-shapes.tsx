import type { ReactElement } from 'react'
import type { MascotInteractHandlers } from '../mascot-interactions'
import type { MascotShapeDefIds } from '../mascot-geometry'
import { renderEditorialFace } from './editorial-face'

export type OrbOrEditorialShapeId = 'orb_aura' | 'orb_astrolabe' | 'orb_enso' | 'ed_sora' | 'ed_quill'

const ED_SORA_CLOAK =
  'M 33 85 V 53 C 33 34 45 23 60 23 C 75 23 87 34 87 53 V 85 Q 80 80 73 85 Q 66.5 90 60 85 Q 53.5 80 47 85 Q 40 90 33 85 Z'

export function renderOrbDefs(
  shape: OrbOrEditorialShapeId,
  ids: MascotShapeDefIds,
  compact: boolean,
): ReactElement | null {
  if (shape === 'orb_aura') {
    const r = compact ? 37 : 34
    return (
      <defs>
        <clipPath id={ids.clipId}>
          <circle cx={60} cy={60} r={r} />
        </clipPath>
        <radialGradient id={ids.baseId} cx="36%" cy="30%" r="72%">
          <stop offset="0%" stopColor="var(--qf-m-orb-base-0)" />
          <stop offset="68%" stopColor="var(--qf-m-orb-base-1)" />
          <stop offset="100%" stopColor="var(--qf-m-orb-base-2)" />
        </radialGradient>
        <radialGradient id={ids.g1Id} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--qf-m-a)" stopOpacity="var(--qf-m-orb-g1-op)" />
          <stop offset="62%" stopColor="var(--qf-m-a)" stopOpacity={0.34} />
          <stop offset="100%" stopColor="var(--qf-m-a)" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={ids.g2Id} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--qf-m-b)" stopOpacity="var(--qf-m-orb-g2-op)" />
          <stop offset="60%" stopColor="var(--qf-m-b)" stopOpacity={0.28} />
          <stop offset="100%" stopColor="var(--qf-m-b)" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={ids.g3Id} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--qf-m-c)" stopOpacity="var(--qf-m-orb-g3-op)" />
          <stop offset="65%" stopColor="var(--qf-m-c)" stopOpacity={0.22} />
          <stop offset="100%" stopColor="var(--qf-m-c)" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={ids.specId} cx="45%" cy="42%" r="55%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="var(--qf-m-orb-spec-op)" />
          <stop offset="52%" stopColor="#FFFFFF" stopOpacity={0.16} />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
        </radialGradient>
        {!compact ? (
          <filter id={ids.blurId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={4.2} />
          </filter>
        ) : null}
      </defs>
    )
  }

  if (shape === 'orb_astrolabe') {
    return (
      <defs>
        <radialGradient id={ids.coreId} cx="36%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="44%" stopColor="var(--qf-m-a)" />
          <stop offset="100%" stopColor="var(--qf-m-b)" />
        </radialGradient>
      </defs>
    )
  }

  return null
}

/** 光核系列 3 款与纸面轻灵 2 款纯 SVG 精雕造型。 */
export function renderOrbOrEditorialShape(
  shape: OrbOrEditorialShapeId,
  ids: MascotShapeDefIds,
  compact: boolean,
  ballHandlers: Partial<MascotInteractHandlers>,
): ReactElement {
  const sw = compact ? 3.1 : 2.05

  if (shape === 'orb_aura') {
    const r = compact ? 37 : 34
    return (
      <>
        <g className="qf-mascot__orb-surface" clipPath={`url(#${ids.clipId})`} pointerEvents="none">
          <circle cx={60} cy={60} r={r} fill={`url(#${ids.baseId})`} />
          <g className="qf-mascot__gaze" filter={!compact ? `url(#${ids.blurId})` : undefined}>
            <g className="qf-mascot__gaze-track qf-mascot__aura-blobs">
              <g className="qf-mascot__aura-b1">
                <ellipse cx={47} cy={49} rx={27} ry={23} fill={`url(#${ids.g1Id})`} />
              </g>
              <g className="qf-mascot__aura-b2">
                <ellipse cx={73} cy={67} rx={26} ry={22} fill={`url(#${ids.g2Id})`} />
              </g>
              <g className="qf-mascot__aura-b3">
                <circle cx={58} cy={74} r={23} fill={`url(#${ids.g3Id})`} />
              </g>
            </g>
          </g>
          <g className="qf-mascot__gaze">
            <g className="qf-mascot__gaze-track">
              <circle cx={52} cy={50} r={r * 0.56} fill={`url(#${ids.specId})`} />
            </g>
          </g>
          {!compact ? (
            <>
              <path d="M 38 44 A 28 28 0 0 1 67 32" fill="none" stroke="#FFFFFF" strokeWidth={1.8} strokeLinecap="round" opacity="var(--qf-m-orb-arc-op)" />
              <path d="M 46 86 A 29 29 0 0 0 80 76" fill="none" stroke="var(--qf-m-a)" strokeWidth={1.5} strokeLinecap="round" opacity={0.34} />
            </>
          ) : null}
        </g>
        <circle className="qf-mascot__ball" cx={60} cy={60} r={r} fill="transparent" stroke="var(--qf-m-orb-border)" strokeWidth={compact ? 1.8 : 1.15} {...ballHandlers} />
        {!compact ? (
          <circle className="qf-mascot__orb-beacon" cx={60} cy={60} r={4.2} fill="#FFFFFF" pointerEvents="none" />
        ) : null}
      </>
    )
  }

  if (shape === 'orb_astrolabe') {
    const rSw = compact ? 2.4 : 1.25
    return (
      <>
        <circle className="qf-mascot__ball" cx={60} cy={60} r={40} fill="transparent" {...ballHandlers} />
        <circle className="qf-mascot__orb-slow" cx={60} cy={60} r={40} fill="none" stroke="var(--qf-m-orb-ring)" strokeWidth={compact ? 2.0 : 1.05} strokeDasharray={compact ? '5 7' : '2 6'} pointerEvents="none" />
        <g className="qf-mascot__orb-cw" pointerEvents="none">
          <ellipse cx={60} cy={60} rx={34.5} ry={14.5} transform="rotate(-28 60 60)" fill="none" stroke="var(--qf-m-stroke)" strokeWidth={rSw} opacity={0.78} />
          <circle cx={90} cy={44} r={compact ? 4.2 : 3.2} fill="var(--qf-m-a)" />
        </g>
        <g className="qf-mascot__orb-ccw" pointerEvents="none">
          <ellipse cx={60} cy={60} rx={34.5} ry={14.5} transform="rotate(34 60 60)" fill="none" stroke="var(--qf-m-orb-ring)" strokeWidth={rSw} />
          <circle cx={32} cy={40.5} r={compact ? 3.4 : 2.3} fill="var(--qf-m-ink)" opacity={0.72} />
        </g>
        <g className="qf-mascot__gaze" pointerEvents="none">
          <g className="qf-mascot__gaze-track">
            <circle className="qf-mascot__orb-core" cx={60} cy={60} r={compact ? 13 : 10.5} fill={`url(#${ids.coreId})`} />
            {!compact ? <circle cx={56.8} cy={56.5} r={2.8} fill="#FFFFFF" opacity={0.85} /> : null}
          </g>
        </g>
      </>
    )
  }

  if (shape === 'orb_enso') {
    return (
      <>
        <circle className="qf-mascot__ball" cx={60} cy={60} r={36} fill="transparent" {...ballHandlers} />
        <circle cx={63.5} cy={62.5} r={compact ? 31 : 29} fill="var(--qf-m-tint)" pointerEvents="none" />
        <g className="qf-mascot__orb-slow" pointerEvents="none">
          <path d="M 60 27 A 33 33 0 1 1 31.5 43.5" fill="none" stroke="var(--qf-m-ink)" strokeWidth={compact ? 3.1 : 1.9} strokeLinecap="round" />
        </g>
        <g className="qf-mascot__orb-ccw" pointerEvents="none">
          <ellipse cx={59} cy={61} rx={25} ry={27} transform="rotate(-18 60 60)" fill="none" stroke="var(--qf-m-stroke)" strokeWidth={compact ? 1.8 : 1.15} opacity={0.8} />
          <circle cx={82} cy={52} r={compact ? 4.4 : 3.4} fill="var(--qf-m-stroke)" />
        </g>
        <g className="qf-mascot__gaze" pointerEvents="none">
          <g className="qf-mascot__gaze-track">
            <circle className="qf-mascot__enso-core" cx={60} cy={60} r={compact ? 6.2 : 4.8} fill="var(--qf-m-enso-core)" />
          </g>
        </g>
      </>
    )
  }

  if (shape === 'ed_sora') {
    return (
      <>
        <path d={ED_SORA_CLOAK} transform="translate(4.2 3.2)" fill="var(--qf-m-tint)" pointerEvents="none" />
        <path className="qf-mascot__ball" d={ED_SORA_CLOAK} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" {...ballHandlers} />
        {!compact ? (
          <path d="M 42 75 C 42 69 44 66 47 65" fill="none" stroke="var(--qf-m-line)" strokeWidth={1.35} strokeLinecap="round" opacity={0.35} pointerEvents="none" />
        ) : null}
        {renderEditorialFace({ cx: 60, cy: 52, spread: 9.5, sw, compact, showNose: false, showWhiskers: false })}
      </>
    )
  }

  return (
    <>
      <polygon points="60,20 95,52 78,88 60,76" fill="var(--qf-m-fill)" pointerEvents="none" />
      <polygon points="60,20 95,52 78,88 60,76" fill="var(--qf-m-tint)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
      <polygon points="60,20 25,52 42,88 60,76" fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
      <polygon points="42,88 60,76 78,88 60,95" fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
      <line x1={60} y1={20} x2={60} y2={76} stroke="var(--qf-m-line)" strokeWidth={1.3} opacity={0.45} pointerEvents="none" />
      <polygon className="qf-mascot__ball" points="60,20 95,52 78,88 60,95 42,88 25,52" fill="transparent" {...ballHandlers} />
      {renderEditorialFace({ cx: 60, cy: 54, spread: 10, sw, compact, showNose: false, showWhiskers: false })}
    </>
  )
}
