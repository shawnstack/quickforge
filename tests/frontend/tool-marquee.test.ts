import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import {
  MARQUEE_END_PAUSE_MS,
  MARQUEE_RESTART_PAUSE_MS,
  MARQUEE_ROLL_DURATION_MS,
  MARQUEE_SCROLL_SPEED_PX_PER_SECOND,
  MARQUEE_START_DELAY_MS,
  ToolMarqueeController,
  type ToolMarqueeAnimation,
  type ToolMarqueeEnv,
  type ToolMarqueeSpan,
  type ToolMarqueeView,
} from '../../src/lib/tool-marquee'
import { appCss } from '../helpers/app-css'

function createFakeSpan(scrollWidth: number): ToolMarqueeSpan {
  return {
    textContent: '',
    scrollWidth,
    style: { visibility: '', display: '', transform: '' },
  }
}

function createFakeView(scrollWidth: number): ToolMarqueeView {
  return {
    el: { style: { transform: '', visibility: '' } },
    staticSpan: createFakeSpan(0),
    movingSpan: createFakeSpan(scrollWidth),
  }
}

type FakeTimer = { handler: () => void; ms: number; cleared: boolean }

type FakeAnimation = ToolMarqueeAnimation & {
  cancelled: boolean
  resolveFinished: () => void
  target: ToolMarqueeSpan | ToolMarqueeView['el']
}

function createEnv(options: { reducedMotion?: boolean; clientWidth?: number; scrollWidth?: number } = {}) {
  const views: [ToolMarqueeView, ToolMarqueeView] = [
    createFakeView(options.scrollWidth ?? 500),
    createFakeView(options.scrollWidth ?? 500),
  ]
  const timers: FakeTimer[] = []
  const animations: FakeAnimation[] = []
  const env: ToolMarqueeEnv = {
    prefersReducedMotion: () => options.reducedMotion ?? false,
    animate: vi.fn(((target: ToolMarqueeSpan | ToolMarqueeView['el'], keyframes: Array<{ transform: string }>) => {
      let resolveFinished: () => void = () => undefined
      const finished = new Promise<void>((resolve) => { resolveFinished = resolve })
      const animation: FakeAnimation = {
        cancelled: false,
        resolveFinished,
        finished,
        target,
        cancel() { animation.cancelled = true },
      }
      animations.push(animation)
      void keyframes
      return animation
    }) as ToolMarqueeEnv['animate']),
    setTimeout: vi.fn(((handler: () => void, ms: number) => {
      const timer: FakeTimer = { handler, ms, cleared: false }
      timers.push(timer)
      return timer
    }) as ToolMarqueeEnv['setTimeout']),
    clearTimeout: vi.fn(((token: unknown) => {
      (token as FakeTimer).cleared = true
    }) as ToolMarqueeEnv['clearTimeout']),
  }
  const controller = new ToolMarqueeController({
    views,
    getClientWidth: () => options.clientWidth ?? 200,
  }, env)

  const fireTimer = (index: number) => {
    const timer = timers[index]
    if (!timer || timer.cleared) throw new Error(`timer ${index} missing or cleared`)
    timer.handler()
  }

  // 结算一次纵向滚动：resolve 两个 roll 动画并冲刷微任务链。
  const settleRoll = async (rollAnimations: Array<FakeAnimation>) => {
    rollAnimations.forEach((animation) => animation.resolveFinished())
    await Promise.all(rollAnimations.map((animation) => animation.finished))
    await Promise.resolve()
    await Promise.resolve()
  }

  return { controller, views, timers, animations, env, fireTimer, settleRoll }
}

