// @vitest-environment jsdom
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatSurface, type WindowedChatSurfaceHandle } from '../../src/components/chat/surface/ChatSurface'
import type { Agent, AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import { BotReflectionContext } from '../../src/components/chat/surface/bot-reflection-events'
import { jumpToBotActivity, type ShowActivityWindow } from '../../src/components/chat/surface/bot-summary-navigation'

const sessionId = 'bot-one-live'
const events = ['before', 'between', 'tail'].map((id, index) => ({
  id, botId: 'one', sessionId, status: 'done', stage: 'save', depth: 'light', trigger: 'manual',
  startedAt: new Date([1, 300, 9000][index]).toISOString(), endedAt: new Date(9500).toISOString(),
}))
vi.mock('../../src/components/chat/surface/useBotReflectionTimeline', () => ({ useBotReflectionTimeline: () => events }))
const messages: AgentMessage[] = Array.from({ length: 40 }, (_, index) => ({
  role: 'user', content: `row ${index}`, timestamp: (index + 1) * 100,
}))
const target = (index: number) => ({ index, timestamp: (index + 1) * 100 })
const surface = createRef<WindowedChatSurfaceHandle>()
let root: Root
let host: HTMLDivElement
const scrolled: HTMLElement[] = []
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')

function renderSurface(items = messages, messageOffset = 0) {
  const agent = {
    sessionId, messageOffset, state: { messages: items, tools: [], pendingToolCalls: new Set() },
    subscribe: () => () => {},
  } as unknown as Agent
  act(() => root.render(createElement(BotReflectionContext.Provider, { value: 'one' },
    createElement(ChatSurface, { sessionId, agent, ref: surface, enableConnectionNotices: false }))))
}

function renderList(showActivityWindow: ShowActivityWindow, items = messages) {
  act(() => root.render(createElement(BotReflectionContext.Provider, { value: 'one' },
    createElement(MessageList, { processScopeKey: sessionId, messages: items, showActivityWindow }))))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  scrolled.length = 0
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true, value(this: HTMLElement) { scrolled.push(this) },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  vi.unstubAllGlobals()
})

describe('Bot summary navigation', () => {
  it('reveals an unmounted original row, then its neighboring reflection and an off-window tail run', async () => {
    renderSurface()
    expect(surface.current?.getWindowStart()).toBeGreaterThan(4)
    await act(async () => jumpToBotActivity(sessionId, target(3)))
    expect(scrolled[0].textContent).toContain('row 3')
    expect(surface.current?.isFollowing()).toBe(false)
    await act(async () => jumpToBotActivity(sessionId, { runId: 'between' }))
    expect(scrolled[1].nextElementSibling).toBe(scrolled[0])
    expect(scrolled[1].dataset.messageIndex).toBeUndefined()
    await act(async () => jumpToBotActivity(sessionId, { runId: 'tail' }))
    expect(scrolled[2].dataset.reflectionRunId).toBe('tail')
    expect(scrolled[2].previousElementSibling?.textContent).toContain('row 39')
    await act(async () => jumpToBotActivity(sessionId, { runId: 'between' }))
    expect(scrolled[3].dataset.reflectionRunId).toBe('between')
    expect(scrolled[3].nextElementSibling?.getAttribute('data-message-index')).toBe('3')
  })

  it('keeps original indexes across ISO heartbeat, inline tool result and assistant rows', async () => {
    renderSurface([
      { role: 'user', content: '[心跳] check', timestamp: new Date(100).toISOString() },
      { role: 'toolResult', timestamp: 200, toolCallId: 'a', content: [] },
      { role: 'assistant', timestamp: 300, content: [{ type: 'text', text: 'reply' }], stopReason: 'stop' },
    ] as unknown as AgentMessage[])
    await act(async () => jumpToBotActivity(sessionId, target(1)))
    expect(surface.current?.isFollowing()).toBe(true)
    await act(async () => jumpToBotActivity(sessionId, target(0)))
    await act(async () => jumpToBotActivity(sessionId, target(2)))
    expect(scrolled.map(row => row.dataset.messageIndex)).toEqual(['0', '2'])
    expect(scrolled[0].classList.contains('quickforge-bot-heartbeat')).toBe(true)
    expect(scrolled[1].textContent).toContain('reply')
  })

  it('ignores hidden/other sessions, old timestamps, nonexistent runs and runs preceding partial history', async () => {
    renderSurface(messages, 30)
    const start = surface.current?.getWindowStart()
    await act(async () => {
      jumpToBotActivity('bot-one-old', target(1))
      jumpToBotActivity(sessionId, { index: 1, timestamp: 101 })
      jumpToBotActivity(sessionId, { runId: 'unknown' })
      jumpToBotActivity(sessionId, { runId: 'before' })
      host.dataset.quickforgeViewActive = 'false'
      jumpToBotActivity(sessionId, target(1))
    })
    expect(surface.current?.getWindowStart()).toBe(start)
    expect(surface.current?.isFollowing()).toBe(true)
    expect(scrolled).toEqual([])
  })

  it('does not lose the latest request during a pending page commit or unchanged-window microtask', async () => {
    renderSurface()
    await act(async () => {
      jumpToBotActivity(sessionId, target(1))
      jumpToBotActivity(sessionId, target(18))
    })
    expect(scrolled.map(row => row.dataset.messageIndex)).toEqual(['18'])
    await act(async () => {
      jumpToBotActivity(sessionId, target(19))
      jumpToBotActivity(sessionId, target(2))
    })
    expect(scrolled.map(row => row.dataset.messageIndex)).toEqual(['18', '2'])
  })

  it('rejects late completions after a newer jump, history replacement or unmount', async () => {
    const old = Promise.withResolvers<void>()
    const next = Promise.withResolvers<void>()
    const replaced = Promise.withResolvers<void>()
    const gone = Promise.withResolvers<void>()
    const show = vi.fn<ShowActivityWindow>().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
      .mockReturnValueOnce(replaced.promise).mockReturnValueOnce(gone.promise)
    renderList(show)
    jumpToBotActivity(sessionId, target(2))
    jumpToBotActivity(sessionId, target(1))
    await act(async () => next.resolve())
    await act(async () => old.resolve())
    expect(scrolled.map(row => row.dataset.messageIndex)).toEqual(['1'])
    jumpToBotActivity(sessionId, target(0))
    renderList(show, messages.slice(1))
    await act(async () => replaced.resolve())
    jumpToBotActivity(sessionId, { runId: 'tail' })
    act(() => root.render(null))
    await act(async () => gone.resolve())
    expect(show).toHaveBeenCalledTimes(4)
    expect(scrolled).toHaveLength(1)
  })
})
