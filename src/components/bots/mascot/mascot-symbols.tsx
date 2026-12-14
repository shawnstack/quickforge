import type { ReactElement } from 'react'
import type { MascotShapeId } from './mascot-geometry'

export interface MascotSymbolAnchor {
  leftX: number
  topY: number
  sweatX: number
  sweatY: number
}

/**
 * 按 4 种宠物形态计算左上方空中浮标与脸颊汗滴的安全锚点，
 * 避免与小猫双耳、机宠双天线、软团子头顶饰件穿模，并贴合各自脸颊轮廓。
 */
export function getMascotSymbolAnchor(shape: MascotShapeId): MascotSymbolAnchor {
  return {
    leftX: shape === 'cat' ? 76 : shape === 'deskbot' ? 84 : 92,
    topY: shape === 'cat' ? 84 : 78,
    sweatX: shape === 'classic' ? 360 : shape === 'deskbot' ? 378 : 348,
    sweatY: shape === 'cat' ? 222 : 210,
  }
}

/**
 * 渲染贴合宠物脸颊的干活汗滴（留在 .qf-mascot__tilt 内跟随身体倾斜与跳跃）。
 */
export function renderMascotBodySymbols(shape: MascotShapeId): ReactElement {
  const { sweatX, sweatY } = getMascotSymbolAnchor(shape)
  return (
    <g transform={`translate(${sweatX} ${sweatY}) scale(1.28)`} pointerEvents="none">
      <g className="qf-mascot__sym qf-mascot__sym-sweat">
        <path
          d="M 0 -17 C 7 -6 11 1 11 7 A 11 11 0 1 1 -11 7 C -11 1 -7 -6 0 -17 Z"
          fill="var(--qf-mascot-sweat-fg)"
          stroke="var(--qf-mascot-sweat-stroke)"
          strokeWidth={2.5}
        />
        <ellipse
          cx={-3.8}
          cy={4}
          rx={2.6}
          ry={5}
          fill="#FFFFFF"
          opacity={0.82}
          transform="rotate(-14 -3.8 4)"
        />
      </g>
    </g>
  )
}

/**
 * 渲染独立悬浮于 .qf-mascot__body 外层的 7 个「轻语微气泡」空中符号，
 * 拥有独立空气浮力且面向左侧聊天区，避免随身体歪头横甩或贴近窗口右边。
 */
