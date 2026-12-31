import type { ReactElement } from 'react'

export type EditorialFaceOptions = {
  cx?: number
  cy: number
  spread: number
  sw: number
  compact: boolean
  almond?: boolean
  showNose?: boolean
  showWhiskers?: boolean
}

type EyeCoords = {
  lx: number
  rx: number
  cy: number
  sw: number
  compact: boolean
}

/** 暹罗等窄脸猫的清冷杏仁眼全套状态几何（旋转放在外层 <g>，避免 CSS scaleY 动画覆盖角度）。 */
function renderAlmondEyes({ lx, rx, cy, sw, compact }: EyeCoords): ReactElement {
  const strokeW = compact ? sw : 1.9
  return (
    <>
      <g className="qf-mascot__eyes-default">
        <g transform={`rotate(14 ${lx} ${cy})`}>
          <ellipse
            className="qf-mascot__part qf-mascot__eye qf-mascot__eye-l"
            cx={lx}
            cy={cy}
            rx={compact ? 3.5 : 3.2}
            ry={compact ? 2.15 : 1.9}
            fill="var(--qf-m-face)"
          />
        </g>
        <g transform={`rotate(-14 ${rx} ${cy})`}>
          <ellipse
            className="qf-mascot__part qf-mascot__eye qf-mascot__eye-r"
            cx={rx}
            cy={cy}
            rx={compact ? 3.5 : 3.2}
            ry={compact ? 2.15 : 1.9}
            fill="var(--qf-m-face)"
          />
        </g>
      </g>

      <g className="qf-mascot__eyes-happy" fill="none" stroke="var(--qf-m-face)" strokeWidth={strokeW} strokeLinecap="round">
        <path className="qf-mascot__arc qf-mascot__arc-l" d={`M ${lx - 3.8} ${cy + 0.1} Q ${lx - 0.2} ${cy - 3.7} ${lx + 3.5} ${cy + 1.4}`} />
        <path className="qf-mascot__arc qf-mascot__arc-r" d={`M ${rx - 3.5} ${cy + 1.4} Q ${rx + 0.2} ${cy - 3.7} ${rx + 3.8} ${cy + 0.1}`} />
      </g>

      <g className="qf-mascot__eyes-sleepy" fill="none" stroke="var(--qf-m-face)" strokeWidth={strokeW} strokeLinecap="round">
        <path d={`M ${lx - 3.7} ${cy - 0.5} Q ${lx} ${cy + 2.7} ${lx + 3.5} ${cy + 0.6}`} />
        <path d={`M ${rx - 3.5} ${cy + 0.6} Q ${rx} ${cy + 2.7} ${rx + 3.7} ${cy - 0.5}`} />
      </g>

      <g className="qf-mascot__eyes-working">
        <path
          d={`M ${lx - 3.9} ${cy - 1.6} Q ${lx} ${cy - 0.6} ${lx + 3.5} ${cy + 0.4}`}
          fill="none"
          stroke="var(--qf-m-face)"
          strokeWidth={compact ? sw : 1.85}
          strokeLinecap="round"
        />
        <g transform={`rotate(14 ${lx} ${cy + 1.1})`}>
          <ellipse cx={lx} cy={cy + 1.1} rx={compact ? 2.1 : 1.9} ry={compact ? 1.15 : 1.0} fill="var(--qf-m-face)" />
        </g>
        <path
          d={`M ${rx + 3.9} ${cy - 1.6} Q ${rx} ${cy - 0.6} ${rx - 3.5} ${cy + 0.4}`}
          fill="none"
          stroke="var(--qf-m-face)"
          strokeWidth={compact ? sw : 1.85}
          strokeLinecap="round"
        />
        <g transform={`rotate(-14 ${rx} ${cy + 1.1})`}>
          <ellipse cx={rx} cy={cy + 1.1} rx={compact ? 2.1 : 1.9} ry={compact ? 1.15 : 1.0} fill="var(--qf-m-face)" />
        </g>
      </g>

      <g className="qf-mascot__eyes-alert" fill="none" stroke="var(--qf-m-face)" strokeWidth={compact ? sw : 1.75}>
        <g transform={`rotate(14 ${lx} ${cy})`}>
          <ellipse cx={lx} cy={cy} rx={3.1} ry={2.05} />
        </g>
        <g transform={`rotate(-14 ${rx} ${cy})`}>
          <ellipse cx={rx} cy={cy} rx={3.1} ry={2.05} />
        </g>
      </g>

      <g className="qf-mascot__eyes-poke" fill="none" stroke="var(--qf-m-face)" strokeWidth={strokeW} strokeLinecap="round" strokeLinejoin="round">
        <path d={`M ${lx - 2.9} ${cy - 2.2} L ${lx + 2.1} ${cy} L ${lx - 2.9} ${cy + 2.2}`} />
        <path d={`M ${rx + 2.9} ${cy - 2.2} L ${rx - 2.1} ${cy} L ${rx + 2.9} ${cy + 2.2}`} />
      </g>

      {!compact ? (
        <>
          <g className="qf-mascot__eyes-hiss">
            <g transform={`rotate(14 ${lx} ${cy + 0.7})`}>
              <ellipse cx={lx} cy={cy + 0.7} rx={2.9} ry={1.65} fill="var(--qf-m-face)" />
            </g>
            <g transform={`rotate(-14 ${rx} ${cy + 0.7})`}>
              <ellipse cx={rx} cy={cy + 0.7} rx={2.9} ry={1.65} fill="var(--qf-m-face)" />
            </g>
            <path d={`M ${lx - 3.3} ${cy - 3.1} L ${lx + 2.9} ${cy - 1.2}`} stroke="var(--qf-m-face)" strokeWidth={1.6} strokeLinecap="round" />
            <path d={`M ${rx + 3.3} ${cy - 3.1} L ${rx - 2.9} ${cy - 1.2}`} stroke="var(--qf-m-face)" strokeWidth={1.6} strokeLinecap="round" />
          </g>

          <g className="qf-mascot__eyes-angry">
            <g transform={`rotate(16 ${lx} ${cy + 0.8})`}>
              <ellipse cx={lx} cy={cy + 0.8} rx={3.0} ry={1.65} fill="var(--qf-m-face)" />
            </g>
            <g transform={`rotate(-16 ${rx} ${cy + 0.8})`}>
              <ellipse cx={rx} cy={cy + 0.8} rx={3.0} ry={1.65} fill="var(--qf-m-face)" />
            </g>
            <path d={`M ${lx - 3.6} ${cy - 3.4} L ${lx + 3.1} ${cy - 1.0}`} stroke="var(--qf-m-face)" strokeWidth={1.75} strokeLinecap="round" />
            <path d={`M ${rx + 3.6} ${cy - 3.4} L ${rx - 3.1} ${cy - 1.0}`} stroke="var(--qf-m-face)" strokeWidth={1.75} strokeLinecap="round" />
          </g>

          <g className="qf-mascot__eyes-sulking">
            <path d={`M ${lx - 3.4} ${cy - 1.9} L ${lx + 3.0} ${cy - 1.1}`} stroke="var(--qf-m-face)" strokeWidth={1.55} strokeLinecap="round" />
            <path d={`M ${rx - 3.0} ${cy - 1.1} L ${rx + 3.4} ${cy - 1.9}`} stroke="var(--qf-m-face)" strokeWidth={1.55} strokeLinecap="round" />
            <g transform={`rotate(10 ${lx + 1.5} ${cy + 0.9})`}>
              <ellipse cx={lx + 1.5} cy={cy + 0.9} rx={2.1} ry={1.3} fill="var(--qf-m-face)" />
            </g>
            <g transform={`rotate(-10 ${rx + 1.5} ${cy + 0.9})`}>
              <ellipse cx={rx + 1.5} cy={cy + 0.9} rx={2.1} ry={1.3} fill="var(--qf-m-face)" />
            </g>
          </g>
        </>
      ) : null}
    </>
  )
}