describe('ToolMarqueeController', () => {
  it('starts the first cycle after the start delay when text overflows while running', () => {
    const env = createEnv({ clientWidth: 200, scrollWidth: 500 })
    env.controller.sync('run_command · npm run test', true)

    expect(env.animations).toHaveLength(0)
    expect(env.timers).toHaveLength(1)
    expect(env.timers[0].ms).toBe(MARQUEE_START_DELAY_MS)

    env.fireTimer(0)
    expect(env.animations).toHaveLength(1)
    expect(env.animations[0].target).toBe(env.views[0].movingSpan)
    expect(env.views[0].staticSpan.style.visibility).toBe('hidden')
    expect(env.views[0].movingSpan.style.display).toBe('inline-block')
    expect(env.views[0].staticSpan.textContent).toBe('run_command · npm run test')
    expect(env.views[0].movingSpan.textContent).toBe('run_command · npm run test')
    expect(env.views[1].el.style.visibility).toBe('hidden')
  })

  it('computes keyframes and duration from the measured distance', () => {
    const env = createEnv({ clientWidth: 200, scrollWidth: 500 })
    env.controller.sync('text', true)
    env.fireTimer(0)

    const distance = 300
    const scrollDurationMs = distance / MARQUEE_SCROLL_SPEED_PX_PER_SECOND * 1000
    const returnDurationMs = Math.min(500, Math.max(240, scrollDurationMs * 0.25))
    const expectedDuration = scrollDurationMs + MARQUEE_END_PAUSE_MS + returnDurationMs
    expect(env.env.animate).toHaveBeenCalledTimes(1)
    const call = vi.mocked(env.env.animate).mock.calls[0]
    expect(call[0]).toBe(env.views[0].movingSpan)
    expect(call[2]).toEqual({ duration: expectedDuration, fill: 'forwards' })
    expect(call[1][1]).toMatchObject({ transform: `translateX(-${distance}px)`, easing: 'linear' })
    expect(call[1][2]).toMatchObject({ transform: `translateX(-${distance}px)`, easing: 'ease-out' })
    expect(call[1][3]).toMatchObject({ transform: 'translateX(0)', offset: 1 })
    const offsets = call[1].map((frame) => frame.offset)
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
  })

  it('stays static when not running, empty, reduced motion, or fitting', () => {
    const notRunning = createEnv()
    notRunning.controller.sync('run_command · npm test', false)
    const empty = createEnv()
    empty.controller.sync('', true)
    const reduced = createEnv({ reducedMotion: true })
    reduced.controller.sync('run_command · npm test', true)
    const fitting = createEnv({ clientWidth: 600, scrollWidth: 500 })
    fitting.controller.sync('run_command · npm test', true)

    for (const env of [notRunning, empty, reduced, fitting]) {
      expect(env.timers).toHaveLength(0)
      expect(env.animations).toHaveLength(0)
      for (const view of env.views) {
        expect(view.staticSpan.style.visibility).toBe('')
        expect(view.movingSpan.style.display).toBe('')
      }
    }
  })

  it('rolls the outgoing view up and the incoming view in on text change', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    const horizontal = env.animations[0]

    env.controller.sync('tool B', true)
    expect(horizontal.cancelled).toBe(false)
    expect(env.animations).toHaveLength(3)
    const [outRoll, inRoll] = env.animations.slice(1)
    expect(outRoll.target).toBe(env.views[0].el)
    expect(inRoll.target).toBe(env.views[1].el)
    expect(env.timers).toHaveLength(1)

    const calls = vi.mocked(env.env.animate).mock.calls
    const [outFrames, outOptions] = [calls[1][1], calls[1][2]]
    const [inFrames, inOptions] = [calls[2][1], calls[2][2]]
    expect(outFrames[0]).toMatchObject({ transform: 'translateY(0)' })
    expect(outFrames[1]).toMatchObject({ transform: 'translateY(-100%)', offset: 1 })
    expect(inFrames[0]).toMatchObject({ transform: 'translateY(100%)' })
    expect(inFrames[1]).toMatchObject({ transform: 'translateY(0)', offset: 1 })
    expect(outOptions).toEqual({ duration: MARQUEE_ROLL_DURATION_MS, fill: 'forwards' })
    expect(inOptions).toEqual({ duration: MARQUEE_ROLL_DURATION_MS, fill: 'forwards' })

    expect(env.views[1].staticSpan.textContent).toBe('tool B')
    expect(env.views[1].el.style.visibility).toBe('')
    expect(env.views[1].el.style.transform).toBe('translateY(100%)')
    expect(env.views[0].el.style.transform).toBe('translateY(0)')
  })

  it('finalizes the roll by swapping views and rebuilding horizontal for the new text', async () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    const horizontal = env.animations[0]
    env.controller.sync('tool B', true)
    const rollAnimations = env.animations.slice(1)

    await env.settleRoll(rollAnimations)

    expect(horizontal.cancelled).toBe(true)
    expect(env.views[0].el.style.visibility).toBe('hidden')
    expect(env.views[0].el.style.transform).toBe('')
    expect(env.views[1].el.style.transform).toBe('')
    expect(env.timers).toHaveLength(2)
    expect(env.timers[1].ms).toBe(MARQUEE_START_DELAY_MS)
    expect(env.timers[0].cleared).toBe(false)

    env.fireTimer(1)
    expect(env.animations).toHaveLength(4)
    expect(env.animations[3].target).toBe(env.views[1].movingSpan)
    expect(env.views[1].movingSpan.textContent).toBe('tool B')
  })

  it('updates text in place without rolling when the change is same-line growth (roll=false)', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    const horizontal = env.animations[0]

    env.controller.sync('tool A · grows', true, false, false)

    expect(env.animations).toHaveLength(1)
    expect(env.animations[0]).toBe(horizontal)
    expect(env.views[0].staticSpan.textContent).toBe('tool A · grows')
    expect(env.views[0].movingSpan.textContent).toBe('tool A · grows')
    expect(env.views[0].el.style.visibility).toBe('')
    expect(env.views[0].el.style.transform).toBe('')
    expect(env.views[1].el.style.visibility).toBe('hidden')
    expect(env.views[1].staticSpan.textContent).toBe('')
    expect(horizontal.cancelled).toBe(true)
    expect(env.timers).toHaveLength(2)
    expect(env.timers[1].ms).toBe(MARQUEE_START_DELAY_MS)

    env.controller.sync('new line', true)
    expect(env.animations).toHaveLength(3)
    expect(env.animations[1].target).toBe(env.views[0].el)
    expect(env.animations[2].target).toBe(env.views[1].el)
    expect(env.views[1].staticSpan.textContent).toBe('new line')
  })

  it('switches instantly without rolling when reduced motion, not running, or clearing text', () => {
    const reduced = createEnv({ reducedMotion: true })
    reduced.controller.sync('tool A', true)
    reduced.controller.sync('tool B', true)
    expect(reduced.animations).toHaveLength(0)
    expect(reduced.views[0].staticSpan.textContent).toBe('tool B')
    expect(reduced.views[0].el.style.visibility).toBe('')
    expect(reduced.views[1].el.style.visibility).toBe('hidden')

    const stopped = createEnv()
    stopped.controller.sync('tool A', true)
    stopped.fireTimer(0)
    const horizontal = stopped.animations[0]
    stopped.controller.sync('tool B', false)
    expect(stopped.animations).toHaveLength(1)
    expect(horizontal.cancelled).toBe(true)
    expect(stopped.views[0].staticSpan.textContent).toBe('tool B')
    expect(stopped.views[0].movingSpan.style.display).toBe('')

    const cleared = createEnv()
    cleared.controller.sync('tool A', true)
    cleared.fireTimer(0)
    cleared.controller.sync('', true)
    expect(cleared.animations).toHaveLength(1)
    expect(cleared.animations[0].cancelled).toBe(true)
    expect(cleared.views[0].staticSpan.textContent).toBe('')
  })

  it('keeps scrolling on same-text refreshes even while a roll is in flight', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    env.controller.sync('tool B', true)
    expect(env.animations).toHaveLength(3)
    const [outRoll, inRoll] = env.animations.slice(1)

    env.controller.sync('tool B', true)
    expect(env.animations).toHaveLength(3)
    expect(outRoll.cancelled).toBe(false)
    expect(inRoll.cancelled).toBe(false)
    expect(env.animations[0].cancelled).toBe(false)
    expect(env.timers).toHaveLength(1)
  })

  it('stops the horizontal animation on a same-text refresh once running ends', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    expect(env.animations).toHaveLength(1)

    env.controller.sync('tool A', false)
    expect(env.animations[0].cancelled).toBe(true)
    expect(env.views[0].staticSpan.style.visibility).toBe('')
    expect(env.views[0].movingSpan.style.display).toBe('')
  })

  it('re-measures and rebuilds when restart is requested (width change path)', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    expect(env.animations).toHaveLength(1)

    env.controller.sync('tool A', true, true)
    expect(env.animations[0].cancelled).toBe(true)
    expect(env.timers).toHaveLength(2)
    env.fireTimer(1)
    expect(env.animations).toHaveLength(2)
    expect(env.animations[1].target).toBe(env.views[0].movingSpan)
  })

  it('loops with a restart pause after a cycle finishes', async () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    const first = env.animations[0]

    first.resolveFinished()
    await first.finished
    await Promise.resolve()

    expect(first.cancelled).toBe(true)
    expect(env.views[0].staticSpan.style.visibility).toBe('')
    expect(env.views[0].movingSpan.style.display).toBe('')
    expect(env.views[0].movingSpan.style.transform).toBe('')
    expect(env.timers).toHaveLength(2)
    expect(env.timers[1].ms).toBe(MARQUEE_RESTART_PAUSE_MS)

    env.fireTimer(1)
    expect(env.animations).toHaveLength(2)
  })

  it('finalizes an in-flight roll instantly when a newer text arrives mid-roll', async () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    env.controller.sync('tool B', true)
    const firstRoll = env.animations.slice(1)

    env.controller.sync('tool C', true)
    expect(firstRoll.map((animation) => animation.cancelled)).toEqual([true, true])
    expect(env.views[1].el.style.visibility).toBe('')
    expect(env.views[1].staticSpan.textContent).toBe('tool B')
    expect(env.animations).toHaveLength(5)
    const [secondOutRoll, secondInRoll] = env.animations.slice(3)
    expect(secondOutRoll.target).toBe(env.views[1].el)
    expect(secondInRoll.target).toBe(env.views[0].el)
    expect(env.views[0].staticSpan.textContent).toBe('tool C')
    expect(env.views[0].el.style.transform).toBe('translateY(100%)')

    await env.settleRoll([secondOutRoll, secondInRoll])
    env.fireTimer(2)
    expect(env.animations).toHaveLength(6)
    expect(env.animations[5].target).toBe(env.views[0].movingSpan)
    expect(env.views[0].movingSpan.textContent).toBe('tool C')
  })

  it('dispose cancels the running animation and invalidates pending timers', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)

    env.controller.dispose()
    expect(env.timers[0].cleared).toBe(true)
    expect(env.animations).toHaveLength(0)

    env.controller.sync('tool A', true)
    env.fireTimer(1)
    expect(env.animations).toHaveLength(1)
    env.controller.dispose()
    expect(env.animations[0].cancelled).toBe(true)
    expect(env.views[0].staticSpan.style.visibility).toBe('')
    expect(env.views[0].movingSpan.style.display).toBe('')
  })

  it('dispose cancels an in-flight roll along with the horizontal animation', () => {
    const env = createEnv()
    env.controller.sync('tool A', true)
    env.fireTimer(0)
    env.controller.sync('tool B', true)
    expect(env.animations).toHaveLength(3)

    env.controller.dispose()
    for (const animation of env.animations) {
      expect(animation.cancelled).toBe(true)
    }
    for (const view of env.views) {
      expect(view.el.style.transform).toBe('')
      expect(view.staticSpan.style.visibility).toBe('')
      expect(view.movingSpan.style.display).toBe('')
    }
  })
})

