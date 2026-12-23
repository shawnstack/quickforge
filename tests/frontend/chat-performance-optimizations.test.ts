// @vitest-environment jsdom
import { act, createElement, Profiler } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToolDetails, ToolDetailsBound, ToolDetailsProvider, ToolPanel, toolDetailsOpenMemory } from '../../src/lib/tool-renderers/shared/tool-details'
import { splitStableMarkdown } from '../../src/components/chat/surface/markdown-stream-chunks'
import { shouldReleaseProcessGroups } from '../../src/components/chat/surface/process-group-release-gate'
import { ChatSurface } from '../../src/components/chat/surface/ChatSurface'
import { AssistantMessage } from '../../src/components/chat/surface/AssistantMessage'
import * as surfaceAgent from '../../src/components/chat/surface/chat-surface-agent'
import * as usageFormat from '../../src/components/chat/surface/usage-format'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'
import { ComposerActionButton } from '../../src/components/chat/surface/MessageEditorToolbar'
import { createScrollToBottomButton } from '../../src/components/chat/panel-decoration/scroll-to-bottom-button'
import { resetSessionViewActivity, setActiveSessionView } from '../../src/lib/session-view-activity'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import type { Agent, AgentEvent, AgentMessage, AssistantMessage as AssistantMessageType, ToolResultMessage } from '../../src/components/chat/surface/ChatTypes'

function assistantMsg(text: string, timestamp: number, extra?: Partial<AssistantMessageType>): AssistantMessageType {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-test',
    usage: {
      input: 10,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 30,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
    },
    stopReason: 'stop',
    timestamp,
    ...extra,
  }
}

