import type { MascotInteractHandlers } from './mascot-interactions'
import {
  MASCOT_CAT_BODY_PATH,
  MASCOT_DESKBOT_SHELL_PATH,
  MASCOT_MOCHI_BODY_PATH,
  type MascotCatAccessoryId,
  type MascotDeskbotAccessoryId,
  type MascotTopperId,
} from './mascot-geometry'

export type MascotShapeDefIds = {
  sheenId: string
  shadeId: string
  rimId: string
  clipId: string
  shellId: string
  glassId: string
}

export type MascotShapeAccessories = {
  topper: MascotTopperId
  catAccessory: MascotCatAccessoryId
  deskbotAccessory: MascotDeskbotAccessoryId
}

function renderMochiTopper(topper: MascotTopperId) {
  if (topper === 'sprout') {
    return (
      <g className="qf-mascot__follow" pointerEvents="none">
        <path d="M 256 136 C 256 112 258 98 260 88" fill="none" stroke="#45B37E" strokeWidth={10} strokeLinecap="round" />
        <path d="M 258 96 C 234 74 206 82 204 104 C 224 114 246 108 258 96 Z" fill="#52C48A" />
        <path d="M 260 94 C 284 70 312 76 312 98 C 292 108 272 104 260 94 Z" fill="#3FA674" />
      </g>
    )
  }
  if (topper === 'orb') {
    return (
      <g className="qf-mascot__follow" pointerEvents="none">
        <circle cx={256} cy={90} r={18} fill="var(--qf-mascot-glow)" opacity={0.28} />
        <circle cx={256} cy={90} r={11} fill="var(--qf-mascot-glow)" stroke="var(--qf-mascot-outline)" strokeWidth={2.5} />
        <circle cx={252} cy={86} r={3.5} fill="#FFFFFF" opacity={0.85} />
      </g>
    )
  }
  return (
    <g className="qf-mascot__follow" pointerEvents="none">
      <path
        d="M 254 136 C 248 92 284 72 308 88 C 288 94 274 108 268 136 Z"
        fill="var(--qf-mascot-body)"
        stroke="var(--qf-mascot-outline)"
        strokeWidth={4}
        strokeLinejoin="round"
      />
    </g>
  )
}

function renderDeskbotTopHardware(accessory: MascotDeskbotAccessoryId) {
  if (accessory === 'dual') {
    return (
      <>
        <g className="qf-mascot__antenna-l" pointerEvents="none">
          <path d="M 206 146 L 188 102" stroke="var(--qf-mascot-outline)" strokeWidth={13} strokeLinecap="round" opacity={0.45} />
          <path d="M 206 146 L 188 102" stroke="var(--qf-mascot-body)" strokeWidth={10} strokeLinecap="round" />
          <circle cx={184} cy={92} r={16} fill="var(--qf-mascot-glow)" opacity={0.22} />
          <circle className="qf-mascot__led" cx={184} cy={92} r={10} fill="var(--qf-mascot-glow)" stroke="var(--qf-mascot-outline)" strokeWidth={2.5} />
          <circle cx={181} cy={88} r={3} fill="#FFFFFF" opacity={0.82} />
        </g>
        <g className="qf-mascot__antenna-r" pointerEvents="none">
          <path d="M 306 146 L 324 102" stroke="var(--qf-mascot-outline)" strokeWidth={13} strokeLinecap="round" opacity={0.45} />
          <path d="M 306 146 L 324 102" stroke="var(--qf-mascot-body)" strokeWidth={10} strokeLinecap="round" />
          <circle cx={328} cy={92} r={16} fill="var(--qf-mascot-glow)" opacity={0.22} />
          <circle className="qf-mascot__led" cx={328} cy={92} r={10} fill="var(--qf-mascot-glow)" stroke="var(--qf-mascot-outline)" strokeWidth={2.5} />
          <circle cx={325} cy={88} r={3} fill="#FFFFFF" opacity={0.82} />
        </g>
      </>
    )
  }
  if (accessory === 'retro') {
    return null
  }
  return (
    <g className="qf-mascot__antenna" pointerEvents="none">
      <path d="M 256 144 L 256 96" stroke="var(--qf-mascot-outline)" strokeWidth={14} strokeLinecap="round" opacity={0.45} />
      <path d="M 256 144 L 256 96" stroke="var(--qf-mascot-body)" strokeWidth={11} strokeLinecap="round" />
      <circle cx={256} cy={84} r={19} fill="var(--qf-mascot-glow)" opacity={0.22} />
      <circle className="qf-mascot__led" cx={256} cy={84} r={12} fill="var(--qf-mascot-glow)" stroke="var(--qf-mascot-outline)" strokeWidth={2.5} />
      <circle cx={252} cy={80} r={3.5} fill="#FFFFFF" opacity={0.8} />
    </g>
  )
}

