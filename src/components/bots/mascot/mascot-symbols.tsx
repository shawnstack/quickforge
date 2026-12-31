import type { ReactElement } from 'react'
import { getMascotSeries, type MascotShapeId } from './mascot-geometry'

export interface MascotSymbolAnchor {
  x: number
  y: number
}

/** 按形态计算右上角杂志单线微记号的安全锚点，避免与长耳或翘尾重叠。 */
export function getMascotSymbolAnchor(shape: MascotShapeId): MascotSymbolAnchor {
  if (shape === 'cat_loaf') return { x: 86, y: 34 }
  if (shape === 'cat_peek') return { x: 92, y: 26 }
  if (shape === 'cat_siam') return { x: 92, y: 20 }
  return { x: 91, y: 23 }
}

/** 按猫咪脸部中心计算左侧哈气气流弧的锚点。 */
function getCatHissAnchor(shape: MascotShapeId): MascotSymbolAnchor {
  if (shape === 'cat_loaf') return { x: 13, y: 72 }
  if (shape === 'cat_siam') return { x: 27, y: 54 }
  if (shape === 'cat_fold') return { x: 27, y: 68 }
  if (shape === 'cat_peek') return { x: 27, y: 71 }
  return { x: 27, y: 61 }
}

/**
 * 渲染极简杂志单线微记号（仅用于猫猫与纸面轻灵系列；光核系列纯靠内部光场与光学涟漪表达）。
 * 定位放在外层 <g transform>，动画作用在里层元素，避免 CSS transform 覆盖坐标。
 */
