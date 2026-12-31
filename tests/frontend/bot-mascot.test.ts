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
  it('14 个状态全部具备身体关键帧，且动画时长与几何数据一致', () => {
    for (const [state, seconds] of Object.entries(MASCOT_DURATIONS)) {
      expect(css).toContain(`@keyframes qf-mascot-body-${state}`)
      expect(css).toContain(
        `.qf-mascot[data-state='${state}'] .qf-mascot__body { animation: qf-mascot-body-${state} ${seconds.toFixed(2)}s `,
      )
    }
  })

  it('猫猫/纸面锚点在底边 (60, 95)、光核锚点在圆心 (60, 60)，wave 一次性播放不循环闪帧', () => {
    expect(css).toContain('.qf-mascot__body { transform-box: view-box; transform-origin: 60px 95px; }')
    expect(css).toContain('.qf-mascot__body--orb { transform-origin: 60px 60px; }')
    expect(css).toContain(
      ".qf-mascot[data-state='wave'] .qf-mascot__body { animation: qf-mascot-body-wave 3.40s cubic-bezier(.3,0,.4,1) 1 forwards; }",
    )
    expect(css).not.toContain('qf-mascot-body-wave 3.40s cubic-bezier(.3,0,.4,1) infinite')
  })

  it('深浅主题与纸面质感变量成对齐全，极简黑猫在暗色下自动转温润瓷白防融底', () => {
    expect(css).toContain('.qf-mascot[data-coat=\'ink\']')
    expect(css).toContain('.dark .qf-mascot[data-coat=\'ink\']')
    expect(css).toContain('--qf-m-orb-blend: multiply;')
    expect(css).toContain('--qf-m-orb-blend: screen;')
    expect(css).toContain(".qf-mascot[data-state='waiting']")
    expect(css).toContain(".qf-mascot[data-state='alert']")
  })

  it('减弱动效与「关掉动画」都停在静态姿态', () => {
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('.qf-mascot--static')
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation: none/)
  })

  it('思考态保持单侧凝神微倾与定向抬眼凝思，不左右甩头或东张西望', () => {
    const bodyBlock = /@keyframes qf-mascot-body-thinking\s*\{([\s\S]*?)\r?\n\}/.exec(css)?.[1] ?? ''
    const gazeBlock = /@keyframes qf-mascot-gaze-thinking\s*\{([\s\S]*?)\r?\n\}/.exec(css)?.[1] ?? ''
    expect(bodyBlock).toContain('rotate(-')
    expect(bodyBlock).not.toMatch(/rotate\(\s*\d/)
    expect(gazeBlock).not.toMatch(/translate\(\s*-/)
    expect(css).toContain('@keyframes qf-mascot-eye-thinking')
    expect(css).toContain('@keyframes qf-mascot-tail-thinking')
  })

  it('弯月笑眼在 happy / wave / pleased 状态显示', () => {
    expect(css).toContain(".qf-mascot[data-state='happy'] .qf-mascot__eyes-happy")
    expect(css).toContain(".qf-mascot[data-state='wave'] .qf-mascot__eyes-happy")
    expect(css).toContain(".qf-mascot[data-state='pleased'] .qf-mascot__eyes-happy")
  })
})

describe('在输入框顶上溜达与差异化站位', () => {
  it('走路是可用的状态之一', () => {
    expect(Object.keys(MASCOT_DURATIONS)).toContain('walk')
    expect(css).toContain('@keyframes qf-mascot-body-walk')
  })

  it('溜达是横向位移且只播一次，并按 ledge / float 站位微调贴边与悬空', () => {
    expect(strollCss).toContain('@keyframes qf-mascot-stroll')
    expect(strollCss).toContain('translateX')
    expect(strollCss).toMatch(/animation: qf-mascot-stroll 9s ease-in-out 1;/)
    expect(strollCss).not.toContain('infinite')
    expect(strollCss).toContain(".qf-mascot-stroll[data-stance='ledge']")
    expect(strollCss).toContain(".qf-mascot-stroll[data-stance='float']")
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
    expect(componentSource).toContain('className="qf-mascot-stroll"')
    expect(componentSource).toContain("data-strolling={stroll && animated ? 'true' : 'false'}")
    expect(componentSource).toContain('if (stroll === undefined) return svg')
  })
})

