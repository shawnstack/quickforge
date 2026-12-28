import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readAppSource } from './helpers/app-source'
import { BotMascot } from '@/components/bots/mascot/BotMascot'
import {
  MASCOT_DURATIONS,
  MASCOT_EYE_SHAPE,
  MASCOT_PALETTES,
  MASCOT_STATE_LABELS_ZH,
} from '@/components/bots/mascot/mascot-geometry'
import { MASCOT_INTERACTIVE_STATES } from '@/components/bots/mascot/mascot-interactions'
import { containsPraise } from '@/components/bots/mascot/use-mascot-actions'
import {
  resolveMascotBodyTone,
  resolveMascotState,
  resolveMascotTitle,
  type MascotSignals,
} from '@/components/bots/mascot/mascot-state'
import { appTranslations, applyAppLanguageFromSnapshot, getAppLanguage } from '@/lib/i18n'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const repoPath = (relative: string) => join(REPO_ROOT, relative)
const readRepoFile = (relative: string) => readFileSync(repoPath(relative), 'utf8')

const css = readRepoFile('src/components/bots/mascot/mascot-anim.css')
const strollCss = readRepoFile('src/components/bots/mascot/mascot-stroll.css')
const componentSource = readRepoFile('src/components/bots/mascot/BotMascot.tsx')
const symbolsSource = readRepoFile('src/components/bots/mascot/mascot-symbols.tsx')

describe('resolveMascotState', () => {
  const base: MascotSignals = {}

  it('默认为待机', () => {
    expect(resolveMascotState(base)).toBe('idle')
  })

  it('正在输出 → 思考', () => {
    expect(resolveMascotState({ ...base, streaming: true })).toBe('thinking')
  })

  it('工具执行中压过流式状态 → 干活', () => {
    expect(resolveMascotState({ ...base, streaming: true, toolRunning: true })).toBe('working')
  })

  it('等审批/等回答压过一切运行态 → 等待确认（waiting）', () => {
    expect(resolveMascotState({ ...base, streaming: true, toolRunning: true, waitingForUser: true }))
      .toBe('waiting')
  })

  it('出错优先级最高，压过等待确认 → alert', () => {
    expect(resolveMascotState({ error: 'boom', waitingForUser: true, streaming: true })).toBe('alert')
  })

  it('刚完成 → 开心；心跳关掉 → 犯困', () => {
    expect(resolveMascotState({ justCompleted: true })).toBe('happy')
    expect(resolveMascotState({ paused: true })).toBe('sleepy')
  })

  it('空字符串错误不算出错', () => {
    expect(resolveMascotState({ error: '' })).toBe('idle')
  })
})