/** 常规圆眼猫猫与纸面轻灵的通用极简眼部几何。 */
function renderRoundEyes({ lx, rx, cy, sw, compact }: EyeCoords): ReactElement {
  const dotR = compact ? 3.2 : 2.55
  return (
    <>
      <g className="qf-mascot__eyes-default">
        <circle className="qf-mascot__part qf-mascot__eye qf-mascot__eye-l" cx={lx} cy={cy} r={dotR} fill="var(--qf-m-face)" />
        <circle className="qf-mascot__part qf-mascot__eye qf-mascot__eye-r" cx={rx} cy={cy} r={dotR} fill="var(--qf-m-face)" />
      </g>

      <g className="qf-mascot__eyes-happy" fill="none" stroke="var(--qf-m-face)" strokeWidth={sw} strokeLinecap="round">
        <path className="qf-mascot__arc qf-mascot__arc-l" d={`M ${lx - 4.4} ${cy + 1} Q ${lx} ${cy - 4.6} ${lx + 4.4} ${cy + 1}`} />
        <path className="qf-mascot__arc qf-mascot__arc-r" d={`M ${rx - 4.4} ${cy + 1} Q ${rx} ${cy - 4.6} ${rx + 4.4} ${cy + 1}`} />
      </g>

      <g className="qf-mascot__eyes-sleepy" fill="none" stroke="var(--qf-m-face)" strokeWidth={sw} strokeLinecap="round">
        <path d={`M ${lx - 4.2} ${cy} Q ${lx} ${cy + 3.4} ${lx + 4.2} ${cy}`} />
        <path d={`M ${rx - 4.2} ${cy} Q ${rx} ${cy + 3.4} ${rx + 4.2} ${cy}`} />
      </g>

      <g className="qf-mascot__eyes-working" fill="none" stroke="var(--qf-m-face)" strokeWidth={sw} strokeLinecap="round">
        <line x1={lx - 3.8} y1={cy - 0.8} x2={lx + 3.8} y2={cy + 0.9} />
        <line x1={rx - 3.8} y1={cy + 0.9} x2={rx + 3.8} y2={cy - 0.8} />
      </g>

      <g className="qf-mascot__eyes-alert" fill="none" stroke="var(--qf-m-face)" strokeWidth={sw}>
        <circle cx={lx} cy={cy} r={3.3} />
        <circle cx={rx} cy={cy} r={3.3} />
      </g>

      <g className="qf-mascot__eyes-poke" fill="none" stroke="var(--qf-m-face)" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
        <path d={`M ${lx - 3.4} ${cy - 2.6} L ${lx + 2.4} ${cy} L ${lx - 3.4} ${cy + 2.6}`} />
        <path d={`M ${rx + 3.4} ${cy - 2.6} L ${rx - 2.4} ${cy} L ${rx + 3.4} ${cy + 2.6}`} />
      </g>

      {!compact ? (
        <>
          <g className="qf-mascot__eyes-hiss">
            <circle cx={lx} cy={cy + 0.6} r={2.7} fill="var(--qf-m-face)" />
            <circle cx={rx} cy={cy + 0.6} r={2.7} fill="var(--qf-m-face)" />
            <path d={`M ${lx - 3.8} ${cy - 3.6} L ${lx + 3.4} ${cy - 1.4}`} stroke="var(--qf-m-face)" strokeWidth={1.85} strokeLinecap="round" />
            <path d={`M ${rx + 3.8} ${cy - 3.6} L ${rx - 3.4} ${cy - 1.4}`} stroke="var(--qf-m-face)" strokeWidth={1.85} strokeLinecap="round" />
          </g>

          <g className="qf-mascot__eyes-angry">
            <circle cx={lx} cy={cy + 0.8} r={2.8} fill="var(--qf-m-face)" />
            <circle cx={rx} cy={cy + 0.8} r={2.8} fill="var(--qf-m-face)" />
            <path d={`M ${lx - 4.2} ${cy - 4.0} L ${lx + 3.6} ${cy - 1.1}`} stroke="var(--qf-m-face)" strokeWidth={2} strokeLinecap="round" />
            <path d={`M ${rx + 4.2} ${cy - 4.0} L ${rx - 3.6} ${cy - 1.1}`} stroke="var(--qf-m-face)" strokeWidth={2} strokeLinecap="round" />
          </g>

          <g className="qf-mascot__eyes-sulking">
            <line x1={lx - 3.6} y1={cy - 1.6} x2={lx + 3.6} y2={cy - 1.6} stroke="var(--qf-m-face)" strokeWidth={1.7} strokeLinecap="round" />
            <line x1={rx - 3.6} y1={cy - 1.6} x2={rx + 3.6} y2={cy - 1.6} stroke="var(--qf-m-face)" strokeWidth={1.7} strokeLinecap="round" />
            <circle cx={lx + 2.0} cy={cy + 1.1} r={1.95} fill="var(--qf-m-face)" />
            <circle cx={rx + 2.0} cy={cy + 1.1} r={1.95} fill="var(--qf-m-face)" />
          </g>
        </>
      ) : null}
    </>
  )
}

