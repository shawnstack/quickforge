// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatSurface, type WindowedChatSurfaceHandle } from '../../src/components/chat/surface/ChatSurface'
import type { AgentEvent, AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import { WINDOW_TURNS } from '../../src/components/chat/windowed-messages'

/** 尾窗行数：每轮 2 条，首屏挂 `WINDOW_TURNS` 轮。 */
const TAIL_ROWS = WINDOW_TURNS * 2

/**
 * 「视口填满守卫」在面板**还没有布局尺寸**时被唤醒（回归：翻到顶翻不动）。
 *
 * 现象：某些会话往上翻到顶后再也翻不动，往下滚反而一直加载、滚动条越来越短。
 * 成因：会话视图在保活池里是 `display: none`，切回来才可见；守卫在挂载那一刻
 * 读到 `clientHeight = 0` 就放弃了，而它的依赖里没有任何一项会因「尺寸出现」
 * 而变化，于是再也不重试。尾窗最后几轮很矮时首屏内容不足一屏 —— 没有可滚动
 * 范围，向上翻页的两个触发器（scroll 事件 / 脱离贴底后的滚轮）都失效；而向下
 * 翻页的触发器（距底 ≤ 80px）在这种状态下恒成立，一往下滚就加载。
 *
 * 这组用例钉住：尺寸出现后守卫必须重新评估，把窗口撑到填满视口。
 */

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
    // 受控几何：挂载在保活池里时没有布局盒（clientHeight = 0），之后才有。
    // jsdom 的限制：首次渲染期间 effect 已读过一次原生 clientHeight（0），
    // 所以本夹具只能表达「挂载时没尺寸、后来才有」这一种情形——正是缺陷场景。
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => (hasLayout ? VIEWPORT : 0) })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => (hasLayout ? Math.max(VIEWPORT, contentHeight()) : 0) })
    return { surfaceRef, onLoadOlderPage }
  }

  const settle = async () => { for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }

  it('does not extend the window while the panel has no layout box (nothing to measure)', async () => {
    await mountSurface(conversation())
    await settle()
    // 没有尺寸时不该乱撑窗口：此时任何测量都是无意义的。
    expect(mountedRows()).toBeLessThanOrEqual(TAIL_ROWS)
  })

  it('extends the window until the content fills the viewport once a layout box appears', async () => {
    await mountSurface(conversation())
    await settle()
    expect(mountedRows()).toBeLessThanOrEqual(TAIL_ROWS)

    // 面板变为可见（保活池切回 / 入场动画结束）：布局盒出现。
    hasLayout = true
    await act(async () => { resize.fire() })
    await settle()
    await act(async () => { resize.fire() })
    await settle()

    // 窗口被撑到至少填满一屏（800px / 60px ≈ 14 行），而不是停在尾窗的 6 行。
    expect(mountedRows()).toBeGreaterThanOrEqual(Math.ceil(VIEWPORT / ROW_HEIGHT))
  })

  it('stops extending at the first turn (never loops past the beginning)', async () => {
    // 整段只有 3 轮 6 条：撑到头也只有 6 行，守卫必须停下来而不是无限重试。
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
    // 只在「等尺寸」期间订阅：唤醒之后不能再挂在滚动容器上（保活池里隐藏的视图会长期存在）。
    await mountSurface(conversation())
    await settle()
    expect(resize.observing(scroller!)).toBe(true)
    hasLayout = true
    await act(async () => { resize.fire() })
    await settle()
    expect(resize.observing(scroller!)).toBe(false)
  })

  it('drops the ResizeObserver subscription on unmount, even if the panel never got a layout box', async () => {
    // 还在「等尺寸」时就被卸载（读者切走、保活池淘汰）：cleanup 必须断开订阅。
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

    // 守卫跑完之后，正常的滚动翻页仍然可用（在飞标志没有卡在 true）。
    // `loadMoreMessages` 的 Promise 在窗口提交时 resolve。不能写成
    // `await act(async () => { await loadMoreMessages() })`：它的 resolve 依赖
    // `act` 自己 flush 提交，而 `act` 又在等它 —— 互相等待。先起调用，再用
    // 独立的 `act` 片段推进提交。
    const before = surfaceRef.current!.getWindowStart()
    const pending = surfaceRef.current!.loadMoreMessages()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await pending
    expect(surfaceRef.current!.getWindowStart()).toBeLessThan(before)
  })
})
