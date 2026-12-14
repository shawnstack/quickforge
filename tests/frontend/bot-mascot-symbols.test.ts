// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { BotMascot } from '@/components/bots/mascot/BotMascot'
import { MASCOT_SHAPES } from '@/components/bots/mascot/mascot-geometry'
import { getMascotSymbolAnchor } from '@/components/bots/mascot/mascot-symbols'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const readRepoFile = (relative: string) => readFileSync(join(REPO_ROOT, relative), 'utf8')
const css = readRepoFile('src/components/bots/mascot/mascot-anim.css')
const symbolsSource = readRepoFile('src/components/bots/mascot/mascot-symbols.tsx')
const dialogsSource = readRepoFile('src/components/bots/BotDialogs.tsx')

describe('Bot 宠物「轻语微气泡」8 个状态符号', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('7 个空中浮标渲染在 .qf-mascot__body 外层独立空气层，仅汗滴留在身体内随倾斜运动', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    const expectedAnchors = {
      mochi: { leftX: 92, topY: 78, sweatX: 348, sweatY: 210 },
      deskbot: { leftX: 84, topY: 78, sweatX: 378, sweatY: 210 },
      cat: { leftX: 76, topY: 84, sweatX: 348, sweatY: 222 },
      classic: { leftX: 92, topY: 78, sweatX: 360, sweatY: 210 },
    } as const

    for (const shape of MASCOT_SHAPES) {
      expect(getMascotSymbolAnchor(shape)).toEqual(expectedAnchors[shape])

      await act(async () => {
        root.render(
          createElement(BotMascot, {
            state: 'thinking',
            size: 79,
            look: { shape, animated: true },
            interactive: true,
          }),
        )
      })

      const body = host.querySelector('.qf-mascot__body')
      const air = host.querySelector('.qf-mascot__air-symbols')
      expect(body).not.toBeNull()
      expect(air).not.toBeNull()
      expect(body?.contains(air)).toBe(false)
      expect(air?.getAttribute('pointer-events')).toBe('none')

      const sweat = body?.querySelector('.qf-mascot__sym-sweat')
      expect(sweat).not.toBeNull()
      expect(sweat?.parentElement?.getAttribute('pointer-events')).toBe('none')
      expect(sweat?.parentElement?.getAttribute('transform')).toBe(
        `translate(${expectedAnchors[shape].sweatX} ${expectedAnchors[shape].sweatY}) scale(1.28)`,
      )
      expect(sweat?.querySelector('path')?.getAttribute('fill')).toBe('var(--qf-mascot-sweat-fg)')
      expect(sweat?.querySelector('path')?.getAttribute('stroke')).toBe('var(--qf-mascot-sweat-stroke)')
      expect(sweat?.querySelector('ellipse')?.getAttribute('fill')).toBe('#FFFFFF')

      for (const airCls of [
        '.qf-mascot__sym-dots',
        '.qf-mascot__sym-quest',
        '.qf-mascot__sym-bang',
        '.qf-mascot__sym-heart',
        '.qf-mascot__sym-zz',
        '.qf-mascot__sym-poke',
        '.qf-mascot__sym-dizzy',
      ]) {
        expect(body?.querySelector(airCls)).toBeNull()
        expect(air?.querySelector(airCls)).not.toBeNull()
      }

      const dots = air?.querySelector('.qf-mascot__sym-dots')
      expect(dots?.parentElement?.getAttribute('transform')).toBe(
        `translate(${expectedAnchors[shape].leftX} ${expectedAnchors[shape].topY})`,
      )
      expect(dots?.querySelector('.qf-mascot__sym-dots-pill')).not.toBeNull()
      expect(dots?.querySelector('.qf-mascot__sym-dots-tail-1')).not.toBeNull()
      expect(dots?.querySelector('.qf-mascot__sym-dots-tail-2')).not.toBeNull()
      expect(dots?.querySelectorAll('.qf-mascot__sym-dot')).toHaveLength(3)

      const quest = air?.querySelector('.qf-mascot__sym-quest')
      expect(quest?.querySelector('rect')?.getAttribute('fill')).toBe('var(--qf-mascot-wait-bg)')
      expect(quest?.querySelector('path')?.getAttribute('stroke')).toBe('var(--qf-mascot-wait-fg)')

      const bang = air?.querySelector('.qf-mascot__sym-bang')
      expect(bang?.querySelectorAll('rect')).toHaveLength(2)
      expect(bang?.querySelectorAll('circle')).toHaveLength(2)

      const heart = air?.querySelector('.qf-mascot__sym-heart')
      expect(heart?.querySelector('.qf-mascot__sym-heart-1')).not.toBeNull()
      expect(heart?.querySelector('.qf-mascot__sym-heart-2')).not.toBeNull()

      const zz = air?.querySelector('.qf-mascot__sym-zz')
      expect(zz?.querySelectorAll('.qf-mascot__sym-z')).toHaveLength(2)

      const poke = air?.querySelector('.qf-mascot__sym-poke')
      expect(poke?.querySelector('path')?.getAttribute('stroke')).toBe('var(--qf-mascot-poke-fg)')
      expect(poke?.querySelector('circle')?.getAttribute('fill')).toBe('var(--qf-mascot-poke-fg)')

      const dizzy = air?.querySelector('.qf-mascot__sym-dizzy')
      expect(dizzy?.querySelector('ellipse')?.getAttribute('cy')).toBe('56')
      expect(dizzy?.querySelector('.qf-mascot__sym-dizzy-orbit')?.querySelectorAll('path')).toHaveLength(2)
    }

    await act(async () => {
      root.unmount()
    })
  })

  it('深浅主题 16 个语义变量成对齐全，汗滴不再复用眼睛颜色，且 deskbot 屏内表达不重复', () => {
    expect(symbolsSource).not.toContain('--qf-mascot-eye')
    expect(symbolsSource).toContain('var(--qf-mascot-sweat-fg)')

    const lightBlock = /\.qf-mascot\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    const darkBlock = /\.dark\s+\.qf-mascot\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    for (const cssVar of [
      '--qf-mascot-bubble-bg',
      '--qf-mascot-bubble-stroke',
      '--qf-mascot-sym-think',
      '--qf-mascot-wait-bg',
      '--qf-mascot-wait-stroke',
      '--qf-mascot-wait-fg',
      '--qf-mascot-alert-fg',
      '--qf-mascot-alert-hi',
      '--qf-mascot-heart-fg',
      '--qf-mascot-heart-soft',
      '--qf-mascot-sweat-fg',
      '--qf-mascot-sweat-stroke',
      '--qf-mascot-zz-fg',
      '--qf-mascot-poke-fg',
      '--qf-mascot-star-fg',
      '--qf-mascot-star-soft',
    ]) {
      expect(lightBlock).toContain(cssVar)
      expect(darkBlock).toContain(cssVar)
    }

    expect(css).toContain(".qf-mascot[data-shape='deskbot'][data-state='waiting'] .qf-mascot__sym-quest { display: none; }")
    expect(css).toContain(".qf-mascot[data-shape='deskbot'] .qf-mascot__sym-dots,")
    expect(css).toContain(".qf-mascot[data-shape='deskbot'] .qf-mascot__sym-sweat,")
    expect(css).toContain(".qf-mascot[data-shape='deskbot'] .qf-mascot__sym-poke { display: none !important; }")
    expect(css).toContain('.qf-mascot__sym-dizzy-orbit { transform-box: view-box; transform-origin: 256px 56px; }')
  })

  it('静态模式、非交互模式与减弱动效规则保持生效，且试玩橱窗允许左上气泡溢出展示', () => {
    const staticHtml = renderToStaticMarkup(
      createElement(BotMascot, { state: 'thinking', size: 79, interactive: true, look: { animated: false } }),
    )
    expect(staticHtml).toContain('qf-mascot--static')
    expect(staticHtml).not.toContain('qf-mascot__air-symbols')
    expect(staticHtml).not.toContain('qf-mascot__sym-sweat')

    const nonInteractiveHtml = renderToStaticMarkup(
      createElement(BotMascot, { state: 'thinking', size: 24 }),
    )
    expect(nonInteractiveHtml).not.toContain('qf-mascot__air-symbols')
    expect(nonInteractiveHtml).not.toContain('qf-mascot__sym-sweat')

    expect(css).toContain('.qf-mascot.qf-mascot--static .qf-mascot__sym { display: none !important; }')
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.qf-mascot__sym \* \{ animation: none/)
    expect(dialogsSource).toContain('overflow-visible rounded-lg bg-background')
  })
})