export function renderMascotAirSymbols(shape: MascotShapeId): ReactElement {
  const { leftX, topY } = getMascotSymbolAnchor(shape)
  return (
    <g className="qf-mascot__air-symbols" pointerEvents="none">
      <g transform={`translate(${leftX} ${topY})`}>
        <g className="qf-mascot__sym qf-mascot__sym-dots">
          <g className="qf-mascot__sym-dots-float">
            <circle
              className="qf-mascot__sym-dots-tail-1"
              cx={56}
              cy={56}
              r={6.5}
              fill="var(--qf-mascot-bubble-bg)"
              stroke="var(--qf-mascot-bubble-stroke)"
              strokeWidth={3.2}
            />
            <circle
              className="qf-mascot__sym-dots-tail-2"
              cx={40}
              cy={40}
              r={10}
              fill="var(--qf-mascot-bubble-bg)"
              stroke="var(--qf-mascot-bubble-stroke)"
              strokeWidth={3.2}
            />
            <rect
              className="qf-mascot__sym-dots-pill"
              x={-56}
              y={-28}
              width={112}
              height={62}
              rx={31}
              fill="var(--qf-mascot-bubble-bg)"
              stroke="var(--qf-mascot-bubble-stroke)"
              strokeWidth={3.8}
            />
            <circle className="qf-mascot__sym-dot qf-mascot__sym-dot-1" cx={-26} cy={3} r={8.2} fill="var(--qf-mascot-sym-think)" />
            <circle className="qf-mascot__sym-dot qf-mascot__sym-dot-2" cx={0} cy={3} r={8.2} fill="var(--qf-mascot-sym-think)" />
            <circle className="qf-mascot__sym-dot qf-mascot__sym-dot-3" cx={26} cy={3} r={8.2} fill="var(--qf-mascot-sym-think)" />
          </g>
        </g>
      </g>

      <g transform={`translate(${leftX + 6} ${topY + 4})`}>
        <g className="qf-mascot__sym qf-mascot__sym-quest">
          <circle
            cx={44}
            cy={48}
            r={6}
            fill="var(--qf-mascot-wait-bg)"
            stroke="var(--qf-mascot-wait-stroke)"
            strokeWidth={3}
          />
          <rect
            x={-36}
            y={-34}
            width={76}
            height={72}
            rx={34}
            fill="var(--qf-mascot-wait-bg)"
            stroke="var(--qf-mascot-wait-stroke)"
            strokeWidth={3.8}
          />
          <path
            d="M -9 -8 C -9 -20 14 -21 14 -8 C 14 -1 2 1 2 9"
            fill="none"
            stroke="var(--qf-mascot-wait-fg)"
            strokeWidth={9}
            strokeLinecap="round"
          />
          <circle cx={2} cy={21} r={5} fill="var(--qf-mascot-wait-fg)" />
        </g>
      </g>

      <g transform={`translate(${leftX + 18} ${topY + 12})`}>
        <g className="qf-mascot__sym qf-mascot__sym-bang">
          <rect x={-24} y={-34} width={13} height={40} rx={6.5} fill="var(--qf-mascot-alert-fg)" />
          <circle cx={-17.5} cy={19} r={7} fill="var(--qf-mascot-alert-fg)" />
          <rect x={4} y={-40} width={13} height={44} rx={6.5} fill="var(--qf-mascot-alert-hi)" transform="rotate(8 10 -16)" />
          <circle cx={6.5} cy={18} r={7} fill="var(--qf-mascot-alert-hi)" />
        </g>
      </g>

      <g transform={`translate(${leftX + 26} ${topY + 26})`}>
        <g className="qf-mascot__sym qf-mascot__sym-heart">
          <g className="qf-mascot__sym-heart-1">
            <path
              transform="scale(1.22)"
              fill="var(--qf-mascot-heart-fg)"
              d="M 0 -5 C -2 -10 -10 -13 -15 -8 C -20 -3 -18 5 0 17 C 18 5 20 -3 15 -8 C 10 -13 2 -10 0 -5 Z"
            />
          </g>
          <g transform="translate(26 -16)">
            <g className="qf-mascot__sym-heart-2">
              <path
                transform="scale(0.82)"
                fill="var(--qf-mascot-heart-soft)"
                d="M 0 -5 C -2 -10 -10 -13 -15 -8 C -20 -3 -18 5 0 17 C 18 5 20 -3 15 -8 C 10 -13 2 -10 0 -5 Z"
              />
            </g>
          </g>
        </g>
      </g>

      <g transform={`translate(${leftX + 14} ${topY + 18})`}>
        <g
          className="qf-mascot__sym qf-mascot__sym-zz"
          fill="none"
          stroke="var(--qf-mascot-zz-fg)"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <g transform="translate(22 24)">
            <path className="qf-mascot__sym-z qf-mascot__sym-z-1" d="M -11 -11 H 11 L -11 11 H 11" strokeWidth={8.5} />
          </g>
          <g transform="translate(-14 -12)">
            <path className="qf-mascot__sym-z qf-mascot__sym-z-2" d="M -16 -16 H 16 L -16 16 H 16" strokeWidth={9.5} />
          </g>
        </g>
      </g>

      <g transform={`translate(${leftX + 18} ${topY + 12})`}>
        <g className="qf-mascot__sym qf-mascot__sym-poke">
          <path
            d="M -26 -2 L -38 -14 M -8 -24 L -12 -40 M 14 -18 L 28 -28"
            stroke="var(--qf-mascot-poke-fg)"
            strokeWidth={7.5}
            strokeLinecap="round"
          />
          <rect x={-6} y={-12} width={12} height={32} rx={6} fill="var(--qf-mascot-poke-fg)" transform="rotate(-12 0 4)" />
          <circle cx={3} cy={31} r={6.2} fill="var(--qf-mascot-poke-fg)" />
        </g>
      </g>

      <g className="qf-mascot__sym qf-mascot__sym-dizzy">
        <ellipse
          cx={256}
          cy={56}
          rx={68}
          ry={16}
          fill="none"
          stroke="var(--qf-mascot-star-soft)"
          strokeWidth={3.5}
          strokeDasharray="16 14"
          opacity={0.65}
        />
        <g className="qf-mascot__sym-dizzy-orbit">
          <path
            transform="translate(316 56) scale(1.45)"
            fill="var(--qf-mascot-star-fg)"
            d="M 0 -13 C 2 -4 4 -2 13 0 C 4 2 2 4 0 13 C -2 4 -4 2 -13 0 C -4 -2 -2 -4 0 -13 Z"
          />
          <path
            transform="translate(196 56) scale(1.15)"
            fill="var(--qf-mascot-star-soft)"
            d="M 0 -13 C 2 -4 4 -2 13 0 C 4 2 2 4 0 13 C -2 4 -4 2 -13 0 C -4 -2 -2 -4 0 -13 Z"
          />
          <circle cx={256} cy={40} r={5} fill="var(--qf-mascot-star-fg)" opacity={0.85} />
        </g>
      </g>
    </g>
  )
}
