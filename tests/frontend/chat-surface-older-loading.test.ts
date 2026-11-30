// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatSurface, type WindowedChatSurfaceHandle } from '../../src/components/chat/surface/ChatSurface'
import type { AgentMessage } from '../../src/components/chat/surface/ChatTypes'

/**
 * 上翻一页的可见反馈：顶部加载指示器 + 新挂载行淡入。
 *
 * 读者的原始反馈是「上翻时内容凭空多出来一截，没有任何加载感」。这两条契约
 * 一起构成「先看到加载、再看到内容」：
 *
 * 1. 指示器必须比内容**先**上屏。本地窗口扩展是一次同步 commit，所以提交被推到
 *    下一帧；把 `pageOlderInNextFrame` 改回直接 `runWindowTransaction`，第一条
 *    用例立刻变红（同一批 setState 下，指示器与内容同帧出现）。
 * 2. 指示器收起要走最短可见窗口，否则快速连翻时每页闪一下；把 `hideOlderLoading`
 *    改成直接 `setOlderLoading(false)`，第二条用例变红。
 * 3. 指示器绝不进文档流：它做成 `.qf-message-list` 的第一行会把内容整体下推一次，
 *    与阅读锚点补偿叠加成「抖一下」。
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(HERE, '..', '..')
const readRepoFile = (relativePath: string) => readFileSync(join(REPO_ROOT, relativePath), 'utf8')

/** 一帧的等待：jsdom 的 rAF 落在 ~16ms 的定时器上。 */
const FRAME_MS = 60
/** 超过指示器最短可见时长（240ms）的等待。 */
const MIN_VISIBLE_MS = 400

function conversation(turns: number): AgentMessage[] {
  const all: AgentMessage[] = []
  for (let turn = 0; turn < turns; turn += 1) {
    all.push({ role: 'user', content: `u${turn}`, timestamp: all.length } as unknown as AgentMessage)
    all.push({
      role: 'assistant',
      content: [{ type: 'text', text: `a${turn}` }],
      timestamp: all.length,
    } as unknown as AgentMessage)
  }
  return all
}

type PendingPage = {
  resolve: (applied: boolean) => void
  promise: Promise<boolean>
}

function deferredPage(): PendingPage {
  let resolve!: (applied: boolean) => void
  const promise = new Promise<boolean>((res) => { resolve = res })
  return { resolve, promise }
}

describe('paging up shows a loading indicator before the older rows appear', () => {
  let container: HTMLDivElement
  let root: Root

  const loaderVisible = () => container.querySelector('.quickforge-older-loader')?.getAttribute('data-visible') === 'true'
  const freshRows = () => container.querySelectorAll('.qf-message-list > .qf-message-row-fresh')
  const mountedRows = () => container.querySelectorAll('.qf-message-list > [data-message-index]')

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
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

  async function mountSurface(messages: AgentMessage[], onLoadOlderPage: () => Promise<boolean> = async () => false) {
    const agent = {
      sessionId: 'older-loader',
      subscribe: vi.fn(() => () => {}),
      prompt: vi.fn(async () => {}),
      abort: vi.fn(),
      state: {
        systemPrompt: '',
        messages,
        tools: [],
        pendingToolCalls: new Set<string>(),
        isStreaming: false,
        model: undefined,
        thinkingLevel: 'off',
      },
    }
    const surfaceRef: { current: WindowedChatSurfaceHandle | null } = { current: null }
    act(() => {
      root.render(createElement(ChatSurface, {
        agent: agent as never,
        onLoadOlderPage,
        messageOffset: 0,
        ref: (handle: WindowedChatSurfaceHandle | null) => { surfaceRef.current = handle },
      } as never))
    })
    return { surfaceRef, onLoadOlderPage }
  }

  const settleFrame = async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, FRAME_MS)) })
  }

  it('lights the indicator one frame BEFORE the window extends, then fades it out', async () => {
    const { surfaceRef } = await mountSurface(conversation(20))
    const startBefore = surfaceRef.current!.getWindowStart()
    expect(startBefore).toBeGreaterThan(0)
    // 面板初装不该有加载感。
    expect(loaderVisible()).toBe(false)

    const pending = surfaceRef.current!.loadMoreMessages()
    // 只推进微任务：指示器的 setState 已提交，但窗口提交还排在下一帧。
    await act(async () => {})

    expect(loaderVisible()).toBe(true)
    // 关键断言：内容还没进来。指示器先上屏 = 读者先看到「在加载」。
    expect(surfaceRef.current!.getWindowStart()).toBe(startBefore)

    await settleFrame()
    await pending

    // 内容到了：窗口起点前移，且新挂载的行被标成淡入行。
    expect(surfaceRef.current!.getWindowStart()).toBeLessThan(startBefore)
    const fresh = freshRows()
    expect(fresh.length).toBeGreaterThan(0)
    // 只有新插入的那批行淡入，已经看过的行不动（否则整块内容一起闪）。
    expect(fresh.length).toBeLessThan(mountedRows().length)

    // 刚提交完不能立刻收：那只是一次闪烁。
    expect(loaderVisible()).toBe(true)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, MIN_VISIBLE_MS)) })
    expect(loaderVisible()).toBe(false)
  })

  it('keeps the indicator lit while the server page is in flight, and drops it at once when nothing came back', async () => {
    const page = deferredPage()
    // 短会话不触发窗口化：窗口起点就是 0、`hasMore()` 为 false，翻页只能问服务端。
    const { surfaceRef } = await mountSurface(conversation(3), () => page.promise)
    expect(surfaceRef.current!.getWindowStart()).toBe(0)

    const pending = surfaceRef.current!.loadMoreMessages()
    await act(async () => {})
    expect(loaderVisible()).toBe(true)

    // 服务端明确回答「没有更早的了」：不留假的加载尾巴，直接收。
    await act(async () => {
      page.resolve(false)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(loaderVisible()).toBe(false)
    await pending
  })

  it('does not show the older-page indicator while paging forward', async () => {
    const { surfaceRef } = await mountSurface(conversation(20))
    surfaceRef.current!.setAutoScroll(false)
    const pending = surfaceRef.current!.loadNewerMessages()
    await act(async () => {})
    expect(loaderVisible()).toBe(false)
    await settleFrame()
    await pending
    // 向前翻页只会追加/逐出，没有「更早的对话」可加载。
    expect(freshRows().length).toBe(0)
  })

  it('keeps the indicator out of the document flow and honours reduced motion', () => {
    const css = readRepoFile('src/styles/chat/messages.css')
    const loaderRule = css.slice(css.indexOf('.quickforge-older-loader {'))
    // 绝对定位 + 不吃指针事件：既不改变 scrollHeight（阅读锚点不受影响），
    // 也不拦滚动/选中。
    expect(loaderRule).toContain('position: absolute')
    expect(loaderRule).toContain('pointer-events: none')
    expect(loaderRule).toContain('transition:')
    // Keyframes 必须有降级（DESIGN_LANGUAGE 约束）。
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toContain('.quickforge-older-loader-icon')
    expect(reduced).toContain('.qf-message-row-fresh')

    // 指示器挂在面板上、不在消息列表里：进文档流就会把内容整体下推一次。
    const surface = readRepoFile('src/components/chat/surface/ChatSurface.tsx')
    expect(surface).toContain('<OlderMessagesLoader visible={olderLoading} />')
    const list = readRepoFile('src/components/chat/surface/MessageList.tsx')
    expect(list).not.toContain('OlderMessagesLoader')
  })
})