describe('吉祥物动画样式契约', () => {
  it('每个状态都有身体动画；有眼睛动作的状态左右眼共用一套', () => {
    for (const state of Object.keys(MASCOT_DURATIONS)) {
      expect(css).toContain(`@keyframes qf-mascot-body-${state}`)
    }
    for (const state of ['idle', 'thinking', 'working', 'sleepy', 'waiting', 'alert']) {
      expect(css).toContain(`@keyframes qf-mascot-eye-${state}`)
      expect(css).toContain(`.qf-mascot[data-state='${state}'] .qf-mascot__eye-l,`)
      expect(css).toContain(`.qf-mascot[data-state='${state}'] .qf-mascot__eye-r {`)
    }
  })

  it('每个状态的动画时长与几何数据一致', () => {
    for (const [state, seconds] of Object.entries(MASCOT_DURATIONS)) {
      expect(css).toContain(
        `.qf-mascot[data-state='${state}'] .qf-mascot__body { animation: qf-mascot-body-${state} ${seconds.toFixed(2)}s `,
      )
    }
  })

  it('物理锚点在球底 (256, 408)，待机收敛为轻柔呼吸不叠加外层 breathe，不再分小尺寸增强版', () => {
    expect(css).toContain('.qf-mascot__body { transform-box: view-box; transform-origin: 256px 408px; }')
    expect(css).toContain('qf-mascot-body-idle 3.60s ease-in-out infinite')
    expect(css).toContain('qf-mascot-body-happy 0.90s cubic-bezier(.3,0,.2,1) infinite')
    expect(css).toContain('50%       { transform: translateY(0) scale(0.99, 1.022); }')
    expect(css).not.toContain('translateY(-30px) scale(0.92, 1.10)')
    expect(css).toContain(".qf-mascot[data-state]:not([data-state='idle']) { animation: qf-mascot-breathe")
    expect(css).toContain('38%       { transform: translateY(-52px) scale(0.88, 1.14); }')
    expect(css).not.toContain('-small')
    expect(css).not.toContain('data-size')
    expect(componentSource).not.toContain('data-size')
  })

  it('sleepy 眨眼首尾无缝闭合，wave 一次性播放不循环闪帧', () => {
    const sleepyEyeMatch = /@keyframes qf-mascot-eye-sleepy\s*\{([\s\S]*?)\r?\n\}/.exec(css)
    expect(sleepyEyeMatch?.[1]).toContain('0%, 18%   { transform: scaleY(1); }')
    expect(sleepyEyeMatch?.[1]).toContain('100%      { transform: scaleY(1); }')
    expect(css).toContain(
      ".qf-mascot[data-state='wave'] .qf-mascot__body { animation: qf-mascot-body-wave 3.40s cubic-bezier(.3,0,.4,1) 1 forwards; }",
    )
    expect(css).not.toContain('qf-mascot-body-wave 3.40s cubic-bezier(.3,0,.4,1) infinite')
  })

  it('默认墨黑配色在深色主题下换成白身黑眼，并同步外部符号对比度变量', () => {
    expect(css).toContain(
      ".dark .qf-mascot[data-look='default'] { --qf-mascot-body: #FFFFFF; --qf-mascot-eye: #0B0B0C; --qf-mascot-sym: #FFFFFF; }",
    )
    expect(css).toContain(".qf-mascot__outline { stroke: rgba(0, 0, 0, 0.12); stroke-width: 3; }")
    expect(css).toContain(".dark .qf-mascot__outline { stroke: rgba(255, 255, 255, 0.16); }")
    expect(css).toContain(".qf-mascot[data-body-tone='light'] { --qf-mascot-sym: var(--foreground, #18181B); }")
    expect(css).toContain(".dark .qf-mascot[data-body-tone='dark'] { --qf-mascot-sym: var(--foreground, #F4F4F5); }")
    expect(componentSource).toContain("data-look={isDefaultLook ? 'default' : undefined}")
  })

  it('减弱动效与「关掉动画」都停在静态姿态', () => {
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('.qf-mascot--static')
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/)
  })

  it('弯月眼只在开心状态显示', () => {
    expect(css).toContain(".qf-mascot[data-state='happy'] .qf-mascot__arc { display: block; }")
    expect(css).toContain(".qf-mascot[data-state='happy'] .qf-mascot__eye { display: none; }")
  })
})

describe('尺寸下限：球径太小就看不出 squash & stretch', () => {
  const BALL_RATIO = 300 / 512
  const ballDiameter = (source: string) => {
    const size = Number(/<BotMascot[\s\S]{0,600}?size=\{(\d+)\}/.exec(source)?.[1])
    expect(Number.isFinite(size), '没找到 BotMascot 的 size').toBe(true)
    return size * BALL_RATIO
  }

  it('输入框那只的球径不小于 46px（给过 64 → 37px，用户反馈「不如设计稿生动」）', () => {
    const composerMascotSource = readRepoFile('src/components/bots/mascot/ComposerBotMascot.tsx')
    expect(ballDiameter(composerMascotSource)).toBeGreaterThanOrEqual(46)
  })

  it('侧栏行首那只比原来的状态圆点大，但仍只当「在动」的指示（球径 < 20px）', () => {
    const listSource = readRepoFile('src/components/bots/BotSidebarList.tsx')
    const diameter = ballDiameter(listSource)
    expect(diameter).toBeGreaterThan(10)
    expect(diameter).toBeLessThan(20)
  })
})

