import type { ReactElement } from 'react'
import type { MascotInteractHandlers } from '../mascot-interactions'
import type { MascotShapeDefIds } from '../mascot-geometry'
import { renderEditorialFace } from './editorial-face'

export type CatShapeId = 'cat_kuro' | 'cat_fold' | 'cat_calico' | 'cat_siam' | 'cat_loaf' | 'cat_peek'

const CAT_KURO_BODY =
  'M 33 88 C 32 67 34 45 39 30 C 41 25 47 32 51 36 C 56 35 64 35 69 36 C 73 32 79 25 81 30 C 86 45 88 67 87 88 C 87 93 78 95 60 95 C 42 95 33 93 33 88 Z'
const CAT_FOLD_BODY =
  'M 26 71 C 26 48 40 36 60 36 C 80 36 94 48 94 71 C 94 89 81 95 60 95 C 39 95 26 89 26 71 Z'
const CAT_FOLD_EAR_L = 'M 38 42 C 26 39 20 48 25 58 C 29 56 34 52 38 46 Z'
const CAT_FOLD_EAR_R = 'M 82 42 C 94 39 100 48 95 58 C 91 56 86 52 82 46 Z'
const CAT_CALICO_BODY =
  'M 32 88 C 31 67 34 45 39 30 C 41 25 48 32 52 36 C 56 35 64 35 68 36 C 72 32 79 25 81 30 C 86 45 89 67 88 88 C 88 93 78 95 60 95 C 42 95 32 93 32 88 Z'
const CAT_SIAM_BODY =
  'M 38 92 C 39 75 41 64 38 52 C 35 40 34 25 38 19 C 41 15 50 28 54 34 C 57 33.5 63 33.5 66 34 C 70 28 79 15 82 19 C 86 25 85 40 82 52 C 79 64 81 75 82 92 C 82 95 73 96 60 96 C 47 96 38 95 38 92 Z'
const CAT_LOAF_BODY =
  'M 22 86 C 21 67 24 55 28 45 C 30 40 36 46 39 49 C 43 48 48 48 52 49 C 55 46 61 40 63 45 C 66 51 67 54 72 55 C 88 57 98 68 97 86 C 97 92 86 95 60 95 C 34 95 22 92 22 86 Z'
const CAT_PEEK_HEAD =
  'M 29 91 C 28 74 31 54 37 38 C 39 33 46 40 50 45 C 55 43.8 65 43.8 70 45 C 74 40 81 33 83 38 C 89 54 92 74 91 91 Z'
const CUTE_PAW_PATH =
  'M 85 83 C 85 76 83.5 69 81 65.2 C 80.5 61.2 76.5 59.2 73.2 60.8 C 71.4 58.2 66.6 58.2 64.8 61.4 C 61.2 60.8 58.4 64.0 59.8 67.8 C 58.8 71.2 61.2 75.8 65.6 77.6 C 69.2 79.2 71.8 82.0 73.2 86 Z'

/** 胖乎乎三瓣「小山竹猫掌」：仅在非 compact 且触发猫猫拳（scratch）时显现。 */
function renderCuteCatPaw(sw: number, compact: boolean): ReactElement | null {
  if (compact) return null
  return (
    <g className="qf-mascot__cute-paw" pointerEvents="none">
      {/* 3 枚极短圆润赤陶小奶尖 */}
      <path d="M 60.4 64.6 Q 57.6 62.0 55.6 63.4 Q 58.0 65.0 59.8 66.4 Z" fill="var(--qf-m-claw)" />
      <path d="M 66.4 59.4 Q 64.6 55.6 62.3 56.6 Q 64.2 58.8 65.5 60.6 Z" fill="var(--qf-m-claw)" />
      <path d="M 74.0 59.6 Q 73.8 55.6 71.4 55.8 Q 72.4 58.4 72.7 60.6 Z" fill="var(--qf-m-claw)" />
      <path
        d={CUTE_PAW_PATH}
        fill="var(--qf-m-fill)"
        stroke="var(--qf-m-line)"
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 65.0 61.6 Q 66.2 63.4 66.8 64.6 M 73.0 61.0 Q 72.8 63.0 72.6 64.4"
        fill="none"
        stroke="var(--qf-m-line)"
        strokeWidth={1.25}
        strokeLinecap="round"
        opacity={0.48}
      />
      <ellipse cx={72.4} cy={72.8} rx={4.4} ry={3.3} fill="var(--qf-m-pad)" />
      <circle cx={64.0} cy={67.2} r={2.1} fill="var(--qf-m-pad)" />
      <circle cx={69.1} cy={63.6} r={2.1} fill="var(--qf-m-pad)" />
      <circle cx={75.6} cy={64.4} r={2.0} fill="var(--qf-m-pad)" />
    </g>
  )
}