/** 纸面猫猫与轻灵系列共用的极简墨线五官层：所有表情通过 CSS 按状态切换，零杂色污点。 */
export function renderEditorialFace({
  cx = 60,
  cy,
  spread,
  sw,
  compact,
  almond = false,
  showNose = true,
  showWhiskers = true,
}: EditorialFaceOptions): ReactElement {
  const lx = cx - spread
  const rx = cx + spread
  const cheekDx = almond ? 2.2 : 3.5
  const cheekDy = almond ? 5.2 : 5.5
  const cheekRx = almond ? 2.5 : 3.4
  const cheekRy = almond ? 1.35 : 1.9

  return (
    <g className="qf-mascot__gaze" pointerEvents="none">
      <g className="qf-mascot__gaze-track">
        {!compact ? (
          <g className="qf-mascot__cheek" opacity={almond ? 0.55 : undefined}>
            <ellipse cx={lx - cheekDx} cy={cy + cheekDy} rx={cheekRx} ry={cheekRy} fill="var(--qf-m-cheek)" />
            <ellipse cx={rx + cheekDx} cy={cy + cheekDy} rx={cheekRx} ry={cheekRy} fill="var(--qf-m-cheek)" />
          </g>
        ) : null}

        {almond
          ? renderAlmondEyes({ lx, rx, cy, sw, compact })
          : renderRoundEyes({ lx, rx, cy, sw, compact })}

        {showNose ? (
          <path
            className="qf-mascot__cat-nose"
            d={`M ${cx - 1.5} ${cy + 5.0} L ${cx} ${cy + 6.5} L ${cx + 1.5} ${cy + 5.0}`}
            fill="none"
            stroke="var(--qf-m-face)"
            strokeWidth={compact ? 1.8 : 1.45}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {!compact ? (
          <>
            <circle
              className="qf-mascot__mouth-o"
              cx={cx}
              cy={cy + (showNose ? 9.5 : 7.5)}
              r={2.2}
              fill="none"
              stroke="var(--qf-m-face)"
              strokeWidth={1.45}
            />
            <g className="qf-mascot__mouth-hiss">
              <path
                d={`M ${cx - 4.4} ${cy + 10.0} C ${cx - 3.2} ${cy + 6.4} ${cx + 3.2} ${cy + 6.4} ${cx + 4.4} ${cy + 10.0} Q ${cx} ${cy + 11.4} ${cx - 4.4} ${cy + 10.0} Z`}
                fill="var(--qf-m-face)"
              />
              <polygon points={`${cx - 2.9},${cy + 8.0} ${cx - 2.0},${cy + 9.9} ${cx - 1.1},${cy + 7.9}`} fill="var(--qf-m-fill)" />
              <polygon points={`${cx + 1.1},${cy + 7.9} ${cx + 2.0},${cy + 9.9} ${cx + 2.9},${cy + 8.0}`} fill="var(--qf-m-fill)" />
            </g>
            <path
              className="qf-mascot__mouth-sulk"
              d={`M ${cx - 2.6} ${cy + 9.2} Q ${cx} ${cy + 7.2} ${cx + 2.6} ${cy + 9.2}`}
              fill="none"
              stroke="var(--qf-m-face)"
              strokeWidth={1.45}
              strokeLinecap="round"
            />
          </>
        ) : null}

        {showWhiskers && !compact ? (
          <g className="qf-mascot__whiskers" stroke="var(--qf-m-face)" strokeWidth={1.15} strokeLinecap="round">
            <line x1={lx - 13} y1={cy + 2.5} x2={lx - 5.5} y2={cy + 3.8} opacity={0.34} />
            <line x1={lx - 12.5} y1={cy + 6.5} x2={lx - 5.5} y2={cy + 6} opacity={0.26} />
            <line x1={rx + 5.5} y1={cy + 3.8} x2={rx + 13} y2={cy + 2.5} opacity={0.34} />
            <line x1={rx + 5.5} y1={cy + 6} x2={rx + 12.5} y2={cy + 6.5} opacity={0.26} />
          </g>
        ) : null}
      </g>
    </g>
  )
}