describe('在输入框顶上溜达', () => {
  it('走路是可用的状态之一', () => {
    expect(Object.keys(MASCOT_DURATIONS)).toContain('walk')
    expect(css).toContain('@keyframes qf-mascot-body-walk')
  })

  it('溜达是横向位移，而且只播一次（什么时候播由 useMascotStroll 决定）', () => {
    expect(strollCss).toContain('@keyframes qf-mascot-stroll')
    expect(strollCss).toContain('translateX')
    expect(strollCss).toMatch(/animation: qf-mascot-stroll 9s ease-in-out 1;/)
    expect(strollCss).not.toContain('infinite')
  })

  it('减弱动效时溜达也停', () => {
    expect(strollCss).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/)
  })

  it('空闲不再被强行切成走路，只有散步窗口里才演 walk', () => {
    const appSource = readAppSource()
    const composerMascotSource = readRepoFile('src/components/bots/mascot/ComposerBotMascot.tsx')
    expect(appSource).not.toContain("mascotState === 'idle' ? 'walk'")
    expect(composerMascotSource).toContain('useMascotStroll(botMode && mascotState')
    expect(composerMascotSource).toContain("state={mascotStrolling ? 'walk' : mascotAction ?? mascotState}")
    expect(composerMascotSource).toContain('stroll={mascotStrolling}')
  })

  it('两次散步之间留了 45s 安静期，首次进入延迟 12s 再走', () => {
    const hookSource = readRepoFile('src/components/bots/mascot/use-mascot-stroll.ts')
    expect(hookSource).toContain('MASCOT_STROLL_GAP_MS = 45_000')
    expect(hookSource).toContain('MASCOT_STROLL_DURATION_MS = 9_000')
    expect(hookSource).toContain('MASCOT_STROLL_FIRST_DELAY_MS = 12_000')
    expect(hookSource).toContain('scheduleWalk(MASCOT_STROLL_FIRST_DELAY_MS)')
    expect(hookSource).toContain('prefers-reduced-motion: reduce')
    expect(strollCss).toContain("[data-strolling='true'][data-interacting='true']")
    expect(strollCss).toContain('animation-play-state: paused;')
  })

  it('传了 stroll 就常驻包裹层，只切 data 属性；关掉动画时不溜达', () => {
    expect(componentSource).toContain("className=\"qf-mascot-stroll\"")
    expect(componentSource).toContain("data-strolling={stroll && animated ? 'true' : 'false'}")
    expect(componentSource).not.toContain('if (!stroll) return svg')
    expect(componentSource).toContain('if (stroll === undefined) return svg')
  })
})

