import { describe, expect, it } from 'vitest'
import {
  INPUT_CLAMP_CONTROL_SAFE_AREA_PX,
  InputClampController,
  inputClampContentHeight,
  inputClampHeight,
  inputClampPhase,
  type InputClampBox,
  type InputClampEnv,
  type InputClampPhase,
} from '../../src/lib/input-clamp'

function createFakeEnv(options: { reduced?: boolean } = {}) {
  const timers: Array<() => void> = []
  const env: InputClampEnv = {
    prefersReducedMotion: () => Boolean(options.reduced),
    setTimeout: (handler) => { timers.push(handler); return timers.length },
    clearTimeout: () => { timers.length = 0 },
  }
  return {
    env,
    flushTimers: () => { timers.splice(0).forEach((run) => run()) },
    pendingTimers: () => timers.length,
  }
}

type FakeBox = {
  box: InputClampBox
  attrs: Map<string, string>
  style: { maxHeight: string }
  reflowReads: () => number
}

function createFakeBox(): FakeBox {
  const attrs = new Map<string, string>()
  const style = { maxHeight: '' }
  let reflowReads = 0
  const box: InputClampBox = {
    scrollHeight: 0,
    get offsetHeight() { reflowReads += 1; return 10 },
    style,
    setAttribute: (name, value) => { attrs.set(name, value) },
  }
  return { box, attrs, style, reflowReads: () => reflowReads }
}

function createController(options: {
  natural: number
  clamp: number
  collapsed?: number
  layout?: number
  reduced?: boolean
  states?: Array<{ expanded: boolean; phase: InputClampPhase }>
}) {
  const fakeBox = createFakeBox()
  const fakeEnv = createFakeEnv({ reduced: options.reduced })
  const controller = new InputClampController({
    box: fakeBox.box,
    env: fakeEnv.env,
    getClampHeightPx: () => options.clamp,
    ...(options.collapsed !== undefined ? { getCollapsedHeightPx: () => options.collapsed! } : {}),
    getNaturalHeightPx: () => options.natural,
    ...(options.layout !== undefined ? { getLayoutHeightPx: () => options.layout! } : {}),
    ...(options.states ? { onStateApplied: (expanded: boolean, phase: InputClampPhase) => options.states!.push({ expanded, phase }) } : {}),
  })
  return { controller, ...fakeBox, ...fakeEnv }
}

describe('inputClampHeight', () => {
  it('keeps a six-line text budget and adds one deterministic control safe area', () => {
    const contentHeight = inputClampContentHeight(22.75, 26)
    expect(contentHeight).toBe(Math.ceil(6 * 22.75 + 26))
    expect(inputClampHeight(22.75, 26)).toBe(contentHeight + INPUT_CLAMP_CONTROL_SAFE_AREA_PX)
    expect(inputClampHeight(20, 0)).toBe(150)
  })

  it('supports custom line counts and clamps invalid inputs', () => {
    expect(inputClampContentHeight(20, 10, 3)).toBe(70)
    expect(inputClampHeight(20, 10, 3)).toBe(100)
    expect(inputClampHeight(20, 10, 3, 0)).toBe(70)
    expect(inputClampHeight(0, 10)).toBe(0)
    expect(inputClampHeight(Number.NaN, 10)).toBe(0)
    expect(inputClampHeight(20, -5)).toBe(150)
  })
})

describe('inputClampPhase', () => {
  it('treats an unusable clamp height or fitting content as fits', () => {
    expect(inputClampPhase(500, 0, false)).toBe('fits')
    expect(inputClampPhase(163, 163, false)).toBe('fits')
    expect(inputClampPhase(163.5, 163, true)).toBe('fits')
  })

  it('returns collapsed or expanded for overflowing content', () => {
    expect(inputClampPhase(164, 163, false)).toBe('collapsed')
    expect(inputClampPhase(164, 163, true)).toBe('expanded')
  })
})

describe('InputClampController', () => {
  it('sync applies the collapsed state with data attributes and no stale inline max-height', () => {
    const { controller, attrs, style } = createController({ natural: 500, clamp: 163 })
    controller.sync()
    expect(attrs.get('data-quickforge-fits')).toBe('false')
    expect(attrs.get('data-quickforge-clamped')).toBe('true')
    expect(attrs.get('data-quickforge-expanded')).toBe('false')
    expect(style.maxHeight).toBe('')
  })

  it('sync keeps fitting content natural and unclamped without applying a collapsed height', () => {
    const { controller, attrs, style } = createController({ natural: 100, clamp: 163, collapsed: 193 })
    controller.sync()
    controller.sync()
    expect(attrs.get('data-quickforge-fits')).toBe('true')
    expect(attrs.get('data-quickforge-clamped')).toBe('false')
    expect(style.maxHeight).toBe('')
  })

  it('expanding animates to the natural height then settles to none', () => {
    const { controller, style, flushTimers, pendingTimers } = createController({ natural: 500, clamp: 163 })
    controller.sync()
    controller.setExpanded(true)
    expect(style.maxHeight).toBe('500px')
    expect(pendingTimers()).toBe(1)
    flushTimers()
    expect(style.maxHeight).toBe('none')
  })

  it('collapsing transitions through the layout height to the safe-area clamp', () => {
    const { controller, style, flushTimers, reflowReads, attrs } = createController({ natural: 500, layout: 530, clamp: 163, collapsed: 193 })
    controller.sync()
    controller.setExpanded(true)
    expect(style.maxHeight).toBe('530px')
    flushTimers()
    expect(style.maxHeight).toBe('none')

    controller.setExpanded(false)
    expect(reflowReads()).toBeGreaterThanOrEqual(1)
    expect(style.maxHeight).toBe('193px')
    expect(attrs.get('data-quickforge-clamped')).toBe('true')
    expect(attrs.get('data-quickforge-expanded')).toBe('false')
  })

  it('reports state through onStateApplied for each sync and toggle', () => {
    const states: Array<{ expanded: boolean; phase: InputClampPhase }> = []
    const { controller } = createController({ natural: 500, clamp: 163, states })
    controller.sync()
    controller.toggle()
    expect(states.map((state) => state.phase)).toEqual(['collapsed', 'expanded'])
    expect(controller.isExpanded()).toBe(true)
  })

  it('skips the animation when the user prefers reduced motion', () => {
    const { controller, style, pendingTimers } = createController({ natural: 500, clamp: 163, reduced: true })
    controller.sync()
    controller.setExpanded(true)
    expect(style.maxHeight).toBe('none')
    expect(pendingTimers()).toBe(0)

    controller.setExpanded(false)
    expect(style.maxHeight).toBe('')
  })

  it('re-setting the same expanded value re-syncs and settles immediately', () => {
    const { controller, style, pendingTimers } = createController({ natural: 500, clamp: 163 })
    controller.setExpanded(true)
    expect(pendingTimers()).toBe(1)
    controller.setExpanded(true)
    expect(pendingTimers()).toBe(0)
    expect(style.maxHeight).toBe('none')
  })

  it('dispose cancels the pending settle timer', () => {
    const { controller, style, flushTimers } = createController({ natural: 500, clamp: 163 })
    controller.setExpanded(true)
    controller.dispose()
    flushTimers()
    expect(style.maxHeight).toBe('500px')
  })
})