const cssSource = appCss
const sharedRendererSource = readFileSync(new URL('../../src/lib/tool-renderers/shared.tsx', import.meta.url), 'utf8')

function cssRule(selector: string) {
  const pattern = `\n${selector} {`
  const selectorIndex = cssSource.lastIndexOf(pattern)
  if (selectorIndex < 0) throw new Error(`CSS rule not found: ${selector}`)
  const bodyStart = cssSource.indexOf('{', selectorIndex) + 1
  const bodyEnd = cssSource.indexOf('}', bodyStart)
  return cssSource.slice(bodyStart, bodyEnd)
}

type FakeMarqueeElement = {
  className: string
  classList: { contains(name: string): boolean }
  children: FakeMarqueeElement[]
  style: Record<string, string>
  textContent: string
  scrollWidth: number
  clientWidth: number
  attributes: Map<string, string>
  appendChild(child: FakeMarqueeElement): FakeMarqueeElement
  replaceChildren(...children: FakeMarqueeElement[]): void
  querySelector(selector: string): FakeMarqueeElement | null
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
}

class FakeHTMLElement implements FakeMarqueeElement {
  private classes = new Set<string>()
  children: FakeMarqueeElement[] = []
  style: Record<string, string> = {}
  textContent = ''
  scrollWidth = 500
  clientWidth = 200
  attributes = new Map<string, string>()

