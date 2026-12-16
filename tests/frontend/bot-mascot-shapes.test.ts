// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotSettingsDialog, NewBotDialog } from '@/components/bots/BotDialogs'
import type { BotSummary } from '@/components/bots/bots-data'
import * as botsData from '@/components/bots/bots-data'
import { BotMascot } from '@/components/bots/mascot/BotMascot'
import {
  MASCOT_CAT_ACCESSORIES,
  MASCOT_DESKBOT_ACCESSORIES,
  MASCOT_PALETTES,
  MASCOT_SHAPES,
  MASCOT_TOPPERS,
  deriveMascotColors,
  pickDistinctInitialMascot,
  pickRandomMascotPreset,
} from '@/components/bots/mascot/mascot-geometry'
import {
  MASCOT_GAZE_MAX_X,
  MASCOT_GAZE_MAX_Y,
  computeMascotGazeOffset,
} from '@/components/bots/mascot/use-mascot-gaze-follow'
import { appTranslations } from '@/lib/i18n'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const css = readFileSync(join(REPO_ROOT, 'src/components/bots/mascot/mascot-anim.css'), 'utf8')

describe('Bot 宠物多形态系统', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('4 套形态均能渲染专属几何部件与贴地投影', () => {
    expect(MASCOT_SHAPES).toEqual(['mochi', 'deskbot', 'cat', 'classic'])
    expect(MASCOT_TOPPERS).toEqual(['ahoge', 'sprout', 'orb'])

    const mochiHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'mochi', topper: 'ahoge' } }))
    expect(mochiHtml).toContain('data-shape="mochi"')
    expect(mochiHtml).toContain('data-topper="ahoge"')
    expect(mochiHtml).toContain('qf-mascot__shadow')
    expect(mochiHtml).toContain('qf-mascot__follow')
    expect(mochiHtml).toContain('qf-mascot__blush')
    expect(mochiHtml).toContain('qf-mascot__lid-l')
    expect(mochiHtml).toContain('qf-mascot__mouth-happy')

    const deskbotHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'deskbot' } }))
    expect(deskbotHtml).toContain('data-shape="deskbot"')
    expect(deskbotHtml).not.toContain('data-topper=')
    expect(deskbotHtml).toContain('qf-mascot__antenna')
    expect(deskbotHtml).toContain('qf-mascot__led')
    expect(deskbotHtml).toContain('qf-mascot__desk-think-dots')
    expect(deskbotHtml).toContain('qf-mascot__desk-work-bar')
    expect(deskbotHtml).toContain('qf-mascot__desk-poke')
    expect(css).toContain(".qf-mascot[data-shape='deskbot'] .qf-mascot__sym-dots")
    expect(css).toContain(".qf-mascot[data-shape='deskbot'] .qf-mascot__sym-sweat")
    expect(css).toContain(".qf-mascot[data-shape='deskbot'] .qf-mascot__sym-poke")

    const catHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'cat' } }))
    expect(catHtml).toContain('data-shape="cat"')
    expect(catHtml).not.toContain('data-topper=')
    expect(catHtml).toContain('qf-mascot__ear-l')
    expect(catHtml).toContain('qf-mascot__ear-r')
    expect(catHtml).toContain('qf-mascot__tail')
    expect(catHtml).toContain('qf-mascot__cat-mouth')
    expect(css).toContain('@keyframes qf-mascot-ear-airplane-l')
    expect(css).toContain('@keyframes qf-mascot-ear-airplane-r')

    const classicHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'classic' } }))
    expect(classicHtml).toContain('data-shape="classic"')
    expect(classicHtml).not.toContain('data-topper=')
    expect(classicHtml).toContain('<circle class="qf-mascot__ball"')
  })

  it('软团子 3 种头顶饰件（呆毛 / 小嫩芽 / 光珠）各自渲染不同几何', () => {
    const ahogeHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'mochi', topper: 'ahoge' } }))
    const sproutHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'mochi', topper: 'sprout' } }))
    const orbHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'mochi', topper: 'orb' } }))

    expect(ahogeHtml).toContain('data-topper="ahoge"')
    expect(ahogeHtml).toContain('M 254 136 C 248 92')
    expect(sproutHtml).toContain('data-topper="sprout"')
    expect(sproutHtml).toContain('#52C48A')
    expect(orbHtml).toContain('data-topper="orb"')
    expect(orbHtml).toContain('cx="256" cy="90" r="11"')
  })

  it('deriveMascotColors 为 8 套预设与任意自定义色推导协调辅色，且屏显色保持深屏高可读', () => {
    const hexPattern = /^#[0-9A-F]{6}$/
    for (const palette of MASCOT_PALETTES) {
      for (const isDark of [false, true]) {
        const derived = deriveMascotColors(palette.body, palette.eye, isDark)
        expect(derived.blush).toMatch(hexPattern)
        expect(derived.earInner).toMatch(hexPattern)
        expect(derived.screenGlow).toMatch(hexPattern)
        expect(derived.catchlight).toMatch(hexPattern)
        expect(derived.catchlightOpacity).toBeGreaterThan(0)
      }
    }

    const customLight = deriveMascotColors('#1E293B', '#F8FAFC', false)
    const customDark = deriveMascotColors('#0B0B0C', '#FFFFFF', true)
    const customVibrant = deriveMascotColors('#E11D48', '#111827', false)
    expect(customLight.catchlight).toBe('#1E293B')
    expect(customLight.catchlightOpacity).toBeLessThan(0.5)
    expect(customDark.catchlight).toBe('#FFFFFF')
    expect(customDark.catchlightOpacity).toBeGreaterThan(0.8)
    expect(customVibrant.catchlight).toBe('#FFFFFF')
    expect(customVibrant.blush).not.toBe('#E11D48')
    expect(customVibrant.earInner).not.toBe('#E11D48')
  })

  it('形态与头顶饰件中英文文案齐全且互不相同', () => {
    const keys = [
      'botMascotShape',
      'botMascotShapeMochi',
      'botMascotShapeDeskbot',
      'botMascotShapeCat',
      'botMascotShapeClassic',
      'botMascotTopper',
      'botMascotTopperAhoge',
      'botMascotTopperSprout',
      'botMascotTopperOrb',
    ] as const
    for (const key of keys) {
      expect(appTranslations.en[key]).toBeTruthy()
      expect(appTranslations.zh[key]).toBeTruthy()
      expect(appTranslations.zh[key]).not.toBe(appTranslations.en[key])
    }
  })

  it('BotSettingsDialog 形态选择、软团子饰件显隐与关闭前卸载补写均生效', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    const patchSpy = vi.spyOn(botsData, 'patchBot').mockImplementation(async (_botId, patch) => ({
      ...sampleBot,
      mascot: { ...sampleBot.mascot, ...(patch.mascot ?? {}) },
    }))
    vi.spyOn(botsData, 'fetchBotMemory').mockResolvedValue({ content: '', file: 'MEMORY.md' })

    const sampleBot: BotSummary = {
      id: 'bot-shape-test',
      name: '小团子',
      workspacePath: '/tmp/bots/bot-shape',
      memoryFile: '/tmp/bots/bot-shape/MEMORY.md',
      projectId: null,
      sessionId: null,
      thinkingLevel: 'xhigh',
      accessMode: 'full-access',
      heartbeat: {
        enabled: true,
        alwaysWake: false,
        intervalMinutes: 15,
        nextRunAt: null,
        lastWakeAt: null,
        lastSessionId: null,
        lastIdleReason: null,
        lastError: null,
      },
      mascot: {
        shape: 'mochi',
        topper: 'ahoge',
        body: '#0B0B0C',
        eye: '#FFFFFF',
        animated: true,
        showOnComposer: true,
      },
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onChanged = vi.fn()

    await act(async () => {
      root.render(
        createElement(BotSettingsDialog, {
          bot: sampleBot,
          onClose: () => {},
          onChanged,
          onDeleted: () => {},
        }),
      )
    })

    const shapeButtons = host.querySelectorAll<HTMLButtonElement>('[data-mascot-shape]')
    expect(shapeButtons).toHaveLength(4)
    expect(host.querySelectorAll('[data-mascot-topper]')).toHaveLength(3)

    const headerSvg = () => host.querySelector<SVGSVGElement>('svg.qf-mascot[width="44"]')
    expect(headerSvg()?.getAttribute('data-shape')).toBe('mochi')
    expect(headerSvg()?.getAttribute('data-topper')).toBe('ahoge')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-topper="sprout"]')?.click()
    })
    expect(headerSvg()?.getAttribute('data-topper')).toBe('sprout')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-shape="deskbot"]')?.click()
    })
    expect(headerSvg()?.getAttribute('data-shape')).toBe('deskbot')
    expect(host.querySelectorAll('[data-mascot-topper]')).toHaveLength(0)

    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(patchSpy).toHaveBeenCalledWith(
      'bot-shape-test',
      expect.objectContaining({
        mascot: expect.objectContaining({ shape: 'deskbot', topper: 'sprout' }),
      }),
    )

    patchSpy.mockClear()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-shape="cat"]')?.click()
    })
    expect(headerSvg()?.getAttribute('data-shape')).toBe('cat')
    expect(patchSpy).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
    expect(patchSpy).toHaveBeenCalledTimes(1)
    expect(patchSpy).toHaveBeenCalledWith(
      'bot-shape-test',
      expect.objectContaining({
        mascot: expect.objectContaining({ shape: 'cat', topper: 'sprout' }),
      }),
    )
  })

  it('小猫 3 种款式与小机宠 3 种款式各自渲染专属几何，并在设置弹窗独立保存', async () => {
    expect(MASCOT_CAT_ACCESSORIES).toEqual(['classic', 'bell', 'floppy'])
    expect(MASCOT_DESKBOT_ACCESSORIES).toEqual(['antenna', 'dual', 'retro'])

    const catClassic = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'cat', catAccessory: 'classic' } }))
    const catBell = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'cat', catAccessory: 'bell' } }))
    const catFloppy = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'cat', catAccessory: 'floppy' } }))
    expect(catClassic).toContain('data-cat-accessory="classic"')
    expect(catClassic).not.toContain('qf-mascot__bell')
    expect(catBell).toContain('data-cat-accessory="bell"')
    expect(catBell).toContain('qf-mascot__bell')
    expect(catFloppy).toContain('data-cat-accessory="floppy"')
    expect(catFloppy).toContain('M 196 168 C 166 138')

    const deskAntenna = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'deskbot', deskbotAccessory: 'antenna' } }))
    const deskDual = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'deskbot', deskbotAccessory: 'dual' } }))
    const deskRetro = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'deskbot', deskbotAccessory: 'retro' } }))
    expect(deskAntenna).toContain('data-deskbot-accessory="antenna"')
    expect(deskAntenna).toContain('qf-mascot__antenna"')
    expect(deskDual).toContain('data-deskbot-accessory="dual"')
    expect(deskDual).toContain('qf-mascot__antenna-l')
    expect(deskDual).toContain('qf-mascot__antenna-r')
    expect(deskRetro).toContain('data-deskbot-accessory="retro"')
    expect(deskRetro).toContain('qf-mascot__retro-bezel')
    expect(deskRetro).not.toContain('qf-mascot__antenna"')
  })

  it('设置弹窗支持试玩小橱窗状态切换（不落盘）、小猫/机宠款式选择及小机宠屏幕光色标签', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    const patchSpy = vi.spyOn(botsData, 'patchBot').mockImplementation(async (_botId, patch) => ({
      ...sampleBot,
      mascot: { ...sampleBot.mascot, ...(patch.mascot ?? {}) },
    }))
    vi.spyOn(botsData, 'fetchBotMemory').mockResolvedValue({ content: '', file: 'MEMORY.md' })

    const sampleBot: BotSummary = {
      id: 'bot-playground-test',
      name: '小玩伴',
      workspacePath: '/tmp/bots/bot-play',
      memoryFile: '/tmp/bots/bot-play/MEMORY.md',
      projectId: null,
      sessionId: null,
      thinkingLevel: 'xhigh',
      accessMode: 'full-access',
      heartbeat: {
        enabled: true,
        alwaysWake: false,
        intervalMinutes: 15,
        nextRunAt: null,
        lastWakeAt: null,
        lastSessionId: null,
        lastIdleReason: null,
        lastError: null,
      },
      mascot: {
        shape: 'mochi',
        topper: 'ahoge',
        catAccessory: 'classic',
        deskbotAccessory: 'antenna',
        body: '#0B0B0C',
        eye: '#FFFFFF',
        animated: true,
        showOnComposer: true,
      },
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        createElement(BotSettingsDialog, {
          bot: sampleBot,
          onClose: () => {},
          onChanged: () => {},
          onDeleted: () => {},
        }),
      )
    })

    const playgroundSvg = () => host.querySelector<SVGSVGElement>('[data-mascot-playground] svg.qf-mascot[width="68"]')
    expect(playgroundSvg()?.classList.contains('qf-mascot--interactive')).toBe(true)
    expect(playgroundSvg()?.getAttribute('data-state')).toBe('idle')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-preview-state="waiting"]')?.click()
    })
    expect(playgroundSvg()?.getAttribute('data-state')).toBe('waiting')
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(patchSpy).not.toHaveBeenCalled()

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-shape="deskbot"]')?.click()
    })
    expect(host.querySelectorAll('[data-mascot-deskbot-accessory]')).toHaveLength(3)
    const colorInputs = host.querySelectorAll<HTMLInputElement>('input[type="color"]')
    expect([appTranslations.en.botMascotScreenGlow, appTranslations.zh.botMascotScreenGlow]).toContain(
      colorInputs[1]?.getAttribute('aria-label'),
    )
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-deskbot-accessory="dual"]')?.click()
    })
    expect(playgroundSvg()?.getAttribute('data-deskbot-accessory')).toBe('dual')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-shape="cat"]')?.click()
    })
    expect(host.querySelectorAll('[data-mascot-cat-accessory]')).toHaveLength(3)
    expect([appTranslations.en.botMascotEye, appTranslations.zh.botMascotEye]).toContain(
      host.querySelectorAll<HTMLInputElement>('input[type="color"]')[1]?.getAttribute('aria-label'),
    )
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-cat-accessory="bell"]')?.click()
    })
    expect(playgroundSvg()?.getAttribute('data-cat-accessory')).toBe('bell')

    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(patchSpy).toHaveBeenCalledWith(
      'bot-playground-test',
      expect.objectContaining({
        mascot: expect.objectContaining({
          shape: 'cat',
          catAccessory: 'bell',
          deskbotAccessory: 'dual',
        }),
      }),
    )

    await act(async () => {
      root.unmount()
    })
  })

  it('新建弹窗自动错开已有 bot 外观，并支持「随机一套」传入完整 mascot', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const existing = [
      {
        mascot: {
          shape: 'mochi' as const,
          topper: 'ahoge' as const,
          catAccessory: 'classic' as const,
          deskbotAccessory: 'antenna' as const,
          body: '#0B0B0C',
          eye: '#FFFFFF',
          animated: true,
          showOnComposer: true,
        },
      },
    ]
    const distinct = pickDistinctInitialMascot(existing)
    expect(distinct.shape).not.toBe('mochi')
    expect(distinct.body).not.toBe('#0B0B0C')

    const randomized = pickRandomMascotPreset(distinct, () => 0)
    expect(MASCOT_SHAPES).toContain(randomized.shape)
    expect(randomized.shape !== distinct.shape || randomized.body !== distinct.body).toBe(true)

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onCreate = vi.fn()

    await act(async () => {
      root.render(
        createElement(NewBotDialog, {
          open: true,
          existingBots: existing,
          onCancel: () => {},
          onCreate,
        }),
      )
    })

    const previewSvg = () => host.querySelector<SVGSVGElement>('svg.qf-mascot[width="44"]')
    const initialShape = previewSvg()?.getAttribute('data-shape')
    expect(initialShape).not.toBe('mochi')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-randomize]')?.click()
    })
    const randomizedShape = previewSvg()?.getAttribute('data-shape')
    expect(randomizedShape).toBeTruthy()

    const nameInput = host.querySelector<HTMLInputElement>('input')
    await act(async () => {
      if (nameInput) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(nameInput, '新助手')
        nameInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
    const createButton = buttons[buttons.length - 1]
    await act(async () => {
      createButton?.click()
    })
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate).toHaveBeenCalledWith(
      '新助手',
      expect.objectContaining({
        shape: randomizedShape,
        body: expect.stringMatching(/^#[0-9A-F]{6}$/),
        eye: expect.stringMatching(/^#[0-9A-F]{6}$/),
      }),
      { heartbeat: { enabled: false } },
    )

    await act(async () => {
      root.unmount()
    })
  })

  it('computeMascotGazeOffset 按方向软饱和且不越界，无效尺寸归零', () => {
    const rect = { left: 100, top: 200, width: 80, height: 80 }
    expect(computeMascotGazeOffset({ x: 140, y: 240 }, rect)).toEqual({ x: 0, y: 0 })
    expect(computeMascotGazeOffset({ x: 140, y: 240 }, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0 })

    const farRight = computeMascotGazeOffset({ x: 5000, y: 240 }, rect)
    expect(farRight.x).toBeGreaterThan(0)
    expect(farRight.x).toBeLessThanOrEqual(MASCOT_GAZE_MAX_X)
    expect(farRight.y).toBe(0)

    const farTopLeft = computeMascotGazeOffset({ x: -3000, y: -3000 }, rect)
    expect(farTopLeft.x).toBeLessThan(0)
    expect(farTopLeft.y).toBeLessThan(0)
    expect(Math.abs(farTopLeft.x)).toBeLessThanOrEqual(MASCOT_GAZE_MAX_X)
    expect(Math.abs(farTopLeft.y)).toBeLessThanOrEqual(MASCOT_GAZE_MAX_Y)
  })

  it('onActionClick 在 waiting 与 alert 态点击直达且不触发 poke，在 idle 态照旧触发 poke', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onActionClick = vi.fn()

    await act(async () => {
      root.render(
        createElement(BotMascot, {
          state: 'waiting',
          size: 79,
          interactive: true,
          onActionClick,
        }),
      )
    })
    const dispatchPointerDown = () => {
      const ball = host.querySelector<SVGElement>('.qf-mascot__ball')
      ball?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    }

    await act(async () => {
      dispatchPointerDown()
    })
    expect(onActionClick).toHaveBeenCalledTimes(1)
    expect(host.querySelector('svg.qf-mascot')?.getAttribute('data-interact')).toBeNull()

    await act(async () => {
      root.render(
        createElement(BotMascot, {
          state: 'alert',
          size: 79,
          interactive: true,
          onActionClick,
        }),
      )
    })
    await act(async () => {
      dispatchPointerDown()
    })
    expect(onActionClick).toHaveBeenCalledTimes(2)
    expect(host.querySelector('svg.qf-mascot')?.getAttribute('data-interact')).toBeNull()

    await act(async () => {
      root.render(
        createElement(BotMascot, {
          state: 'idle',
          size: 79,
          interactive: true,
          onActionClick,
        }),
      )
    })
    await act(async () => {
      dispatchPointerDown()
    })
    expect(onActionClick).toHaveBeenCalledTimes(2)
    expect(host.querySelector('svg.qf-mascot')?.getAttribute('data-interact')).toBe('poke')

    await act(async () => {
      root.unmount()
    })
  })
})