describe('BotMascot 组件与互动', () => {
  it('把状态、系列、形态与站位挂成 data 属性，颜色走 CSS 变量', () => {
    expect(componentSource).toContain('data-series={series}')
    expect(componentSource).toContain('data-shape={shape}')
    expect(componentSource).toContain('data-stance={shapeMeta.stance}')
    expect(componentSource).toContain('data-state={state}')
    expect(componentSource).toContain("'--qf-m-a': accentTokens.a")
    expect(componentSource).toContain("'--qf-m-tint-l': accentTokens.tintLight")
  })

  it('预设点缀色盘覆盖八套，且均为合法 hex', () => {
    expect(MASCOT_PALETTES).toHaveLength(8)
    for (const palette of MASCOT_PALETTES) {
      expect(palette.body).toMatch(/^#[0-9A-F]{6}$/)
      expect(palette.eye).toMatch(/^#[0-9A-F]{6}$/)
    }
  })

  it('互动关键帧与绑定规则齐全，全部挂在 data-interact 上且写在状态规则之后', () => {
    for (const name of [
      'body-hover', 'body-hover-exit', 'body-poke', 'orb-poke',
      'body-dizzy', 'gaze-dizzy', 'ripple-out', 'tilt-look', 'gaze-look',
      'body-hiss', 'body-scratch', 'body-sulking', 'bap-paw', 'cute-slash', 'hiss-air', 'puff',
    ]) {
      expect(css).toContain(`@keyframes qf-mascot-${name}`)
    }
    expect(css).toContain('--qf-m-claw: #C46D4E;')
    expect(css).toContain('--qf-m-claw: #E59373;')
    expect(css.indexOf("[data-interact='hover'] .qf-mascot__body")).toBeGreaterThan(
      css.indexOf("[data-state='idle'] .qf-mascot__body"),
    )
    expect(css).toContain('.qf-mascot.qf-mascot--interactive { pointer-events: none; }')
    expect(css).toContain('.qf-mascot.qf-mascot--interactive .qf-mascot__ball { pointer-events: auto; cursor: pointer; }')
    expect(MASCOT_INTERACTIVE_STATES).toEqual(['idle', 'sleepy', 'walk'])
  })

  it('互动给输入框上方那只与设置试玩橱窗；侧栏行不加', () => {
    const composerMascotSource = readRepoFile('src/components/bots/mascot/ComposerBotMascot.tsx')
    expect(composerMascotSource).toMatch(/<BotMascot[\s\S]{0,1200}?interactive/)
    const listSource = readRepoFile('src/components/bots/BotSidebarList.tsx')
    expect(listSource).not.toContain('interactive')
    const dialogsSource = readRepoFile('src/components/bots/BotDialogs.tsx')
    expect(dialogsSource).toContain('data-mascot-playground')
  })

  it('动作组的中文名与夸奖词表完整，且小动作不抢业务状态', () => {
    for (const name of ['偷看打字', '打招呼', '伸懒腰', '打哈欠', '被夸', '惊讶']) {
      expect(Object.values(MASCOT_STATE_LABELS_ZH)).toContain(name)
    }
    expect(containsPraise('谢谢，这个方案很棒')).toBe(true)
    expect(containsPraise('THANK you so much')).toBe(true)
    expect(containsPraise('good job!')).toBe(true)
    expect(containsPraise('这个不好，重做')).toBe(false)
    expect(containsPraise('帮我看看这个文件')).toBe(false)

    const hookSource = readRepoFile('src/components/bots/mascot/use-mascot-actions.ts')
    expect(hookSource).toContain("businessState === 'idle' && !strolling")
    expect(hookSource).toContain("pendingPraise && businessState === 'happy'")
  })
})

describe('BotMascot 设计评审回归项', () => {
  it('同页渲染多个带 <defs> 的 BotMascot 时，各自 defs ID 互不冲突且与 url(#...) 一一对应', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(BotMascot, { size: 24, look: { shape: 'cat_calico', animated: false } }),
        createElement(BotMascot, { size: 44, state: 'idle', look: { shape: 'cat_siam' } }),
        createElement(BotMascot, { size: 79, state: 'thinking', look: { shape: 'orb_aura' }, interactive: true }),
        createElement(BotMascot, { size: 79, state: 'working', look: { shape: 'orb_astrolabe' }, interactive: true }),
      ),
    )
    const svgs = html.match(/<svg[\s\S]*?<\/svg>/g) ?? []
    expect(svgs).toHaveLength(4)

    const allDefIds: string[] = []
    for (const svg of svgs) {
      const defIds = [...svg.matchAll(/<(?:radialGradient|linearGradient|clipPath|filter)[^>]*\sid="([^"]+)"/g)].map((m) => m[1])
      expect(defIds.length).toBeGreaterThanOrEqual(1)
      allDefIds.push(...defIds)

      const urlRefs = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1])
      expect(urlRefs.length).toBeGreaterThanOrEqual(defIds.length)
      for (const ref of urlRefs) {
        expect(defIds).toContain(ref)
      }
    }
    expect(new Set(allDefIds).size).toBe(allDefIds.length)
  })

  it('侧栏小号待机静止（quietIdle）并自动启用 compact LOD 视窗', () => {
    const idleHtml = renderToStaticMarkup(createElement(BotMascot, { state: 'idle', size: 24, quietIdle: true }))
    const workingHtml = renderToStaticMarkup(createElement(BotMascot, { state: 'working', size: 24, quietIdle: true }))
    expect(idleHtml).toContain('qf-mascot--static')
    expect(idleHtml).toContain('qf-mascot--compact')
    expect(idleHtml).toContain('viewBox="16 14 90 88"')
    expect(workingHtml).not.toContain('qf-mascot--static')

    const sidebarListSource = readRepoFile('src/components/bots/BotSidebarList.tsx')
    expect(sidebarListSource).toContain('quietIdle')
    expect(sidebarListSource.match(/quietIdle/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('resolveMascotBodyTone 保持纯函数亮度分层契约', () => {
    expect(resolveMascotBodyTone('#FFFFFF')).toBe('light')
    expect(resolveMascotBodyTone('#F2C94C')).toBe('light')
    expect(resolveMascotBodyTone('#0B0B0C')).toBe('dark')
    expect(resolveMascotBodyTone('#2C3E70')).toBe('dark')
    expect(resolveMascotBodyTone('#EF8A3C')).toBe('mid')
  })

  it('输入框大宠物传入状态 title（14 状态全量国际化，英文下不露中文）', () => {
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
  })

  it('8 套预设点缀色板均有中英文名称，设置弹窗不直接暴露英文 id', () => {
    expect(MASCOT_PALETTES).toHaveLength(8)
    for (const palette of MASCOT_PALETTES) {
      expect(appTranslations.en[palette.labelKey]).toBeTruthy()
      expect(appTranslations.zh[palette.labelKey]).toBeTruthy()
      expect(appTranslations.zh[palette.labelKey]).not.toBe(appTranslations.en[palette.labelKey])
    }
    const appearanceSource = readRepoFile('src/components/bots/BotMascotAppearanceControls.tsx')
    expect(appearanceSource).toContain('t(palette.labelKey)')
    expect(appearanceSource).not.toContain('aria-label={palette.id}')
    expect(appearanceSource).not.toContain('title={palette.id}')
  })

  it('旧 BotAvatar 组件及样式已清理', () => {
    expect(existsSync(repoPath('src/components/bots/BotAvatar.tsx'))).toBe(false)
    expect(existsSync(repoPath('src/components/bots/bot-avatar.css'))).toBe(false)
  })
})