  get className() { return [...this.classes].join(' ') }
  set className(value: string) { this.classes = new Set(value.split(/\s+/).filter(Boolean)) }
  get classList() { return { contains: (name: string) => this.classes.has(name) } }

  appendChild(child: FakeMarqueeElement) {
    this.children.push(child)
    return child
  }

  replaceChildren(...children: FakeMarqueeElement[]) {
    this.children = [...children]
  }

  querySelector(selector: string): FakeMarqueeElement | null {
    const className = selector.startsWith('.') ? selector.slice(1) : ''
    for (const child of this.children) {
      if (className && child.classList.contains(className)) return child
      const nested = child.querySelector(selector)
      if (nested) return nested
    }
    return null
  }

  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
}

function quickForgeToolMarqueeClass() {
  const output = ts.transpileModule(sharedRendererSource, {
    fileName: 'shared.tsx',
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React },
  }).outputText
  const sourceFile = ts.createSourceFile('shared.js', output, ts.ScriptTarget.ES2023, true, ts.ScriptKind.JS)
  const declaration = sourceFile.statements.find(
    (statement): statement is ts.ClassDeclaration => ts.isClassDeclaration(statement)
      && statement.name?.text === 'QuickForgeToolMarquee',
  )
  if (!declaration) throw new Error('Transpiled QuickForgeToolMarquee not found')

  const controllerInstances: Array<{ host: { views: Array<{ el: FakeMarqueeElement }> }; sync: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> = []
  class FakeController {
    host: { views: Array<{ el: FakeMarqueeElement }> }
    sync = vi.fn()
    dispose = vi.fn()
    constructor(host: { views: Array<{ el: FakeMarqueeElement }> }) {
      this.host = host
      host.views[1].el.style.visibility = 'hidden'
      controllerInstances.push(this)
    }
  }
  class FakeResizeObserver {
    observe = vi.fn()
    disconnect = vi.fn()
  }
  const factory = new Function(
    'HTMLElement',
    'customElementBase',
    'document',
    'ResizeObserver',
    'ToolMarqueeController',
    'marqueeEnv',
    'requestAnimationFrame',
    `${declaration.getText(sourceFile)}; return QuickForgeToolMarquee`,
  )
  const Marquee = factory(
    FakeHTMLElement,
    FakeHTMLElement,
    { createElement: () => new FakeHTMLElement() },
    FakeResizeObserver,
    FakeController,
    {},
    (callback: () => void) => callback(),
  ) as new () => FakeHTMLElement & {
    connectedCallback(): void
    disconnectedCallback(): void
    attributeChangedCallback(name?: string): void
  }
  return { Marquee, controllerInstances }
}

