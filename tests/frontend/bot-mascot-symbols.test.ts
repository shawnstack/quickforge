// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotMascot } from '@/components/bots/mascot/BotMascot'
import { MASCOT_SHAPES, getMascotSeries } from '@/components/bots/mascot/mascot-geometry'
import { MASCOT_SCRATCH_MS } from '@/components/bots/mascot/mascot-interactions'
import { getMascotSymbolAnchor } from '@/components/bots/mascot/mascot-symbols'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const readRepoFile = (relative: string) => readFileSync(join(REPO_ROOT, relative), 'utf8')
const css = readRepoFile('src/components/bots/mascot/mascot-anim.css')
const dialogsSource = readRepoFile('src/components/bots/BotDialogs.tsx')

describe('Bot 形象极简杂志单线记号与光核光学涟漪', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('猫猫与纸面轻灵渲染独立空气层单线微记号；光核系列不渲染外部气泡，改用光学涟漪', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    for (const shape of MASCOT_SHAPES) {
      const anchor = getMascotSymbolAnchor(shape)
      expect(anchor.x).toBeGreaterThan(70)
      expect(anchor.y).toBeGreaterThan(10)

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
      const ripple = host.querySelector('.qf-mascot__ripple')
      expect(body).not.toBeNull()

      if (getMascotSeries(shape) === 'orbs') {
        expect(air).toBeNull()
        expect(ripple).not.toBeNull()
      } else {
        expect(ripple).toBeNull()
        expect(air).not.toBeNull()
        expect(body?.contains(air)).toBe(false)
        expect(air?.getAttribute('pointer-events')).toBe('none')

        for (const cls of [
          '.qf-mascot__sym-dots',
          '.qf-mascot__sym-work',
          '.qf-mascot__sym-spark',
          '.qf-mascot__sym-wait',
          '.qf-mascot__sym-bang',
          '.qf-mascot__sym-zz',
          '.qf-mascot__sym-poke',
          '.qf-mascot__sym-quest',
          '.qf-mascot__sym-dizzy',
        ]) {
          expect(air?.querySelector(cls)).not.toBeNull()
        }

        if (getMascotSeries(shape) === 'cats') {
          expect(host.querySelector('.qf-mascot__cute-paw')).not.toBeNull()
          expect(air?.querySelector('.qf-mascot__sym-hiss')).not.toBeNull()
          expect(air?.querySelector('.qf-mascot__sym-anger')).not.toBeNull()
          const scratch = air?.querySelector('.qf-mascot__sym-scratch')
          expect(scratch?.getAttribute('fill')).toBe('var(--qf-m-claw)')
          expect(scratch?.querySelectorAll('.qf-mascot__slash')).toHaveLength(3)
          expect(air?.querySelector('.qf-mascot__sym-puff')).not.toBeNull()
        } else {
          expect(host.querySelector('.qf-mascot__cute-paw')).toBeNull()
          expect(air?.querySelector('.qf-mascot__sym-scratch')).toBeNull()
        }
      }
    }

    await act(async () => {
      root.unmount()
    })
  })

  it('猫猫系列在 DOM 连续点击 3 次依次进入 poke → hiss → scratch，挠完转 sulking 且再点反手挠', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          createElement(BotMascot, {
            state: 'idle',
            size: 79,
            look: { shape: 'cat_peek', animated: true },
            interactive: true,
          }),
        )
      })

      const svg = () => host.querySelector<SVGSVGElement>('svg.qf-mascot')
      const clickCat = async () => {
        await act(async () => {
          host.querySelector<SVGElement>('.qf-mascot__ball')?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
        })
      }

      expect(host.querySelector('.qf-mascot__peek-paw-r')).not.toBeNull()
      await clickCat()
      expect(svg()?.getAttribute('data-interact')).toBe('poke')
      await clickCat()
      expect(svg()?.getAttribute('data-interact')).toBe('hiss')
      await clickCat()
      expect(svg()?.getAttribute('data-interact')).toBe('scratch')

      await act(async () => {
        vi.advanceTimersByTime(MASCOT_SCRATCH_MS)
      })
      expect(svg()?.getAttribute('data-interact')).toBe('sulking')

      await clickCat()
      expect(svg()?.getAttribute('data-interact')).toBe('scratch')
    } finally {
      await act(async () => {
        root.unmount()
      })
      vi.useRealTimers()
    }
  })

  it('静态模式、非交互模式、小尺寸 LOD 与减弱动效规则均不展示外部浮标', () => {
    const staticHtml = renderToStaticMarkup(
      createElement(BotMascot, { state: 'thinking', size: 79, interactive: true, look: { shape: 'cat_kuro', animated: false } }),
    )
    expect(staticHtml).toContain('qf-mascot--static')
    expect(staticHtml).not.toContain('qf-mascot__air-symbols')

    const nonInteractiveHtml = renderToStaticMarkup(
      createElement(BotMascot, { state: 'thinking', size: 79, look: { shape: 'cat_kuro' } }),
    )
    expect(nonInteractiveHtml).not.toContain('qf-mascot__air-symbols')

    const compactHtml = renderToStaticMarkup(
      createElement(BotMascot, { state: 'thinking', size: 24, interactive: true, look: { shape: 'cat_kuro' } }),
    )
    expect(compactHtml).toContain('qf-mascot--compact')
    expect(compactHtml).not.toContain('qf-mascot__air-symbols')

    expect(css).toContain('.qf-mascot.qf-mascot--static .qf-mascot__sym { display: none !important; }')
    expect(css).toContain('.qf-mascot.qf-mascot--static .qf-mascot__cute-paw { display: none !important; }')
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.qf-mascot__sym \* \{[\s\S]*animation: none/)
    expect(dialogsSource).toContain('overflow-visible rounded-lg bg-background')
  })
})