export function renderMascotAirSymbols(shape: MascotShapeId): ReactElement | null {
  const series = getMascotSeries(shape)
  if (series === 'orbs') return null
  const { x, y } = getMascotSymbolAnchor(shape)
  const hissAnchor = getCatHissAnchor(shape)

  return (
    <g className="qf-mascot__air-symbols" pointerEvents="none">
      {/* 思考：三连渐大细线微圆 */}
      <g transform={`translate(${x} ${y})`}>
        <g className="qf-mascot__sym qf-mascot__sym-dots" fill="none" stroke="var(--qf-m-stroke)" strokeWidth={1.5}>
          <circle className="qf-mascot__sym-dot qf-mascot__sym-dot-1" cx={-6} cy={9} r={1.4} fill="var(--qf-m-stroke)" />
          <circle className="qf-mascot__sym-dot qf-mascot__sym-dot-2" cx={0} cy={4} r={2.2} />
          <circle className="qf-mascot__sym-dot qf-mascot__sym-dot-3" cx={8} cy={-2} r={3.1} />
        </g>
      </g>

      {/* 干活：轻转四向细十字星 */}
      <g transform={`translate(${x + 1} ${y + 1})`}>
        <g className="qf-mascot__sym qf-mascot__sym-work" stroke="var(--qf-m-stroke)" strokeWidth={1.65} strokeLinecap="round">
          <g className="qf-mascot__sym-work-spin">
            <path d="M 0 -6 V 6 M -6 0 H 6" />
          </g>
        </g>
      </g>

      {/* 开心 / 被夸 / 打招呼：克制菱形星芒 */}
      <g transform={`translate(${x + 1} ${y})`}>
        <g className="qf-mascot__sym qf-mascot__sym-spark" fill="var(--qf-m-stroke)">
          <path className="qf-mascot__sym-spark-inner" d="M 0 -6.8 Q 1 -1 6.8 0 Q 1 1 0 6.8 Q -1 1 -6.8 0 Q -1 -1 0 -6.8 Z" />
        </g>
      </g>

      {/* 等待确认：暖琥珀虚线环 + 中心点 */}
      <g transform={`translate(${x + 1} ${y + 1})`}>
        <g className="qf-mascot__sym qf-mascot__sym-wait">
          <circle className="qf-mascot__sym-wait-ring" cx={0} cy={0} r={6.4} fill="none" stroke="var(--qf-m-warn)" strokeWidth={1.5} strokeDasharray="3 3" />
          <circle cx={0} cy={0} r={2.5} fill="var(--qf-m-warn)" />
        </g>
      </g>

      {/* 告警：珊瑚红细线叹号 */}
      <g transform={`translate(${x + 2} ${y})`}>
        <g className="qf-mascot__sym qf-mascot__sym-bang" stroke="var(--qf-m-danger)" strokeWidth={2} strokeLinecap="round">
          <g className="qf-mascot__sym-bang-inner">
            <line x1={0} y1={-8} x2={0} y2={1} />
            <circle cx={0} cy={6} r={1.25} fill="var(--qf-m-danger)" stroke="none" />
          </g>
        </g>
      </g>

      {/* 犯困 / 打哈欠：缓缓上飘的单线 z */}
      <g transform={`translate(${x} ${y + 3})`}>
        <g className="qf-mascot__sym qf-mascot__sym-zz" stroke="var(--qf-m-ink-soft)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path className="qf-mascot__sym-z" d="M -3 -4 H 4 L -3 4 H 4" />
        </g>
      </g>

      {/* 戳中：3 笔极细线星闪 */}
      <g transform={`translate(${x + 1} ${y + 1})`}>
        <g className="qf-mascot__sym qf-mascot__sym-poke" stroke="var(--qf-m-stroke)" strokeWidth={1.6} strokeLinecap="round">
          <path className="qf-mascot__sym-poke-inner" d="M -6 -2 L -2 0 M 0 -7 L 0 -3 M 6 -2 L 2 0" />
        </g>
      </g>

      {/* 东张西望：单线细问号 */}
      <g transform={`translate(${x + 1} ${y + 1})`}>
        <g className="qf-mascot__sym qf-mascot__sym-quest" fill="none" stroke="var(--qf-m-ink-soft)" strokeWidth={1.6} strokeLinecap="round">
          <g className="qf-mascot__sym-quest-inner">
            <path d="M -2.5 -4.5 C -2.5 -8 3.5 -8 3.5 -4.2 C 3.5 -1.8 0.5 -1 0.5 1.2" />
            <circle cx={0.5} cy={4.6} r={1} fill="var(--qf-m-ink-soft)" stroke="none" />
          </g>
        </g>
      </g>

      {/* 转晕：头顶细虚线环 + 双微点 */}
      <g className="qf-mascot__sym qf-mascot__sym-dizzy">
        <ellipse cx={60} cy={14} rx={18} ry={4.5} fill="none" stroke="var(--qf-m-stroke)" strokeWidth={1.1} strokeDasharray="4 4" opacity={0.55} />
        <g className="qf-mascot__sym-dizzy-orbit">
          <circle cx={42} cy={14} r={2} fill="var(--qf-m-stroke)" />
          <circle cx={78} cy={14} r={1.6} fill="var(--qf-m-ink-soft)" />
        </g>
      </g>

      {series === 'cats' ? (
        <>
          {/* 第 2 击奶凶先哈气：三笔圆润小喷气弧 */}
          <g transform={`translate(${hissAnchor.x} ${hissAnchor.y})`}>
            <g className="qf-mascot__sym qf-mascot__sym-hiss" fill="none" stroke="var(--qf-m-warn)" strokeWidth={1.55} strokeLinecap="round">
              <g className="qf-mascot__sym-hiss-inner">
                <path d="M 6 -5 Q 0 -7 -6 -4" />
                <path d="M 4 0 Q -3 -1 -9 2" />
                <path d="M 5 5 Q -1 6 -6 8" opacity={0.72} />
              </g>
            </g>
          </g>

          {/* 小巧奶凶十字怒纹 */}
          <g transform={`translate(${x} ${y - 1})`}>
            <g className="qf-mascot__sym qf-mascot__sym-anger" fill="none" stroke="var(--qf-m-claw)" strokeWidth={1.6} strokeLinecap="round">
              <g className="qf-mascot__sym-anger-inner">
                <path d="M -4.2 -1.6 Q -1.6 -1.6 -1.6 -4.2" />
                <path d="M 4.2 -1.6 Q 1.6 -1.6 1.6 -4.2" />
                <path d="M -4.2 1.6 Q -1.6 1.6 -1.6 4.2" />
                <path d="M 4.2 1.6 Q 1.6 1.6 1.6 4.2" />
              </g>
            </g>
          </g>

          {/* 第 3 击小山竹猫猫拳：3 道赤陶暖笔锋小抓痕 */}
          <g className="qf-mascot__sym qf-mascot__sym-scratch" fill="var(--qf-m-claw)">
            <path className="qf-mascot__slash qf-mascot__slash-1" d="M 48 36 Q 31 46 16 64 Q 33 49 48 38.6 Z" opacity={0.82} />
            <path className="qf-mascot__slash qf-mascot__slash-2" d="M 55 43 Q 36 55 20 74 Q 39 58 55 46.0 Z" opacity={0.92} />
            <path className="qf-mascot__slash qf-mascot__slash-3" d="M 60 53 Q 45 63 32 78 Q 47 65.4 60 55.4 Z" opacity={0.72} />
          </g>

          {/* 傲娇生闷气：左侧一缕轻气 */}
          <g transform={`translate(${Math.max(12, hissAnchor.x - 5)} ${hissAnchor.y - 5})`}>
            <g className="qf-mascot__sym qf-mascot__sym-puff" fill="none" stroke="var(--qf-m-ink-soft)" strokeWidth={1.5} strokeLinecap="round">
              <g className="qf-mascot__sym-puff-inner">
                <path d="M 4 0 Q -2 -2 -6 2" />
                <path d="M 2 5 Q -4 5 -8 8" />
              </g>
            </g>
          </g>
        </>
      ) : null}
    </g>
  )
}