export function renderCatDefs(shape: CatShapeId, ids: MascotShapeDefIds): ReactElement | null {
  if (shape === 'cat_calico') {
    return (
      <defs>
        <clipPath id={ids.clipId}>
          <path d={CAT_CALICO_BODY} />
        </clipPath>
      </defs>
    )
  }
  if (shape === 'cat_siam') {
    return (
      <defs>
        <clipPath id={ids.clipId}>
          <path d={CAT_SIAM_BODY} />
        </clipPath>
        <radialGradient id={ids.maskId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--qf-m-stroke)" stopOpacity={0.28} />
          <stop offset="100%" stopColor="var(--qf-m-stroke)" stopOpacity={0} />
        </radialGradient>
      </defs>
    )
  }
  return null
}

function renderCatBodyAndFace(
  shape: CatShapeId,
  ids: MascotShapeDefIds,
  sw: number,
  compact: boolean,
  ballHandlers: Partial<MascotInteractHandlers>,
): ReactElement {
  if (shape === 'cat_kuro') {
    return (
      <>
        <path d={CAT_KURO_BODY} transform="translate(4 3)" fill="var(--qf-m-tint)" pointerEvents="none" />
        <g className="qf-mascot__tail" pointerEvents="none">
          <path d="M 85 86 C 98 84 103 71 97 61 C 94 56 89 58 90 63" fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinecap="round" />
        </g>
        <path className="qf-mascot__ball" d={CAT_KURO_BODY} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" {...ballHandlers} />
        {renderEditorialFace({ cx: 60, cy: 56, spread: 9.5, sw, compact })}
      </>
    )
  }

  if (shape === 'cat_fold') {
    return (
      <>
        <path d={CAT_FOLD_BODY} transform="translate(3.8 3)" fill="var(--qf-m-tint)" pointerEvents="none" />
        <path className="qf-mascot__ball" d={CAT_FOLD_BODY} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" {...ballHandlers} />
        <g className="qf-mascot__ear-l" pointerEvents="none">
          <path d={CAT_FOLD_EAR_L} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" />
          <path d={CAT_FOLD_EAR_L} fill="var(--qf-m-tint)" />
        </g>
        <g className="qf-mascot__ear-r" pointerEvents="none">
          <path d={CAT_FOLD_EAR_R} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" />
          <path d={CAT_FOLD_EAR_R} fill="var(--qf-m-tint)" />
        </g>
        <path d="M 92 84 C 98 88 94 95 82 95 C 74 95 69 92 68 89" fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinecap="round" pointerEvents="none" />
        {renderEditorialFace({ cx: 60, cy: 63, spread: 11, sw, compact, showWhiskers: !compact })}
      </>
    )
  }

  if (shape === 'cat_calico') {
    return (
      <>
        <g className="qf-mascot__tail" pointerEvents="none">
          <path d="M 86 85 C 99 82 103 70 97 60 C 94 55 89 57 90 62" fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinecap="round" />
          <circle cx={94} cy={58} r={compact ? 3.8 : 3.1} fill="var(--qf-m-stroke)" />
        </g>
        <path className="qf-mascot__ball" d={CAT_CALICO_BODY} fill="var(--qf-m-fill)" {...ballHandlers} />
        <g clipPath={`url(#${ids.clipId})`} pointerEvents="none">
          <path className="qf-mascot__calico-patch" d="M 28 22 H 58 C 56 42 46 53 28 56 Z" fill="var(--qf-m-stroke)" />
          <path d="M 70 68 C 82 64 92 70 94 98 H 66 C 63 84 64 74 70 68 Z" fill="var(--qf-m-tint2)" />
          <circle cx={80} cy={36} r={9} fill="var(--qf-m-tint2)" />
        </g>
        <path d={CAT_CALICO_BODY} fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
        {renderEditorialFace({ cx: 60, cy: 56, spread: 9.5, sw, compact })}
      </>
    )
  }

  if (shape === 'cat_siam') {
    return (
      <>
        <path d={CAT_SIAM_BODY} transform="translate(3.5 2.5)" fill="var(--qf-m-tint)" pointerEvents="none" />
        <g className="qf-mascot__tail" pointerEvents="none">
          <path d="M 80 88 C 95 86 101 73 97 58 C 95 50 99 44 103 45" fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinecap="round" />
        </g>
        <path className="qf-mascot__ball" d={CAT_SIAM_BODY} fill="var(--qf-m-fill)" {...ballHandlers} />
        <g clipPath={`url(#${ids.clipId})`} pointerEvents="none">
          <polygon points="32,14 54,14 44,36 30,36" fill="var(--qf-m-tint)" />
          <polygon points="66,14 88,14 90,36 76,36" fill="var(--qf-m-tint)" />
          <ellipse cx={60} cy={51} rx={16} ry={11} fill={`url(#${ids.maskId})`} />
        </g>
        <path d={CAT_SIAM_BODY} fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
        {renderEditorialFace({ cx: 60, cy: 49, spread: 9, sw, compact, almond: true, showWhiskers: false })}
      </>
    )
  }

  if (shape === 'cat_loaf') {
    return (
      <>
        <path d={CAT_LOAF_BODY} transform="translate(3.5 2.5)" fill="var(--qf-m-tint)" pointerEvents="none" />
        <g className="qf-mascot__tail qf-mascot__tail--loaf" pointerEvents="none">
          <path d="M 95 85 C 106 84 109 73 102 68" fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinecap="round" />
        </g>
        <path className="qf-mascot__ball" d={CAT_LOAF_BODY} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" {...ballHandlers} />
        {!compact ? (
          <g pointerEvents="none">
            <path d="M 35 94 C 35 88 43 88 43 94" fill="none" stroke="var(--qf-m-line)" strokeWidth={1.65} strokeLinecap="round" opacity={0.65} />
            <path d="M 48 94 C 48 88 56 88 56 94" fill="none" stroke="var(--qf-m-line)" strokeWidth={1.65} strokeLinecap="round" opacity={0.65} />
            <path d="M 74 63 Q 78 68 74 73" fill="none" stroke="var(--qf-m-stroke)" strokeWidth={1.5} strokeLinecap="round" opacity={0.55} />
            <path d="M 81 65 Q 84 70 81 74" fill="none" stroke="var(--qf-m-stroke)" strokeWidth={1.5} strokeLinecap="round" opacity={0.4} />
          </g>
        ) : null}
        {renderEditorialFace({ cx: 45, cy: 67, spread: 8.2, sw, compact, showWhiskers: !compact })}
      </>
    )
  }

  return (
    <>
      <path d={CAT_PEEK_HEAD} transform="translate(3.8 2.8)" fill="var(--qf-m-tint)" pointerEvents="none" />
      <g className="qf-mascot__tail qf-mascot__tail--peek" pointerEvents="none">
        <path d="M 90 88 C 102 84 105 70 100 61" fill="none" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinecap="round" />
      </g>
      <path className="qf-mascot__ball" d={CAT_PEEK_HEAD} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} strokeLinejoin="round" {...ballHandlers} />
      {renderEditorialFace({ cx: 60, cy: 66, spread: 10.5, sw, compact, showWhiskers: !compact })}
      <g className="qf-mascot__paws" pointerEvents="none">
        <ellipse cx={40} cy={91} rx={8.5} ry={5.5} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} />
        {!compact ? (
          <>
            <line x1={38} y1={91.5} x2={38} y2={95.5} stroke="var(--qf-m-line)" strokeWidth={1.3} strokeLinecap="round" opacity={0.45} />
            <line x1={42} y1={91.5} x2={42} y2={95.5} stroke="var(--qf-m-line)" strokeWidth={1.3} strokeLinecap="round" opacity={0.45} />
          </>
        ) : null}
        <g className="qf-mascot__peek-paw-r">
          <ellipse cx={80} cy={91} rx={8.5} ry={5.5} fill="var(--qf-m-fill)" stroke="var(--qf-m-line)" strokeWidth={sw} />
          {!compact ? (
            <>
              <line x1={78} y1={91.5} x2={78} y2={95.5} stroke="var(--qf-m-line)" strokeWidth={1.3} strokeLinecap="round" opacity={0.45} />
              <line x1={82} y1={91.5} x2={82} y2={95.5} stroke="var(--qf-m-line)" strokeWidth={1.3} strokeLinecap="round" opacity={0.45} />
            </>
          ) : null}
        </g>
      </g>
    </>
  )
}

/** 猫猫系列 6 款纯 SVG 精雕造型（端坐短毛 / 折耳团猫 / 拼色花斑 / 暹罗长耳 / 趴桌面包 / 扒边探头）。 */
export function renderCatShape(
  shape: CatShapeId,
  ids: MascotShapeDefIds,
  compact: boolean,
  ballHandlers: Partial<MascotInteractHandlers>,
): ReactElement {
  const sw = compact ? 3.1 : 2.05
  return (
    <>
      {renderCatBodyAndFace(shape, ids, sw, compact, ballHandlers)}
      {renderCuteCatPaw(sw, compact)}
    </>
  )
}