function renderCatEars(accessory: MascotCatAccessoryId) {
  const ears = accessory === 'floppy'
    ? [
      {
        side: 'l',
        outer: 'M 196 168 C 166 138 118 148 96 196 C 84 222 100 244 126 236 C 148 230 166 206 184 188 Z',
        inner: 'M 176 178 C 154 162 126 172 114 202 C 110 214 118 222 132 216 C 148 208 162 194 176 178 Z',
        innerOpacity: 0.76,
      },
      {
        side: 'r',
        outer: 'M 316 168 C 346 138 394 148 416 196 C 428 222 412 244 386 236 C 364 230 346 206 328 188 Z',
        inner: 'M 336 178 C 358 162 386 172 398 202 C 402 214 394 222 380 216 C 364 208 350 194 336 178 Z',
        innerOpacity: 0.76,
      },
    ]
    : [
      {
        side: 'l',
        outer: 'M 142 222 C 122 152 132 104 156 96 C 178 88 214 128 228 168 Z',
        inner: 'M 154 198 C 146 156 150 128 162 124 C 176 120 198 144 206 172 Z',
        innerOpacity: 0.82,
      },
      {
        side: 'r',
        outer: 'M 370 222 C 390 152 380 104 356 96 C 334 88 298 128 284 168 Z',
        inner: 'M 358 198 C 366 156 362 128 350 124 C 336 120 314 144 306 172 Z',
        innerOpacity: 0.82,
      },
    ]
  return (
    <>
      {ears.map((ear) => (
        <g key={ear.side} className={`qf-mascot__ear-${ear.side}`} pointerEvents="none">
          <path d={ear.outer} fill="var(--qf-mascot-body)" stroke="var(--qf-mascot-outline)" strokeWidth={6} strokeLinejoin="round" />
          <path d={ear.inner} fill="var(--qf-mascot-ear-inner)" opacity={ear.innerOpacity} />
        </g>
      ))}
    </>
  )
}

function renderCatBell() {
  return (
    <g className="qf-mascot__bell" pointerEvents="none">
      <path d="M 218 352 Q 256 368 294 352" fill="none" stroke="#D97706" strokeWidth={8} strokeLinecap="round" opacity={0.88} />
      <circle cx={256} cy={372} r={18} fill="#F5C451" stroke="rgba(120, 53, 15, 0.42)" strokeWidth={3.5} />
      <path d="M 244 373 Q 256 378 268 373" fill="none" stroke="rgba(120, 53, 15, 0.5)" strokeWidth={3} strokeLinecap="round" />
      <circle cx={256} cy={379} r={3.4} fill="rgba(120, 53, 15, 0.58)" />
      <circle cx={250} cy={365} r={4} fill="#FFFFFF" opacity={0.72} />
    </g>
  )
}

