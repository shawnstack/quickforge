// @vitest-environment jsdom
import { act, createElement, createRef } from 'react'
import type { WindowedChatSurfaceHandle } from '../../src/components/chat/surface/ChatSurface'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatSurface } from '../../src/components/chat/surface/ChatSurface'
import type { AgentEvent, AgentMessage } from '../../src/components/chat/surface/ChatTypes'

const userMessage: AgentMessage = { role: 'user', content: 'first message', timestamp: 1 }

type FakeAgent = {
  sessionId: string
  subscribe: ReturnType<typeof vi.fn>
  prompt: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  state: Record<string, unknown>
}

function fakeAgent(sessionId: string, messages: AgentMessage[]): FakeAgent {
  const listeners = new Set<(event: AgentEvent) => void>()
  return {
    sessionId,
    subscribe: vi.fn((listener: (event: AgentEvent) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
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
}

describe('agent swap at Deferred→Real promotion (stable surface key)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function renderSurface(agent: FakeAgent): void {
    act(() => {
      root.render(createElement(ChatSurface, { agent: agent as never }))
    })
  }

  it.each([0, 38])('preserves the reading position at %ipx and expands only at the local top', (scrollTop) => {
    const full = Array.from({ length: 40 }, (_, i) => ({ ...userMessage, content: `message ${i}`, timestamp: i + 1 }))
    const agent = Object.assign(fakeAgent('history', full.slice(35)), { messageOffset: 35 })
    const ref = createRef<WindowedChatSurfaceHandle>()
    act(() => root.render(createElement(ChatSurface, { agent: agent as never, ref })))
    const scroller = container.querySelector<HTMLElement>('.qf-scroll-container')!
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const rows = [...container.querySelectorAll('.qf-message-list > [data-message-index]')]
      const top = rows.includes(this) ? rows.indexOf(this) * 30 - scroller.scrollTop : 0
      return { top, bottom: top + 30, height: 30 } as DOMRect
    })
    try {
      Object.defineProperty(scroller, 'clientHeight', { value: 90 })
      Object.defineProperty(scroller, 'scrollHeight', { get: () => 30 * scroller.querySelectorAll('.qf-message-list > [data-message-index]').length })
      ref.current!.setAutoScroll(false)
      const emit = agent.subscribe.mock.calls[0][0]
      act(() => {
        scroller.scrollTop = scrollTop
        ref.current!.captureScrollAnchor()
        agent.messageOffset = 0
        agent.state.messages = full
        emit({ type: 'message_metadata_updated' })
      })
      const firstVisible = 35 + Math.floor(scrollTop / 30)
      const row = container.querySelector<HTMLElement>(`.qf-message-list > [data-message-index="${firstVisible}"]`)
      expect(row?.getBoundingClientRect().top).toBe(0 - scrollTop % 30)
      if (scrollTop === 0) expect(ref.current!.getWindowStart()).toBeLessThan(35)
      else expect(ref.current!.getWindowStart()).toBe(35)
      expect(scroller.scrollTop).toBeGreaterThan(0)
      expect(ref.current!.isFollowing()).toBe(false)
    } finally { rect.mockRestore() }
  })

  it('keeps the optimistic user row DOM node when the agent is swapped in place', () => {
    const deferred = fakeAgent('pending-abc', [userMessage])
    renderSurface(deferred)
    const deferredRow = container.querySelector<HTMLElement>('.qf-user-message')
    expect(deferredRow).not.toBeNull()

    const real = fakeAgent('session-123', [userMessage])
    renderSurface(real)

    const promotedRow = container.querySelector<HTMLElement>('.qf-user-message')
    expect(promotedRow).toBe(deferredRow)
    expect(container.querySelectorAll('.qf-user-message')).toHaveLength(1)
    expect(real.subscribe).toHaveBeenCalled()
    expect(deferred.subscribe.mock.calls.length).toBeGreaterThanOrEqual(1)
  })

  it('follows new agent events after the swap (no stale subscription)', () => {
    const deferred = fakeAgent('pending-abc', [userMessage])
    renderSurface(deferred)

    const real = fakeAgent('session-123', [userMessage])
    renderSurface(real)

    const assistantMessage: AgentMessage = {
      role: 'assistant',
      content: [{ type: 'text', text: 'answer' }],
      timestamp: 2,
    } as AgentMessage
    const realState = real.state as { messages: AgentMessage[] }
    realState.messages = [...realState.messages, assistantMessage]
    const emit = (real.subscribe as unknown as { mock: { calls: Array<[(event: AgentEvent) => void]> } })
      .mock.calls.map((call) => call[0])
    act(() => {
      emit.forEach((listener) => listener({ type: 'message_end', message: assistantMessage } as unknown as AgentEvent))
    })

    const rows = container.querySelectorAll('.qf-assistant-message')
    expect(rows.length).toBe(1)
    expect(rows[0]?.textContent).toContain('answer')
  })
})
