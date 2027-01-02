import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

describe('在输入框顶上溜达与差异化站位', () => {
  it('走路是可用的状态之一', () => {
    expect(Object.keys(MASCOT_DURATIONS)).toContain('walk')
  })
})

describe('BotMascot 组件与互动', () => {
  it('预设点缀色盘覆盖八套，且均为合法 hex', () => {
    expect(MASCOT_PALETTES).toHaveLength(8)
    for (const palette of MASCOT_PALETTES) {
      expect(palette.body).toMatch(/^#[0-9A-F]{6}$/)
      expect(palette.eye).toMatch(/^#[0-9A-F]{6}$/)
    }
  })

  it('互动状态仅覆盖待机、犯困与溜达', () => {
    expect(MASCOT_INTERACTIVE_STATES).toEqual(['idle', 'sleepy', 'walk'])
  })

  it('动作组的中文名与夸奖词表完整', () => {
    for (const name of ['偷看打字', '打招呼', '伸懒腰', '打哈欠', '被夸', '惊讶']) {
      expect(Object.values(MASCOT_STATE_LABELS_ZH)).toContain(name)
    }
    expect(containsPraise('谢谢，这个方案很棒')).toBe(true)
    expect(containsPraise('THANK you so much')).toBe(true)
    expect(containsPraise('good job!')).toBe(true)
    expect(containsPraise('这个不好，重做')).toBe(false)
    expect(containsPraise('帮我看看这个文件')).toBe(false)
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
  })

  it('8 套预设点缀色板均有中英文名称', () => {
    expect(MASCOT_PALETTES).toHaveLength(8)
    for (const palette of MASCOT_PALETTES) {
      expect(appTranslations.en[palette.labelKey]).toBeTruthy()
      expect(appTranslations.zh[palette.labelKey]).toBeTruthy()
      expect(appTranslations.zh[palette.labelKey]).not.toBe(appTranslations.en[palette.labelKey])
    }
  })

  it('旧 BotAvatar 组件及样式已清理', () => {
    expect(existsSync(repoPath('src/components/bots/BotAvatar.tsx'))).toBe(false)
    expect(existsSync(repoPath('src/components/bots/bot-avatar.css'))).toBe(false)
  })
})
