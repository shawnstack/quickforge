// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatSurface, type WindowedChatSurfaceHandle } from '../../src/components/chat/surface/ChatSurface'
import type { AgentEvent, AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import { WINDOW_TURNS } from '../../src/components/chat/windowed-messages'

const TAIL_ROWS = WINDOW_TURNS * 2

const VIEWPORT = 1600
const ROW_HEIGHT = 60

/**
 * 20 轮、每轮 2 条：尾窗 `WINDOW_TURNS`(12) 轮只有 24 行（1440px），不足一屏（1600px）；
 * 前面还有 8 轮未渲染。视口高度是按「尾窗必须不足一屏」反推的——改 `WINDOW_TURNS`
 * 时同步调这里，否则「布局盒出现后守卫要把窗口撑到填满视口」这条前提就不成立。
 */
function conversation(): AgentMessage[] {
  const all: AgentMessage[] = []
  for (let turn = 0; turn < 20; turn += 1) {
    for (let k = 0; k < 2; k += 1) {
      const text = `t${turn}-${k}`
      all.push({
        role: k === 0 ? 'user' : 'assistant',
        content: k === 0 ? text : [{ type: 'text', text }],
        timestamp: all.length,
      } as unknown as AgentMessage)
    }
  }
  return all
}

type ResizeCallback = (entries: Array<{ contentRect: { width: number; height: number } }>) => void

/** 可由测试显式触发的 ResizeObserver：产品代码订阅后，测试决定「尺寸何时出现」。 */
function installResizeObserverStub() {
  const callbacks = new Map<Element, ResizeCallback>()
  class ControlledResizeObserver {
    constructor(private readonly callback: ResizeCallback) {}
    observe(target: Element): void { callbacks.set(target, this.callback); this.own.add(target) }
    unobserve(target: Element): void { callbacks.delete(target); this.own.delete(target) }
    // 与真实语义一致：disconnect 只清掉本实例的订阅，别的观察者不受影响。
    disconnect(): void { for (const target of this.own) if (callbacks.get(target) === this.callback) callbacks.delete(target); this.own.clear() }
    private readonly own = new Set<Element>()
  }
  vi.stubGlobal('ResizeObserver', ControlledResizeObserver)
  return {
    /** 通知所有订阅者「尺寸变了」。 */
    fire() {
      for (const [target, callback] of [...callbacks]) {
        callback([{ contentRect: { width: 1000, height: (target as HTMLElement).clientHeight } }])
      }
    },
    /** 某个元素上有没有活跃的订阅。子组件（滑块、工具渲染器等）各有自己的观察者，只看滚动容器。 */
    observing: (target: Element) => callbacks.has(target),
    count: () => callbacks.size,
  }
}

describe('window fill guard wakes up once the panel gets a layout box', () => {
  let container: HTMLDivElement
  let root: Root
  let resize: ReturnType<typeof installResizeObserverStub>
  let hasLayout: boolean
  let scroller: HTMLElement | null

  const mountedRows = () => container.querySelectorAll('.qf-message-list > [data-message-index]').length
  const contentHeight = () => mountedRows() * ROW_HEIGHT

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    resize = installResizeObserverStub()
    hasLayout = false
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function mountSurface(messages: AgentMessage[]) {
    const listeners = new Set<(event: AgentEvent) => void>()
    const agent = {
      sessionId: 'fill-guard',
      subscribe: vi.fn((listener: (event: AgentEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener) }),
      prompt: vi.fn(async () => {}),
      abort: vi.fn(),
      state: { systemPrompt: '', messages, tools: [], pendingToolCalls: new Set<string>(), isStreaming: false, model: undefined, thinkingLevel: 'off' },
    }
    const surfaceRef: { current: WindowedChatSurfaceHandle | null } = { current: null }
    const onLoadOlderPage = vi.fn(async () => false)
    act(() => {
      root.render(createElement(ChatSurface, {
        agent: agent as never,
        onLoadOlderPage,
        messageOffset: 0,
        ref: (handle: WindowedChatSurfaceHandle | null) => { surfaceRef.current = handle },
      } as never))
    })
    scroller = container.querySelector<HTMLElement>('.qf-scroll-container')
    if (!scroller) throw new Error('scroll container not mounted')
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => (hasLayout ? VIEWPORT : 0) })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => (hasLayout ? Math.max(VIEWPORT, contentHeight()) : 0) })
    return { surfaceRef, onLoadOlderPage }
  }

  const settle = async () => { for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }

  it('does not extend the window while the panel has no layout box (nothing to measure)', async () => {
    await mountSurface(conversation())
    await settle()
    expect(mountedRows()).toBeLessThanOrEqual(TAIL_ROWS)
  })

  it('extends the window until the content fills the viewport once a layout box appears', async () => {
    await mountSurface(conversation())
    await settle()
    expect(mountedRows()).toBeLessThanOrEqual(TAIL_ROWS)

    hasLayout = true
    await act(async () => { resize.fire() })
    await settle()
    await act(async () => { resize.fire() })
    await settle()

    expect(mountedRows()).toBeGreaterThanOrEqual(Math.ceil(VIEWPORT / ROW_HEIGHT))
  })

  it('stops extending at the first turn (never loops past the beginning)', async () => {
    const short: AgentMessage[] = []
    for (let turn = 0; turn < 3; turn += 1) {
      short.push({ role: 'user', content: `u${turn}`, timestamp: turn * 2 } as AgentMessage)
      short.push({ role: 'assistant', content: [{ type: 'text', text: `a${turn}` }], timestamp: turn * 2 + 1 } as unknown as AgentMessage)
    }
    await mountSurface(short)
    await settle()
    hasLayout = true
    for (let i = 0; i < 4; i += 1) { await act(async () => { resize.fire() }); await settle() }

    expect(mountedRows()).toBe(6)
  })

  it('drops the ResizeObserver subscription once it has woken the guard', async () => {
    await mountSurface(conversation())
    await settle()
    expect(resize.observing(scroller!)).toBe(true)
    hasLayout = true
    await act(async () => { resize.fire() })
    await settle()
    expect(resize.observing(scroller!)).toBe(false)
  })

  it('drops the ResizeObserver subscription on unmount, even if the panel never got a layout box', async () => {
    await mountSurface(conversation())
    await settle()
    expect(resize.observing(scroller!)).toBe(true)
    act(() => root.unmount())
    expect(resize.observing(scroller!)).toBe(false)
  })

  it('still fills the original tail window if an early wheel detaches follow before layout appears', async () => {
    const { surfaceRef } = await mountSurface(conversation())
    await settle()
    surfaceRef.current?.setAutoScroll(false)
    hasLayout = true
    await act(async () => { resize.fire() })
    await settle()
    await act(async () => { resize.fire() })
    await settle()

    expect(mountedRows()).toBeGreaterThanOrEqual(Math.ceil(VIEWPORT / ROW_HEIGHT))
  })

  it('releases the in-flight flag so a later page can still extend the window', async () => {
    const { surfaceRef } = await mountSurface(conversation())
    await settle()
    hasLayout = true
    await act(async () => { resize.fire() })
    await settle()
    const afterFill = mountedRows()
    expect(afterFill).toBeGreaterThan(TAIL_ROWS)

    const before = surfaceRef.current!.getWindowStart()
    const pending = surfaceRef.current!.loadMoreMessages()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await pending
    expect(surfaceRef.current!.getWindowStart()).toBeLessThan(before)
  })
})