function makeStreamingAgent(initialMessages: AgentMessage[] = []) {
  const listeners = new Set<(event: AgentEvent) => void>()
  const state = {
    systemPrompt: '',
    model: { id: 'claude-test', provider: 'anthropic', reasoning: false },
    thinkingLevel: 'off' as const,
    tools: [],
    messages: initialMessages,
    isStreaming: false,
    pendingToolCalls: new Set<string>(),
    streamingMessage: undefined as AssistantMessageType | undefined,
  }
  const agent = {
    sessionId: 'perf-session',
    state,
    subscribe: (listener: (event: AgentEvent) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    abort: vi.fn(),
    prompt: vi.fn(async () => {}),
  } as unknown as Agent
  const emit = (type: string) => {
    for (const listener of [...listeners]) listener({ type } as AgentEvent)
  }
  return { agent, state, emit }
}

describe('chat UI performance optimizations', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applyAppLanguageFromSnapshot('en')
    toolDetailsOpenMemory.clear()
    resetSessionViewActivity()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    resetSessionViewActivity()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('defers ToolDetails and ToolPanel body evaluation until opened', () => {
    const detailsFactory = vi.fn(() => createElement('div', { className: 'lazy-details-body' }, 'details body'))
    const panelFactory = vi.fn(() => createElement('div', { className: 'lazy-panel-body' }, 'panel body'))

    act(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(
            ToolDetails,
            {
              initiallyOpen: false,
              stateKey: 'call-lazy-1',
              summary: createElement('summary', null, 'header'),
            },
            detailsFactory,
          ),
          createElement(
            ToolDetailsProvider,
            { initiallyOpen: false, stateKey: 'call-lazy-2' },
            createElement(ToolDetailsBound, {
              initiallyOpen: false,
              summary: createElement('summary', null, 'bound header'),
            }),
            createElement(ToolPanel, null, panelFactory),
          ),
        ),
      )
    })

    expect(detailsFactory).not.toHaveBeenCalled()
    expect(panelFactory).not.toHaveBeenCalled()
    expect(container.querySelector('.lazy-details-body')).toBeNull()
    expect(container.querySelector('.lazy-panel-body')).toBeNull()

    const detailsElements = container.querySelectorAll('details')
    act(() => {
      detailsElements[0].open = true
      detailsElements[0].dispatchEvent(new Event('toggle'))
      detailsElements[1].open = true
      detailsElements[1].dispatchEvent(new Event('toggle'))
    })

    expect(detailsFactory).toHaveBeenCalledTimes(1)
    expect(panelFactory).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.lazy-details-body')?.textContent).toBe('details body')
    expect(container.querySelector('.lazy-panel-body')?.textContent).toBe('panel body')
  })

  it('keeps frozen markdown blocks monotonically stable beyond 12 paragraphs', () => {
    const makeParagraph = (index: number) => `段落 ${index}：${'这是一段超过阈值长度的正文内容用于验证正向定界稳定不变。'.repeat(5)}`
    const paragraphs16 = Array.from({ length: 16 }, (_, i) => makeParagraph(i + 1)).join('\n\n')
    const paragraphs20 = Array.from({ length: 20 }, (_, i) => makeParagraph(i + 1)).join('\n\n')

    const first = splitStableMarkdown(paragraphs16)
    const second = splitStableMarkdown(paragraphs20)

    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(first!.blocks.length).toBeGreaterThan(12)
    expect(second!.blocks.length).toBeGreaterThan(first!.blocks.length)
    for (let i = 0; i < first!.blocks.length; i += 1) {
      expect(second!.blocks[i]).toBe(first!.blocks[i])
    }
    expect(second!.blocks.join('') + second!.tail).toBe(paragraphs20)
  })

  it('coalesces rapid message_update frames to one rAF and flushes synchronously on message_end', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})

    const { agent, state, emit } = makeStreamingAgent([{ role: 'user', content: 'hi', timestamp: 1 }])
    const renderCount = vi.fn()

    act(() => {
      root.render(
        createElement(
          Profiler,
          { id: 'surface', onRender: renderCount },
          createElement(ChatSurface, { agent, sessionId: 'perf-session', enableConnectionNotices: false }),
        ),
      )
    })

    renderCount.mockClear()
    const snapshots = vi.spyOn(surfaceAgent, 'readAgentSnapshot')
    state.isStreaming = true

    act(() => {
      state.streamingMessage = assistantMsg('t1', 100)
      emit('message_update')
      state.streamingMessage = assistantMsg('t1 t2', 100)
      emit('message_update')
      state.streamingMessage = assistantMsg('t1 t2 t3', 100)
      emit('message_update')
    })

    expect(frames).toHaveLength(1)
    expect(snapshots).not.toHaveBeenCalled()
    expect(renderCount).not.toHaveBeenCalled()

    act(() => {
      frames.shift()?.(16)
    })

    expect(snapshots).toHaveBeenCalledTimes(1)
    expect(renderCount.mock.calls.filter(([, phase]) => phase === 'update')).toHaveLength(1)
    expect(container.textContent).toContain('t1 t2 t3')

    renderCount.mockClear()
    act(() => {
      state.streamingMessage = assistantMsg('t1 t2 t3 t4', 100)
      emit('message_update')
      state.isStreaming = false
      state.streamingMessage = undefined
      state.messages = [...state.messages, assistantMsg('final answer', 100)]
      emit('message_end')
    })

    expect(cancelSpy).toHaveBeenCalled()
    expect(container.textContent).toContain('final answer')
  })

  it('pauses hidden pool slot snapshot updates and catches up on activation', () => {
    setActiveSessionView('other-session')
    const { agent, state, emit } = makeStreamingAgent([{ role: 'user', content: 'hi', timestamp: 1 }])

    act(() => {
      root.render(
        createElement(
          'div',
          { 'data-quickforge-view': 'perf-session', 'data-quickforge-view-active': 'false' },
          createElement(ChatSurface, { agent, sessionId: 'perf-session', enableConnectionNotices: false }),
        ),
      )
    })

    act(() => {
      state.isStreaming = false
      state.messages = [...state.messages, assistantMsg('arrived while hidden', 200)]
      emit('message_end')
    })

    expect(container.textContent).not.toContain('arrived while hidden')

    const wrapper = container.firstElementChild as HTMLElement
    wrapper.setAttribute('data-quickforge-view-active', 'true')
    act(() => {
      setActiveSessionView('perf-session')
    })

    expect(container.textContent).toContain('arrived while hidden')
  })

  it('skips re-rendering unrelated committed AssistantMessage rows when other tool results change', () => {
    const unrelatedMessage = assistantMsg('historical reply without tools', 10)
    const formatUsageSpy = vi.spyOn(usageFormat, 'formatUsage')
    const toolResultA: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: 'other-call',
      toolName: 'read_file',
      content: [{ type: 'text', text: 'v1' }],
      isError: false,
      timestamp: 20,
    }
    const toolResultB: ToolResultMessage = {
      ...toolResultA,
      content: [{ type: 'text', text: 'v2' }],
    }

    act(() => {
      root.render(
        createElement(AssistantMessage, {
          message: unrelatedMessage,
          pendingToolCalls: new Set(['other-call']),
          toolResultsById: new Map([['other-call', toolResultA]]),
        }),
      )
    })

    expect(formatUsageSpy).toHaveBeenCalledTimes(1)

    act(() => {
      root.render(
        createElement(AssistantMessage, {
          message: unrelatedMessage,
          pendingToolCalls: new Set(['other-call', 'another-call']),
          toolResultsById: new Map([['other-call', toolResultB]]),
        }),
      )
    })

    expect(formatUsageSpy).toHaveBeenCalledTimes(1)
  })

  it('re-renders ComposerActionButton only on empty/non-empty text transitions', () => {
    const store = createComposerStore({ text: '' })
    const renderCount = vi.fn()

    act(() => {
      root.render(
        createElement(
          Profiler,
          { id: 'action-btn', onRender: renderCount },
          createElement(ComposerActionButton, {
            store,
            isStreaming: false,
            isWaiting: false,
            processingFiles: false,
          }),
        ),
      )
    })

    expect(renderCount).toHaveBeenCalledTimes(1)

    act(() => {
      store.setText('a')
    })
    expect(renderCount).toHaveBeenCalledTimes(2)

    act(() => {
      store.setText('ab')
      store.setText('abc')
      store.setText('abcd')
    })
    expect(renderCount).toHaveBeenCalledTimes(2)

    act(() => {
      store.setText('   ')
    })
    expect(renderCount).toHaveBeenCalledTimes(3)
  })

  it('keeps release gate quiet across streaming frames and message_end handoff with separate streamingAssistant prop', () => {
    const committed: AgentMessage[] = [{ role: 'user', content: 'q', timestamp: 1 }]
    const partial1 = assistantMsg('hel', 100)
    const partial2 = assistantMsg('hello', 100)

    expect(shouldReleaseProcessGroups(
      { messages: committed, streamingAssistant: partial1 },
      { messages: committed, streamingAssistant: partial2 },
    )).toBe(false)

    expect(shouldReleaseProcessGroups(
      { messages: committed, streamingAssistant: partial2 },
      { messages: [...committed, assistantMsg('hello world', 100)], streamingAssistant: undefined },
    )).toBe(false)
  })

  it('cancels pending smooth-scroll settle timer when scroll-to-bottom button cleans up', () => {
    vi.useFakeTimers()
    const panel = document.createElement('div')
    panel.innerHTML = '<div class="qf-chat-panel"><div class="qf-scroll-container"></div></div><div class="quickforge-composer-shell"></div>'
    document.body.appendChild(panel)
    const scrollContainer = panel.querySelector('.qf-scroll-container') as HTMLElement
    Object.defineProperty(scrollContainer, 'scrollHeight', { value: 2000, configurable: true })
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 500, configurable: true })
    Object.defineProperty(scrollContainer, 'scrollTop', { value: 0, writable: true, configurable: true })
    scrollContainer.scrollTo = vi.fn()

    const onJumpSettled = vi.fn()
    const control = createScrollToBottomButton({
      panel,
      returnToTail: vi.fn(),
      onJumpSettled,
    })
    control.setup()
    const button = panel.querySelector('.quickforge-scroll-bottom-button') as HTMLButtonElement
    button.click()
    control.cleanup()

    vi.advanceTimersByTime(1500)
    expect(onJumpSettled).not.toHaveBeenCalled()
    panel.remove()
  })
})