describe('BotMascot 组件', () => {
  it('把状态挂成 data-state，并支持静态开关', () => {
    expect(componentSource).toContain('data-state={state}')
    expect(componentSource).toContain("'qf-mascot--static'")
  })

  it('颜色走 CSS 变量，换色不需要重新生成素材', () => {
    expect(componentSource).toContain("'--qf-mascot-body': body")
    expect(componentSource).toContain("'--qf-mascot-eye': eye")
    expect(componentSource).toContain('fill="var(--qf-mascot-body)"')
    expect(componentSource).toContain('fill="var(--qf-mascot-eye)"')
  })

  it('渲染几何来自生成数据，而不是手抄数字', () => {
    expect(componentSource).toContain('MASCOT_BODY_SHAPE')
    expect(componentSource).toContain('MASCOT_EYE_SHAPE')
    expect(componentSource).toContain('MASCOT_ARC')
  })

  it('预设配色覆盖八套，且都带两色', () => {
    expect(MASCOT_PALETTES).toHaveLength(8)
    for (const palette of MASCOT_PALETTES) {
      expect(palette.body).toMatch(/^#[0-9A-F]{6}$/)
      expect(palette.eye).toMatch(/^#[0-9A-F]{6}$/)
    }
  })
})

describe('互动动作（hover / poke / dizzy）', () => {
  it('互动关键帧与绑定规则齐全，全部挂在 data-interact 上', () => {
    for (const name of [
      'body-hover', 'eye-hover', 'body-hover-exit', 'eye-hover-exit',
      'body-poke', 'eye-poke', 'body-dizzy', 'dizzy-eye-l', 'dizzy-eye-r',
    ]) {
      expect(css).toContain(`@keyframes qf-mascot-${name}`)
    }
    expect(css).toContain("[data-interact='hover'] .qf-mascot__body { animation: qf-mascot-body-hover 0.45s ease-out forwards; }")
    expect(css).toContain("[data-interact='poke'] .qf-mascot__body { animation: qf-mascot-body-poke 0.60s cubic-bezier(.3,0,.4,1) 1; }")
    expect(css).toContain("[data-interact='dizzy'] .qf-mascot__eye-l { animation: qf-mascot-dizzy-eye-l 1.50s linear 1; }")
  })

  it('互动规则写在状态规则之后（同特异度，靠顺序在互动期间盖住状态动画）', () => {
    expect(css.indexOf("[data-interact='hover'] .qf-mascot__body")).toBeGreaterThan(
      css.indexOf("[data-state='idle'] .qf-mascot__body"),
    )
  })

  it('事件只挂在球本体上（空白处穿透）；减弱动效时互动也停', () => {
    expect(css).toContain('.qf-mascot.qf-mascot--interactive { pointer-events: none; }')
    expect(css).toContain('.qf-mascot.qf-mascot--interactive .qf-mascot__ball { pointer-events: auto; cursor: pointer; }')
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*\[data-interact\] \.qf-mascot__body[\s\S]*animation: none/)
  })

  it('组件只在允许的状态（待机/犯困/溜达）响应互动，事件挂在球上', () => {
    expect(MASCOT_INTERACTIVE_STATES).toEqual(['idle', 'sleepy', 'walk'])
    expect(componentSource).toContain('MASCOT_INTERACTIVE_STATES.includes(state)')
    expect(componentSource).toContain('Boolean(interactive) && animated')
    expect(componentSource).toContain("data-interact={interact ?? undefined}")
    expect(componentSource).toContain("interactive && 'qf-mascot--interactive'")
    expect(componentSource).toContain('className="qf-mascot__ball"')
    expect(componentSource).toContain('{...ballHandlers}')
  })

  it('互动给输入框上方那只与设置试玩橱窗；侧栏行不加', () => {
    const composerMascotSource = readRepoFile('src/components/bots/mascot/ComposerBotMascot.tsx')
    expect(composerMascotSource).toMatch(/<BotMascot[\s\S]{0,1200}?interactive/)
    const listSource = readRepoFile('src/components/bots/BotSidebarList.tsx')
    expect(listSource).not.toContain('interactive')
    const dialogsSource = readRepoFile('src/components/bots/BotDialogs.tsx')
    expect(dialogsSource).toContain('data-mascot-playground')
  })
})

describe('表情增强：豆豆眼 / 东张西望 / 状态小符号', () => {
  it('眼型是验收定稿的豆豆眼：18×32，位置上移到 262', () => {
    expect(MASCOT_EYE_SHAPE).toEqual({ dx: 46, cy: 262, rx: 18, ry: 32 })
  })

  it('张望挂在 data-ambient 上：一次性 3.3s，只动 tilt/gaze 两个附加层', () => {
    for (const name of ['tilt-look', 'gaze-look', 'quest-look']) {
      expect(css).toContain(`@keyframes qf-mascot-${name}`)
    }
    expect(css).toContain(
      "[data-ambient='look'] .qf-mascot__tilt { animation: qf-mascot-tilt-look 3.30s ease-in-out 1; }",
    )
    expect(css).toContain(
      "[data-ambient='look'] .qf-mascot__gaze { animation: qf-mascot-gaze-look 3.30s ease-in-out 1; }",
    )
  })

  it('八个状态符号的关键帧与绑定齐全（轻语微气泡 … ? !! ♡♡ 汗滴 zZ 星芒! 晕环星星）', () => {
    for (const name of [
      'sym-float', 'sym-tail-pop', 'sym-dot', 'sym-z', 'sym-bang',
      'sym-heart', 'sym-heart-2', 'sym-sweat', 'sym-poke', 'sym-star-orbit', 'sym-quest-wait',
    ]) {
      expect(css).toContain(`@keyframes qf-mascot-${name}`)
    }
    expect(css).toContain('.qf-mascot__sym { display: none; }')
    expect(css).toContain('.qf-mascot__sym-dizzy-orbit { transform-box: view-box; transform-origin: 256px 56px; }')
    expect(css).toContain("[data-state='thinking'] .qf-mascot__sym-dots")
    expect(css).toContain("[data-state='thinking'] .qf-mascot__sym-dots-float")
    expect(css).toContain("[data-state='thinking'] .qf-mascot__sym-dot-1")
    expect(css).toContain("[data-state='sleepy'] .qf-mascot__sym-zz")
    expect(css).toContain("[data-state='alert'] .qf-mascot__sym-bang")
    expect(css).toContain("[data-state='happy'] .qf-mascot__sym-heart")
    expect(css).toContain("[data-state='happy'] .qf-mascot__sym-heart-1")
    expect(css).toContain("[data-state='happy'] .qf-mascot__sym-heart-2")
    expect(css).toContain("[data-state='working'] .qf-mascot__sym-sweat")
    expect(css).toContain("[data-interact='poke'] .qf-mascot__sym-poke")
    expect(css).toContain("[data-interact='dizzy'] .qf-mascot__sym-dizzy")
    expect(css).toContain("[data-ambient='look'] .qf-mascot__sym-quest")
    expect(css).toContain("[data-state='waiting'] .qf-mascot__sym-quest")
  })

  it('符号与张望遵守「关掉动画」和「减弱动效」', () => {
    expect(css).toContain(
      '.qf-mascot.qf-mascot--static .qf-mascot__sym { display: none !important; }',
    )
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.qf-mascot__sym \* \{ animation: none/)
  })

  it('组件：tilt/gaze 常驻，符号只在开互动且开动画时渲染（汗滴贴身体、空中浮标独立在 body 外层）', () => {
    expect(componentSource).toContain('qf-mascot__tilt')
    expect(componentSource).toContain('qf-mascot__gaze')
    expect(componentSource).toContain('MASCOT_LOOK_STATES.includes(state)')
    expect(componentSource).toContain('data-ambient={ambient ?? undefined}')
    expect(componentSource).toContain('const showSymbols = Boolean(interactive) && animated')
    expect(componentSource).toContain('{showSymbols && (')
    expect(componentSource).toContain('renderMascotBodySymbols(shape)')
    expect(componentSource).toContain('renderMascotAirSymbols(shape)')
    expect(symbolsSource).not.toContain('--qf-mascot-eye')
    expect(symbolsSource).toContain('var(--qf-mascot-sweat-fg)')
  })
})

describe('动作组（peek / wave / stretch / yawn / pleased / surprise）', () => {
  it('六个动作都有身体动画，带眼睛动作的左右眼共用一套', () => {
    for (const state of ['peek', 'wave', 'stretch', 'yawn', 'pleased', 'surprise']) {
      expect(MASCOT_DURATIONS).toHaveProperty(state)
      expect(css).toContain(`@keyframes qf-mascot-body-${state}`)
      expect(css).toContain(
        `.qf-mascot[data-state='${state}'] .qf-mascot__body { animation: qf-mascot-body-${state} ${MASCOT_DURATIONS[state as keyof typeof MASCOT_DURATIONS].toFixed(2)}s `,
      )
    }
    for (const state of ['peek', 'stretch', 'yawn', 'surprise']) {
      expect(css).toContain(`@keyframes qf-mascot-eye-${state}`)
    }
    expect(css).toContain("[data-state='wave'] .qf-mascot__eye { display: none; }")
    expect(css).toContain("[data-state='wave'] .qf-mascot__arc { display: block; }")
    expect(css).toContain("[data-state='pleased'] .qf-mascot__arc { display: block; }")
  })

  it('surprise 走连点彩蛋：data-interact 绑定复用状态关键帧一次性播放', () => {
    expect(css).toContain("[data-interact='surprise'] .qf-mascot__body { animation: qf-mascot-body-surprise 1.20s cubic-bezier(.2,0,.3,1) 1; }")
    expect(css).toContain("[data-interact='surprise'] .qf-mascot__eye-l,")
  })

  it('被夸（pleased）也冒心，时长与回答完成的 happy 窗口对齐', () => {
    expect(css).toContain("[data-state='pleased'] .qf-mascot__sym-heart")
    expect(MASCOT_DURATIONS.pleased).toBe(1.8)
    expect(MASCOT_DURATIONS.wave).toBe(3.4)
  })

  it('动作组的中文名齐全（aria-label 用）', () => {
    for (const name of ['偷看打字', '打招呼', '伸懒腰', '打哈欠', '被夸', '惊讶']) {
      expect(Object.values(MASCOT_STATE_LABELS_ZH)).toContain(name)
    }
  })

  it('夸奖词表：命中夸奖、且避开否定语境的单字误报', () => {
    expect(containsPraise('谢谢，这个方案很棒')).toBe(true)
    expect(containsPraise('THANK you so much')).toBe(true)
    expect(containsPraise('good job!')).toBe(true)
    expect(containsPraise('这个不好，重做')).toBe(false)
    expect(containsPraise('帮我看看这个文件')).toBe(false)
  })

  it('小动作只挂在输入框上方那只，且不抢业务状态（walk > action > mascotState）', () => {
    const composerMascotSource = readRepoFile('src/components/bots/mascot/ComposerBotMascot.tsx')
    expect(composerMascotSource).toContain("state={mascotStrolling ? 'walk' : mascotAction ?? mascotState}")
    const hookSource = readRepoFile('src/components/bots/mascot/use-mascot-actions.ts')
    expect(hookSource).toContain("businessState === 'idle' && !strolling")
    expect(hookSource).toContain("pendingPraise && businessState === 'happy'")
    expect(hookSource).toContain('MASCOT_PEEK_LINGER_MS')
    expect(hookSource).toContain('.quickforge-composer')
    expect(hookSource).toContain('containsPraise')
  })
})

describe('BotMascot 设计评审回归项', () => {
  it('同页渲染多个 BotMascot（覆盖 4 种形态）时，各自 <defs> ID 互不冲突且与 url(#...) 引用一一对应', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(BotMascot, { size: 18, look: { shape: 'mochi', animated: false } }),
        createElement(BotMascot, { size: 24, state: 'idle', look: { shape: 'deskbot' }, quietIdle: true }),
        createElement(BotMascot, { size: 44, state: 'happy', look: { shape: 'cat' } }),
        createElement(BotMascot, { size: 79, state: 'thinking', look: { shape: 'classic' }, interactive: true }),
      ),
    )
    const svgs = html.match(/<svg[\s\S]*?<\/svg>/g) ?? []
    expect(svgs).toHaveLength(4)

    const allDefIds: string[] = []
    for (const svg of svgs) {
      const defIds = [...svg.matchAll(/<(?:radialGradient|linearGradient|clipPath)[^>]*\sid="([^"]+)"/g)].map((m) => m[1])
      expect(defIds.length).toBeGreaterThanOrEqual(3)
      allDefIds.push(...defIds)

      const urlRefs = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1])
      expect(urlRefs).toHaveLength(defIds.length)
      for (const ref of urlRefs) {
        expect(defIds).toContain(ref)
      }
    }
    expect(new Set(allDefIds).size).toBe(allDefIds.length)
  })

  it('侧栏小号待机静止（quietIdle）与静态态保留接触阴影不隐藏', () => {
    const idleHtml = renderToStaticMarkup(createElement(BotMascot, { state: 'idle', size: 24, quietIdle: true }))
    const workingHtml = renderToStaticMarkup(createElement(BotMascot, { state: 'working', size: 24, quietIdle: true }))
    expect(idleHtml).toContain('qf-mascot--static')
    expect(idleHtml).toContain('qf-mascot__shadow')
    expect(workingHtml).not.toContain('qf-mascot--static')

    expect(css).not.toMatch(/\.qf-mascot--static\s+\.qf-mascot__shadow[^}]*display:\s*none/)
    expect(css).not.toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*\.qf-mascot__shadow[^}]*display:\s*none/)
    expect(css).toMatch(/\.qf-mascot\.qf-mascot--static\s+\.qf-mascot__shadow[\s\S]*?animation:\s*none\s*!important/)

    const sidebarListSource = readRepoFile('src/components/bots/BotSidebarList.tsx')
    expect(sidebarListSource).toContain('quietIdle')

    const headerNavSource = readRepoFile('src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx')
    expect(headerNavSource).toContain('<BotMascot size={18} look={{ animated: false }}')
  })

  it('深浅主题对比度兜底：球体微描边 + 按亮度设置 data-body-tone + 轻语微气泡语义色', () => {
    expect(resolveMascotBodyTone('#FFFFFF')).toBe('light')
    expect(resolveMascotBodyTone('#F2C94C')).toBe('light')
    expect(resolveMascotBodyTone('#0B0B0C')).toBe('dark')
    expect(resolveMascotBodyTone('#2C3E70')).toBe('dark')
    expect(resolveMascotBodyTone('#EF8A3C')).toBe('mid')

    const whiteHtml = renderToStaticMarkup(
      createElement(BotMascot, {
        state: 'thinking',
        size: 79,
        look: { body: '#FFFFFF', eye: '#0B0B0C', animated: true },
        interactive: true,
      }),
    )
    expect(whiteHtml).toContain('data-body-tone="light"')
    expect(whiteHtml).toContain('class="qf-mascot__outline"')
    expect(whiteHtml).toContain('var(--qf-mascot-bubble-bg)')
    expect(whiteHtml).toContain('qf-mascot__sym-sweat')
    expect(whiteHtml).toContain('var(--qf-mascot-sweat-fg)')
    expect(whiteHtml).toContain('fill="var(--qf-mascot-eye)"')
  })

  it('输入框大宠物传入状态 title（14 状态全量国际化，英文下不露中文）与小机宠颜色标签', () => {
    const previousLang = getAppLanguage()
    try {
      applyAppLanguageFromSnapshot('en')
      expect(resolveMascotTitle('alert', { error: 'boom' })).toBe(appTranslations.en.botMascotStateError)
      expect(resolveMascotTitle('waiting')).toBe(appTranslations.en.botMascotStateWaiting)
      expect(resolveMascotTitle('alert', { waitingForUser: true })).toBe(appTranslations.en.botMascotStateWaiting)
      for (const state of Object.keys(MASCOT_DURATIONS) as Array<keyof typeof MASCOT_DURATIONS>) {
        const label = resolveMascotTitle(state)
        expect(label).toBeTruthy()
        expect(label).not.toMatch(/[\u4e00-\u9fff]/)
      }

      applyAppLanguageFromSnapshot('zh')
      expect(resolveMascotTitle('alert', { error: 'boom' })).toBe(appTranslations.zh.botMascotStateError)
      expect(resolveMascotTitle('waiting')).toBe(appTranslations.zh.botMascotStateWaiting)
      expect(resolveMascotTitle('thinking')).toBe(MASCOT_STATE_LABELS_ZH.thinking)
    } finally {
      applyAppLanguageFromSnapshot(previousLang)
    }

    const titledHtml = renderToStaticMarkup(createElement(BotMascot, { state: 'thinking', size: 79, title: '思考' }))
    expect(titledHtml).toContain('role="img"')
    expect(titledHtml).toContain('aria-label="思考"')
    expect(titledHtml).toContain('<title>思考</title>')

    const appSource = readAppSource()
    const composerMascotSource = readRepoFile('src/components/bots/mascot/ComposerBotMascot.tsx')
    expect(composerMascotSource).toContain('resolveMascotTitle')
    expect(composerMascotSource).toContain('title={composerMascotTitle}')
    expect(appSource).toContain('onActionClick={handleComposerMascotActionClick}')

    const appearanceSource = readRepoFile('src/components/bots/BotMascotAppearanceControls.tsx')
    expect(appearanceSource).toContain("mascotDraft.shape === 'deskbot' ? 'botMascotScreenGlow' : 'botMascotEye'")
    expect(appTranslations.en.botMascotScreenGlow).toBe('Screen glow')
    expect(appTranslations.zh.botMascotScreenGlow).toBe('屏幕光色')
  })

  it('8 套预设色板均有中英文名称，设置弹窗不直接暴露英文 id', () => {
    const keys = [
      'botMascotPaletteInk',
      'botMascotPaletteInverse',
      'botMascotPaletteIndigo',
      'botMascotPaletteTangerine',
      'botMascotPaletteMint',
      'botMascotPaletteGrape',
      'botMascotPaletteButter',
      'botMascotPaletteSlate',
    ] as const
    expect(keys).toHaveLength(MASCOT_PALETTES.length)
    for (const key of keys) {
      expect(appTranslations.en[key]).toBeTruthy()
      expect(appTranslations.zh[key]).toBeTruthy()
      expect(appTranslations.zh[key]).not.toBe(appTranslations.en[key])
    }
    const appearanceSource = readRepoFile('src/components/bots/BotMascotAppearanceControls.tsx')
    expect(appearanceSource).toContain('PALETTE_LABEL_KEYS')
    expect(appearanceSource).not.toContain('aria-label={palette.id}')
    expect(appearanceSource).not.toContain('title={palette.id}')
  })

  it('旧 BotAvatar 组件及样式已清理', () => {
    expect(existsSync(repoPath('src/components/bots/BotAvatar.tsx'))).toBe(false)
    expect(existsSync(repoPath('src/components/bots/bot-avatar.css'))).toBe(false)
  })
})