/** 渲染软团子、桌面小机宠与极简小猫团各自的 SVG defs。 */
export function renderMascotExtraDefs(shape: 'mochi' | 'deskbot' | 'cat', ids: MascotShapeDefIds) {
  if (shape === 'mochi') {
    return (
      <defs>
        <radialGradient id={ids.sheenId} gradientUnits="userSpaceOnUse" cx={212} cy={186} r={190}>
          <stop offset="0" stopColor="#fff" stopOpacity={0.34} />
          <stop offset="1" stopColor="#fff" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={ids.shadeId} gradientUnits="userSpaceOnUse" cx={256} cy={180} r={300}>
          <stop offset="0.62" stopColor="#000" stopOpacity={0} />
          <stop offset="1" stopColor="#000" stopOpacity={0.18} />
        </radialGradient>
        <radialGradient id={ids.rimId} gradientUnits="userSpaceOnUse" cx={256} cy={442} r={170}>
          <stop offset="0" stopColor="#fff" stopOpacity={0.22} />
          <stop offset="1" stopColor="#fff" stopOpacity={0} />
        </radialGradient>
        <clipPath id={ids.clipId}>
          <path d={MASCOT_MOCHI_BODY_PATH} />
        </clipPath>
      </defs>
    )
  }

  if (shape === 'deskbot') {
    return (
      <defs>
        <linearGradient id={ids.shellId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity={0.3} />
          <stop offset="0.5" stopColor="#fff" stopOpacity={0} />
          <stop offset="1" stopColor="#000" stopOpacity={0.18} />
        </linearGradient>
        <linearGradient id={ids.glassId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#252A36" />
          <stop offset="1" stopColor="#12151C" />
        </linearGradient>
        <clipPath id={ids.clipId}>
          <path d={MASCOT_DESKBOT_SHELL_PATH} />
        </clipPath>
      </defs>
    )
  }

  return (
    <defs>
      <radialGradient id={ids.sheenId} gradientUnits="userSpaceOnUse" cx={212} cy={198} r={185}>
        <stop offset="0" stopColor="#fff" stopOpacity={0.32} />
        <stop offset="1" stopColor="#fff" stopOpacity={0} />
      </radialGradient>
      <radialGradient id={ids.shadeId} gradientUnits="userSpaceOnUse" cx={256} cy={196} r={280}>
        <stop offset="0.62" stopColor="#000" stopOpacity={0} />
        <stop offset="1" stopColor="#000" stopOpacity={0.18} />
      </radialGradient>
      <radialGradient id={ids.rimId} gradientUnits="userSpaceOnUse" cx={256} cy={442} r={165}>
        <stop offset="0" stopColor="#fff" stopOpacity={0.18} />
        <stop offset="1" stopColor="#fff" stopOpacity={0} />
      </radialGradient>
      <clipPath id={ids.clipId}>
        <path d={MASCOT_CAT_BODY_PATH} />
      </clipPath>
    </defs>
  )
}

/** 渲染软团子、桌面小机宠与极简小猫团的主体、附属次级部件与五官图层。 */
export function renderMascotExtraShape(
  shape: 'mochi' | 'deskbot' | 'cat',
  accessories: MascotShapeAccessories,
  ids: MascotShapeDefIds,
  ballHandlers: Partial<MascotInteractHandlers>,
) {
  if (shape === 'mochi') {
    return (
      <>
        {renderMochiTopper(accessories.topper)}
        <path
          className="qf-mascot__ball"
          d={MASCOT_MOCHI_BODY_PATH}
          fill="var(--qf-mascot-body)"
          {...ballHandlers}
        />
        <g className="qf-mascot__ovs" clipPath={`url(#${ids.clipId})`} pointerEvents="none">
          <rect className="qf-mascot__ov qf-mascot__shade" x={90} y={110} width={332} height={310} fill={`url(#${ids.shadeId})`} />
          <rect className="qf-mascot__ov qf-mascot__sheen" x={90} y={110} width={332} height={310} fill={`url(#${ids.sheenId})`} />
          <rect className="qf-mascot__ov qf-mascot__rim" x={90} y={110} width={332} height={310} fill={`url(#${ids.rimId})`} />
        </g>
        <path
          className="qf-mascot__outline"
          d={MASCOT_MOCHI_BODY_PATH}
          fill="none"
          pointerEvents="none"
        />
        <g className="qf-mascot__gaze" pointerEvents="none">
          <g className="qf-mascot__gaze-track">
            <ellipse className="qf-mascot__blush" cx={164} cy={300} rx={22} ry={12} fill="var(--qf-mascot-blush)" />
            <ellipse className="qf-mascot__blush" cx={348} cy={300} rx={22} ry={12} fill="var(--qf-mascot-blush)" />
            {[
              { side: 'l', x: 208 },
              { side: 'r', x: 304 },
            ].map(({ side, x }) => (
              <g key={side} transform={`translate(${x} 268)`}>
                <g className={`qf-mascot__part qf-mascot__eye qf-mascot__eye-${side}`}>
                  <ellipse rx={18} ry={23} fill="var(--qf-mascot-eye)" />
                  <circle cx={6} cy={-7} r={6} fill="var(--qf-mascot-catchlight)" opacity="var(--qf-mascot-catchlight-opacity)" />
                  <circle cx={-5} cy={6} r={2.8} fill="var(--qf-mascot-catchlight)" opacity={0.5} />
                </g>
                <rect
                  className={`qf-mascot__lid qf-mascot__lid-${side}`}
                  x={-22}
                  y={-26}
                  width={44}
                  height={52}
                  rx={10}
                  fill="var(--qf-mascot-body)"
                />
                <path
                  className={`qf-mascot__part qf-mascot__arc qf-mascot__arc-${side}`}
                  d="M -18 6 Q 0 -18 18 6"
                  fill="none"
                  stroke="var(--qf-mascot-eye)"
                  strokeWidth={11}
                  strokeLinecap="round"
                />
              </g>
            ))}
            <path
              className="qf-mascot__mouth-happy"
              d="M 244 298 Q 256 310 268 298"
              fill="none"
              stroke="var(--qf-mascot-eye)"
              strokeWidth={7.5}
              strokeLinecap="round"
            />
            <circle className="qf-mascot__mouth-o" cx={256} cy={304} r={8} fill="var(--qf-mascot-eye)" opacity={0.88} />
          </g>
        </g>
      </>
    )
  }

  if (shape === 'deskbot') {
    const isRetro = accessories.deskbotAccessory === 'retro'
    return (
      <>
        <rect x={166} y={384} width={44} height={24} rx={12} fill="var(--qf-mascot-body)" stroke="var(--qf-mascot-outline)" strokeWidth={5} pointerEvents="none" />
        <rect x={302} y={384} width={44} height={24} rx={12} fill="var(--qf-mascot-body)" stroke="var(--qf-mascot-outline)" strokeWidth={5} pointerEvents="none" />
        {renderDeskbotTopHardware(accessories.deskbotAccessory)}
        <path
          className="qf-mascot__ball"
          d={MASCOT_DESKBOT_SHELL_PATH}
          fill="var(--qf-mascot-body)"
          {...ballHandlers}
        />
        <g className="qf-mascot__ovs" clipPath={`url(#${ids.clipId})`} pointerEvents="none">
          <path d={MASCOT_DESKBOT_SHELL_PATH} fill={`url(#${ids.shellId})`} />
        </g>
        <path
          className="qf-mascot__outline"
          d={MASCOT_DESKBOT_SHELL_PATH}
          fill="none"
          pointerEvents="none"
        />
        {isRetro ? (
          <g className="qf-mascot__retro-bezel" pointerEvents="none">
            <rect
              x={124}
              y={172}
              width={264}
              height={186}
              rx={28}
              fill="none"
              stroke="var(--qf-mascot-outline)"
              strokeWidth={7}
            />
            <rect
              x={130}
              y={178}
              width={252}
              height={174}
              rx={22}
              fill="none"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth={3}
            />
            <circle cx={366} cy={160} r={11} fill="var(--qf-mascot-glow)" opacity={0.22} />
            <circle className="qf-mascot__led" cx={366} cy={160} r={6.5} fill="var(--qf-mascot-glow)" stroke="var(--qf-mascot-outline)" strokeWidth={2} />
          </g>
        ) : null}
        <rect
          x={136}
          y={184}
          width={240}
          height={162}
          rx={isRetro ? 22 : 44}
          fill={`url(#${ids.glassId})`}
          stroke="rgba(255,255,255,0.14)"
          strokeWidth={4}
          pointerEvents="none"
        />
        <path
          d="M 164 198 L 222 198 L 166 254 L 150 238 C 150 214 156 202 164 198 Z"
          fill="#FFFFFF"
          opacity={0.08}
          pointerEvents="none"
        />
        <g className="qf-mascot__gaze" pointerEvents="none">
          <g className="qf-mascot__gaze-track">
            <g className="qf-mascot__desk-eyes-default">
              {[
                { side: 'l', x: 206 },
                { side: 'r', x: 306 },
              ].map(({ side, x }) => (
                <g key={side} transform={`translate(${x} 264)`}>
                  <g className={`qf-mascot__part qf-mascot__eye qf-mascot__eye-${side}`}>
                    <rect x={-18} y={-27} width={36} height={54} rx={18} fill="var(--qf-mascot-glow)" />
                    <circle cx={5} cy={-10} r={6} fill="#FFFFFF" opacity={0.85} />
                  </g>
                </g>
              ))}
              <g className="qf-mascot__desk-happy">
                <ellipse cx={174} cy={296} rx={14} ry={7} fill="var(--qf-mascot-blush)" opacity={0.55} />
                <ellipse cx={338} cy={296} rx={14} ry={7} fill="var(--qf-mascot-blush)" opacity={0.55} />
                <path d="M 186 270 Q 206 242 226 270" fill="none" stroke="var(--qf-mascot-glow)" strokeWidth={12} strokeLinecap="round" />
                <path d="M 286 270 Q 306 242 326 270" fill="none" stroke="var(--qf-mascot-glow)" strokeWidth={12} strokeLinecap="round" />
              </g>
            </g>
            <g className="qf-mascot__desk-sleep" stroke="var(--qf-mascot-glow)" strokeWidth={10} strokeLinecap="round" fill="none">
              <path d="M 188 270 Q 206 278 224 270" />
              <path d="M 288 270 Q 306 278 324 270" />
            </g>
            <g className="qf-mascot__desk-poke" stroke="var(--qf-mascot-glow)" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" fill="none">
              <path d="M 190 248 L 218 264 L 190 280" />
              <path d="M 322 248 L 294 264 L 322 280" />
            </g>
            <g className="qf-mascot__desk-think-dots" fill="var(--qf-mascot-glow)">
              <circle cx={230} cy={322} r={5} />
              <circle cx={256} cy={322} r={5} />
              <circle cx={282} cy={322} r={5} />
            </g>
            <g className="qf-mascot__desk-work-bar">
              <rect x={234} y={318} width={44} height={8} rx={4} fill="var(--qf-mascot-glow)" opacity={0.9} />
            </g>
            <g className="qf-mascot__desk-wait">
              <path
                d="M 248 310 C 248 302 264 301 264 309 C 264 314 256 315 256 320"
                fill="none"
                stroke="#FBBF24"
                strokeWidth={5.5}
                strokeLinecap="round"
              />
              <circle cx={256} cy={328} r={3.2} fill="#FBBF24" />
            </g>
          </g>
        </g>
      </>
    )
  }

  return (
    <>
      <g className="qf-mascot__tail" pointerEvents="none">
        <path
          d="M 366 364 C 424 364 456 322 442 276 C 436 258 416 260 416 278 C 416 306 398 332 362 336 Z"
          fill="var(--qf-mascot-body)"
          stroke="var(--qf-mascot-outline)"
          strokeWidth={5}
          strokeLinejoin="round"
        />
      </g>
      {renderCatEars(accessories.catAccessory)}
      <path
        className="qf-mascot__ball"
        d={MASCOT_CAT_BODY_PATH}
        fill="var(--qf-mascot-body)"
        {...ballHandlers}
      />
      <g className="qf-mascot__ovs" clipPath={`url(#${ids.clipId})`} pointerEvents="none">
        <rect className="qf-mascot__ov qf-mascot__shade" x={90} y={130} width={332} height={290} fill={`url(#${ids.shadeId})`} />
        <rect className="qf-mascot__ov qf-mascot__sheen" x={90} y={130} width={332} height={290} fill={`url(#${ids.sheenId})`} />
        <rect className="qf-mascot__ov qf-mascot__rim" x={90} y={130} width={332} height={290} fill={`url(#${ids.rimId})`} />
      </g>
      <path
        className="qf-mascot__outline"
        d={MASCOT_CAT_BODY_PATH}
        fill="none"
        pointerEvents="none"
      />
      <g className="qf-mascot__gaze" pointerEvents="none">
        <g className="qf-mascot__gaze-track">
          <ellipse className="qf-mascot__blush" cx={164} cy={306} rx={22} ry={11} fill="var(--qf-mascot-blush)" />
          <ellipse className="qf-mascot__blush" cx={348} cy={306} rx={22} ry={11} fill="var(--qf-mascot-blush)" />
          {[
            { side: 'l', x: 206 },
            { side: 'r', x: 306 },
          ].map(({ side, x }) => (
            <g key={side} transform={`translate(${x} 276)`}>
              <g className={`qf-mascot__part qf-mascot__eye qf-mascot__eye-${side}`}>
                <ellipse rx={19} ry={22} fill="var(--qf-mascot-eye)" />
                <circle cx={6} cy={-6} r={6} fill="var(--qf-mascot-catchlight)" opacity="var(--qf-mascot-catchlight-opacity)" />
              </g>
              <rect
                className={`qf-mascot__lid qf-mascot__lid-${side}`}
                x={-24}
                y={-26}
                width={48}
                height={52}
                rx={10}
                fill="var(--qf-mascot-body)"
              />
              <path
                className={`qf-mascot__part qf-mascot__arc qf-mascot__arc-${side}`}
                d="M -18 6 Q 0 -18 18 6"
                fill="none"
                stroke="var(--qf-mascot-eye)"
                strokeWidth={11}
                strokeLinecap="round"
              />
            </g>
          ))}
          <path
            className="qf-mascot__cat-mouth"
            d="M 244 300 Q 250 307 256 300 Q 262 307 268 300"
            fill="none"
            stroke="var(--qf-mascot-eye)"
            strokeWidth={6}
            strokeLinecap="round"
            opacity={0.72}
          />
          <circle className="qf-mascot__mouth-o" cx={256} cy={309} r={7.5} fill="var(--qf-mascot-eye)" opacity={0.88} />
        </g>
      </g>
      {accessories.catAccessory === 'bell' ? renderCatBell() : null}
    </>
  )
}
