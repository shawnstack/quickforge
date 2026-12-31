// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotSettingsDialog, NewBotDialog } from '@/components/bots/BotDialogs'
import type { BotSummary } from '@/components/bots/bots-data'
import * as botsData from '@/components/bots/bots-data'
import { BotMascot } from '@/components/bots/mascot/BotMascot'
import {
  MASCOT_COATS,
  MASCOT_COAT_OPTIONS,
  MASCOT_PALETTES,
  MASCOT_SERIES,
  MASCOT_SERIES_OPTIONS,
  MASCOT_SHAPES,
  MASCOT_SHAPE_OPTIONS,
  deriveMascotAccentTokens,
  getMascotSeries,
  getMascotShapeMeta,
  pickDistinctInitialMascot,
  pickRandomMascotPreset,
  resolveMascotShape,
} from '@/components/bots/mascot/mascot-geometry'
import {
  MASCOT_GAZE_MAX_X,
  MASCOT_GAZE_MAX_Y,
  computeMascotGazeOffset,
} from '@/components/bots/mascot/use-mascot-gaze-follow'
import { appTranslations } from '@/lib/i18n'

describe('Bot 形象系列化系统（猫猫系列 6 款 / 光核系列 3 款 / 纸面轻灵 2 款）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('3 个系列、11 款形态与 3 种纸面质感均能渲染专属纯 SVG 几何与 24px LOD 视窗', () => {
    expect(MASCOT_SERIES).toEqual(['cats', 'orbs', 'editorial'])
    expect(MASCOT_SHAPES).toHaveLength(11)
    expect(MASCOT_COATS).toEqual(['paper', 'cream', 'ink'])

    for (const shape of MASCOT_SHAPES) {
      const meta = getMascotShapeMeta(shape)
      const fullHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape, coat: 'cream' } }))
      expect(fullHtml).toContain(`data-series="${meta.series}"`)
      expect(fullHtml).toContain(`data-shape="${shape}"`)
      expect(fullHtml).toContain(`data-stance="${meta.stance}"`)
      expect(fullHtml).toContain('viewBox="0 0 120 120"')
      expect(fullHtml).toContain('class="qf-mascot__ball"')

      if (meta.series === 'orbs') {
        expect(fullHtml).not.toContain('data-coat=')
        expect(fullHtml).toContain('qf-mascot__ripple')
      } else {
        expect(fullHtml).toContain('data-coat="cream"')
        expect(fullHtml).not.toContain('qf-mascot__ripple')
      }

      const compactHtml = renderToStaticMarkup(createElement(BotMascot, { size: 24, look: { shape } }))
      expect(compactHtml).toContain('qf-mascot--compact')
      expect(compactHtml).toContain(`viewBox="${meta.compactViewBox}"`)
    }

    const peekHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'cat_peek' } }))
    expect(peekHtml).toContain('qf-mascot__paws')
    expect(peekHtml).toContain('data-stance="ledge"')

    const auraHtml = renderToStaticMarkup(createElement(BotMascot, { size: 79, look: { shape: 'orb_aura' } }))
    expect(auraHtml).toContain('qf-mascot__aura-blobs')
    expect(auraHtml).toContain('data-stance="float"')
  })

  it('暹罗猫杏仁眼把旋转隔离在外层 <g> 以防 CSS scaleY 动画拍平，且非默认动作保持窄脸杏仁基因', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(createElement(BotMascot, { size: 79, state: 'idle', look: { shape: 'cat_siam', animated: true }, interactive: true }))
      })

      const eyeL = host.querySelector<SVGEllipseElement>('.qf-mascot__eyes-default .qf-mascot__eye-l')
      const eyeR = host.querySelector<SVGEllipseElement>('.qf-mascot__eyes-default .qf-mascot__eye-r')
      expect(eyeL).not.toBeNull()
      expect(eyeR).not.toBeNull()
      // 动画作用在内部 ellipse 上，自身绝不能再带 SVG transform 属性，否则会被 CSS scaleY 覆盖
      expect(eyeL?.getAttribute('transform')).toBeNull()
      expect(eyeR?.getAttribute('transform')).toBeNull()
      expect(eyeL?.parentElement?.getAttribute('transform')).toBe('rotate(14 51 49)')
      expect(eyeR?.parentElement?.getAttribute('transform')).toBe('rotate(-14 69 49)')

      // alert / hiss / angry / sulking / working 均使用杏仁椭圆而非圆眼猫大圆框
      expect(host.querySelectorAll('.qf-mascot__eyes-alert ellipse')).toHaveLength(2)
      expect(host.querySelectorAll('.qf-mascot__eyes-alert circle')).toHaveLength(0)
      expect(host.querySelectorAll('.qf-mascot__eyes-hiss ellipse')).toHaveLength(2)
      expect(host.querySelectorAll('.qf-mascot__eyes-hiss circle')).toHaveLength(0)
      expect(host.querySelectorAll('.qf-mascot__eyes-angry ellipse')).toHaveLength(2)
      expect(host.querySelectorAll('.qf-mascot__eyes-angry circle')).toHaveLength(0)
      expect(host.querySelectorAll('.qf-mascot__eyes-sulking ellipse')).toHaveLength(2)
      expect(host.querySelectorAll('.qf-mascot__eyes-working ellipse')).toHaveLength(2)

      // 窄脸腮红内收并弱化透明度，避免叠在暹罗面具上显脏
      const cheek = host.querySelector('.qf-mascot__cheek')
      expect(cheek?.getAttribute('opacity')).toBe('0.55')
    } finally {
      await act(async () => {
        root.unmount()
      })
    }
  })

  it('旧版四形态记录前端可平滑自动迁移，不出现渲染异常', () => {
    expect(resolveMascotShape('mochi')).toBe('cat_kuro')
    expect(resolveMascotShape('cat')).toBe('cat_kuro')
    expect(resolveMascotShape('cat', { catAccessory: 'floppy' })).toBe('cat_fold')
    expect(resolveMascotShape('deskbot')).toBe('orb_astrolabe')
    expect(resolveMascotShape('classic')).toBe('orb_aura')

    const migratedHtml = renderToStaticMarkup(
      createElement(BotMascot, { size: 79, look: { shape: 'cat', catAccessory: 'floppy' } }),
    )
    expect(migratedHtml).toContain('data-shape="cat_fold"')
    expect(migratedHtml).toContain('data-series="cats"')
  })

  it('deriveMascotAccentTokens 为 8 套预设、旧版纯黑默认色与任意自定义色推导和谐亮暗令牌', () => {
    const hexPattern = /^#[0-9A-F]{6}$/
    const rgbaPattern = /^rgba\(/
    for (const palette of MASCOT_PALETTES) {
      const tokens = deriveMascotAccentTokens(palette.body)
      expect(tokens.a).toMatch(hexPattern)
      expect(tokens.b).toMatch(hexPattern)
      expect(tokens.c).toMatch(hexPattern)
      expect(tokens.strokeLight).toMatch(hexPattern)
      expect(tokens.strokeDark).toMatch(hexPattern)
      expect(tokens.tintLight).toMatch(rgbaPattern)
      expect(tokens.tintDark).toMatch(rgbaPattern)
    }

    // 旧版纯黑/纯白退回石墨银高定色相，不产生脏黑斑块
    const legacyBlack = deriveMascotAccentTokens('#0B0B0C')
    const graphite = MASCOT_PALETTES.find((item) => item.id === 'graphite')!.tokens
    expect(legacyBlack).toEqual(graphite)

    const custom = deriveMascotAccentTokens('#3B82F6')
    expect(custom.a).toMatch(hexPattern)
    expect(custom.strokeLight).toMatch(hexPattern)
    expect(custom.tintDark).toMatch(rgbaPattern)
  })

  it('系列、11 款形态与 3 种质感中英文文案齐全且互不相同', () => {
    const keys = [
      'botMascotSeries',
      'botMascotShape',
      'botMascotCoat',
      'botMascotAccent',
      ...MASCOT_SERIES_OPTIONS.map((item) => item.labelKey),
      ...MASCOT_SHAPE_OPTIONS.map((item) => item.labelKey),
      ...MASCOT_COAT_OPTIONS.map((item) => item.labelKey),
    ] as const
    for (const key of keys) {
      expect(appTranslations.en[key]).toBeTruthy()
      expect(appTranslations.zh[key]).toBeTruthy()
      expect(appTranslations.zh[key]).not.toBe(appTranslations.en[key])
    }
  })

  it('BotSettingsDialog 系列切换、款型选择、纸面质感按系列显隐与卸载补写均生效', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    const patchSpy = vi.spyOn(botsData, 'patchBot').mockImplementation(async (_botId, patch) => ({
      ...sampleBot,
      mascot: { ...sampleBot.mascot, ...(patch.mascot ?? {}) },
    }))
    vi.spyOn(botsData, 'fetchBotMemory').mockResolvedValue({ content: '', file: 'MEMORY.md' })

    const sampleBot: BotSummary = {
      id: 'bot-series-test',
      name: '小猫助手',
      workspacePath: '/tmp/bots/bot-cat',
      memoryFile: '/tmp/bots/bot-cat/MEMORY.md',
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
        shape: 'cat_kuro',
        coat: 'paper',
        body: '#C46D4E',
        eye: '#1E2027',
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

    expect(host.querySelectorAll('[data-mascot-series]')).toHaveLength(3)
    expect(host.querySelectorAll('[data-mascot-shape]')).toHaveLength(6)
    expect(host.querySelectorAll('[data-mascot-coat]')).toHaveLength(3)

    const headerSvg = () => host.querySelector<SVGSVGElement>('svg.qf-mascot[width="44"]')
    const playgroundSvg = () => host.querySelector<SVGSVGElement>('[data-mascot-playground] svg.qf-mascot[width="68"]')
    expect(headerSvg()?.getAttribute('data-shape')).toBe('cat_kuro')
    expect(playgroundSvg()?.classList.contains('qf-mascot--interactive')).toBe(true)

    // 试播状态只切预览不落盘
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-preview-state="waiting"]')?.click()
    })
    expect(playgroundSvg()?.getAttribute('data-state')).toBe('waiting')
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(patchSpy).not.toHaveBeenCalled()

    // 切换纸面质感并选扒边猫
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-coat="ink"]')?.click()
      host.querySelector<HTMLButtonElement>('[data-mascot-shape="cat_peek"]')?.click()
    })
    expect(headerSvg()?.getAttribute('data-shape')).toBe('cat_peek')
    expect(headerSvg()?.getAttribute('data-coat')).toBe('ink')

    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(patchSpy).toHaveBeenCalledWith(
      'bot-series-test',
      expect.objectContaining({
        mascot: expect.objectContaining({ shape: 'cat_peek', coat: 'ink' }),
      }),
    )

    // 切到光核系列并选中液态光球：纸面质感控件自动隐藏，且卸载前立即补写
    patchSpy.mockClear()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-series="orbs"]')?.click()
    })
    expect(host.querySelectorAll('[data-mascot-shape]')).toHaveLength(3)

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-shape="orb_aura"]')?.click()
    })
    expect(headerSvg()?.getAttribute('data-shape')).toBe('orb_aura')
    expect(host.querySelectorAll('[data-mascot-coat]')).toHaveLength(0)
    expect(patchSpy).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
    expect(patchSpy).toHaveBeenCalledTimes(1)
    expect(patchSpy).toHaveBeenCalledWith(
      'bot-series-test',
      expect.objectContaining({
        mascot: expect.objectContaining({ shape: 'orb_aura' }),
      }),
    )
  })

  it('新建弹窗优先在猫猫系列内错开已有 bot，支持切换系列与「随机一套」', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const existing = [
      {
        mascot: {
          shape: 'cat_kuro' as const,
          coat: 'paper' as const,
          body: '#C46D4E',
          eye: '#1E2027',
          animated: true,
          showOnComposer: true,
        },
      },
    ]
    const distinct = pickDistinctInitialMascot(existing)
    expect(distinct.shape).not.toBe('cat_kuro')
    expect(getMascotSeries(distinct.shape)).toBe('cats')
    expect(distinct.body).not.toBe('#C46D4E')

    const randomized = pickRandomMascotPreset(distinct, () => 0)
    expect(MASCOT_SHAPES).toContain(randomized.shape)
    expect(
      randomized.shape !== distinct.shape
      || randomized.body !== distinct.body
      || randomized.coat !== distinct.coat,
    ).toBe(true)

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
    expect(initialShape).not.toBe('cat_kuro')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-mascot-randomize]')?.click()
    })
    const randomizedShape = previewSvg()?.getAttribute('data-shape')
    expect(randomizedShape).toBeTruthy()

    const nameInput = host.querySelector<HTMLInputElement>('input')
    await act(async () => {
      if (nameInput) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(nameInput, '新猫猫')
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
      '新猫猫',
      expect.objectContaining({
        shape: randomizedShape,
        coat: expect.stringMatching(/^(paper|cream|ink)$/),
        body: expect.stringMatching(/^#[0-9A-F]{6}$/),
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