describe('QuickForgeToolMarquee wiring regressions', () => {
  it('lets only the subagent title consume the remaining summary width', () => {
    expect(cssRule('.quickforge-tool-title')).toMatch(/flex:\s*0 1 auto/)
    expect(cssRule('.quickforge-subagent-title')).toMatch(/flex:\s*1 1 auto/)
    expect(cssRule('.quickforge-subagent-title')).not.toMatch(/flex:\s*0 1 auto/)
  })

  it('reuses exactly two controlled views after disconnect and reconnect', () => {
    const { Marquee, controllerInstances } = quickForgeToolMarqueeClass()
    const element = new Marquee()
    element.setAttribute('text', 'run_command · npm test')
    element.setAttribute('running', 'true')

    element.connectedCallback()
    expect(element.children).toHaveLength(2)
    const originalViews = [...element.children]
    expect(controllerInstances).toHaveLength(1)
    expect(controllerInstances[0].sync).toHaveBeenLastCalledWith('run_command · npm test', true, false, true)

    element.disconnectedCallback()
    expect(controllerInstances[0].dispose).toHaveBeenCalledOnce()
    element.connectedCallback()

    expect(element.children).toHaveLength(2)
    expect(element.children).toEqual(originalViews)
    expect(controllerInstances).toHaveLength(2)
    expect(controllerInstances[1].host.views.map((view) => view.el)).toEqual(originalViews)
    expect(originalViews[0].style.visibility).toBe('')
    expect(originalViews[1].style.visibility).toBe('hidden')
    expect(controllerInstances[1].sync).toHaveBeenLastCalledWith('run_command · npm test', true, false, true)

    element.setAttribute('text', 'read_file · src/index.css')
    element.attributeChangedCallback('text')
    expect(controllerInstances[1].sync).toHaveBeenLastCalledWith('read_file · src/index.css', true, false, true)
  })

  it('passes the roll intent to the controller and consumes the marker once', () => {
    const { Marquee, controllerInstances } = quickForgeToolMarqueeClass()
    expect((Marquee as unknown as { observedAttributes: string[] }).observedAttributes).toContain('roll')

    const element = new Marquee()
    element.setAttribute('text', 'line A')
    element.setAttribute('running', 'true')
    element.connectedCallback()
    const controller = controllerInstances[0]
    expect(controller.sync).toHaveBeenLastCalledWith('line A', true, false, true)

    element.setAttribute('roll', 'false')
    element.attributeChangedCallback('roll')
    element.setAttribute('text', 'line A grows')
    element.attributeChangedCallback('text')
    expect(controller.sync).toHaveBeenLastCalledWith('line A grows', true, false, false)

    element.setAttribute('text', 'line B')
    element.attributeChangedCallback('text')
    expect(controller.sync).toHaveBeenLastCalledWith('line B', true, false, true)

    element.setAttribute('roll', 'true')
    element.attributeChangedCallback('roll')
    element.setAttribute('text', 'line C')
    element.attributeChangedCallback('text')
    expect(controller.sync).toHaveBeenLastCalledWith('line C', true, false, true)
  })
})
