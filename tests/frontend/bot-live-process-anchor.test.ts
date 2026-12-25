// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ToolResultMessage } from '@earendil-works/pi-ai'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import { MessageActionsContext, type MessageActionsConfig } from '../../src/components/chat/surface/message-actions-context'
import type { AssistantMessage as AssistantMessageType } from '../../src/components/chat/surface/ChatTypes'
import { buildBotLiveProcessState } from '../../src/components/chat/surface/bot-live-process'
import { clearProcessScopeState } from '../../src/components/chat/surface/process-expanded-store'
import { resolveBotProcessTurnRange } from '../../src/lib/bot-process-turn'
import { BotProcessTabContent } from '../../src/components/workspace/BotProcessTabContent'
import { upsertBotProcessTab } from '../../src/components/workspace/workspace-inspector-tabs'

function makeAssistant(
  content: AssistantMessageType['content'],
  overrides: Partial<AssistantMessageType> = {},
): AssistantMessageType {
  return {
    role: 'assistant',
    content,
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
    timestamp: 1000,
    ...overrides,
  }
}

function makeToolResult(toolCallId: string, toolName = 'read_file', text = 'ok', isError = false): ToolResultMessage {
  return {
    role: 'toolResult',
    toolCallId,
    toolName,
    content: [{ type: 'text', text }],
    isError,
    timestamp: 1500,
  }
}

function sampleActionsConfig(): MessageActionsConfig {
  return {
    readOnly: false,
    historyActionsDisabled: false,
    allowRollback: false,
    allowRetry: false,
    disableFork: true,
    onCopyAnswer: vi.fn(),
    onRollbackFromMessage: vi.fn(),
    onRetryFromMessage: vi.fn(),
    onForkFromMessage: vi.fn(),
    onRetryAfterError: vi.fn(),
    onOpenBotProcess: vi.fn(),
  }
}

describe('bot live process anchor in chat stream', () => {
  let host: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applyAppLanguageFromSnapshot('zh')
    clearProcessScopeState()
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    host?.remove()
    host = null
    clearProcessScopeState()
    applyAppLanguageFromSnapshot('en')
  })

  it('renders a clickable live run-details entry in the reply slot before the first token arrives', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '上一轮', timestamp: 100 },
      makeAssistant([{ type: 'text', text: '上一轮回答' }], { timestamp: 200 }),
      { role: 'user', content: '帮我查一下今天的日志', timestamp: 300 },
    ]
    const actions = sampleActionsConfig()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    act(() => {
      root!.render(
        createElement(
          MessageActionsContext.Provider,
          { value: actions },
          createElement(MessageList, {
            messages,
            enableNativeProcessFolding: true,
            processDisplayMode: 'bot-panel',
            isStreaming: true,
            assistantWaitingRow: 3,
            processScopeKey: 'bot-live-pre-token',
          }),
        ),
      )
    })

    expect(host.querySelector('.quickforge-process-group')).toBeNull()
    expect(host.querySelector('.quickforge-assistant-waiting')).toBeNull()
    const liveBtn = host.querySelector<HTMLButtonElement>('[data-quickforge-bot-live="true"]')
    expect(liveBtn).not.toBeNull()
    expect(liveBtn?.dataset.phase).toBe('replying')
    expect(liveBtn?.textContent).toContain('正在回复')
    expect(liveBtn?.textContent).toContain('运行详情')

    act(() => {
      liveBtn!.click()
    })

    expect(actions.onOpenBotProcess).toHaveBeenCalledTimes(1)
    const anchor = vi.mocked(actions.onOpenBotProcess!).mock.calls[0][0]
    expect(resolveBotProcessTurnRange(messages, anchor)).toMatchObject({
      startIndex: 2,
      endIndex: 3,
      turnNumber: 2,
    })
  })

  it('tracks heartbeat, thinking, tool execution, streaming text, and windowed full indices in the live entry', () => {
    const heartbeatUser = {
      role: 'user',
      content: '[心跳] 例行巡检',
      timestamp: 500,
      details: { quickforgeBotHeartbeat: { version: 1 } },
    } as unknown as AgentMessage

    const preHeartbeat = buildBotLiveProcessState({
      messages: [heartbeatUser],
      scopeKey: 'bot-hb',
    })
    expect(preHeartbeat).toMatchObject({
      phase: 'replying',
      statusLabel: '正在回复',
      toolCount: 0,
    })
    expect(resolveBotProcessTurnRange([heartbeatUser], preHeartbeat!.request)).toMatchObject({
      startIndex: 0,
      endIndex: 1,
      turnNumber: 1,
    })

    const thinkingState = buildBotLiveProcessState({
      messages: [heartbeatUser],
      streamingAssistant: makeAssistant([{ type: 'thinking', thinking: '先检查工作目录' }], { timestamp: 600 }),
      scopeKey: 'bot-hb',
    })
    expect(thinkingState).toMatchObject({
      phase: 'thinking',
      statusLabel: '正在思考',
      toolCount: 0,
    })

    const toolMessages: AgentMessage[] = [
      { role: 'user', content: 'old turn', timestamp: 100 },
      makeAssistant([{ type: 'text', text: 'old answer' }], { timestamp: 200 }),
      heartbeatUser,
      makeAssistant([
        { type: 'toolCall', id: 'tc-live-1', name: 'read_file', arguments: { path: 'MEMORY.md' } },
      ], { timestamp: 700, stopReason: 'toolUse' }),
    ]
    const executingState = buildBotLiveProcessState({
      messages: toolMessages.slice(2),
      fullMessages: toolMessages,
      messageIndexOffset: 2,
      pendingToolCalls: new Set(['tc-live-1']),
      scopeKey: 'bot-hb',
      tailTurnKey: 'scope:bot-hb:turn:2',
    })
    expect(executingState).toMatchObject({
      phase: 'executing',
      statusLabel: '正在执行',
      toolCount: 1,
      toolCountLabel: '1 个工具',
      request: {
        turnKey: 'scope:bot-hb:turn:2',
        anchorMessageIndex: 3,
      },
    })

    const replyingState = buildBotLiveProcessState({
      messages: toolMessages,
      streamingAssistant: makeAssistant([{ type: 'text', text: '已检查完毕，以下是结论' }], { timestamp: 800 }),
      scopeKey: 'bot-hb',
    })
    expect(replyingState).toMatchObject({
      phase: 'replying',
      statusLabel: '正在回复',
      toolCount: 1,
    })
  })

  it('never renders the bot live entry in standard chat mode', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '普通对话问题', timestamp: 100 },
    ]
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages,
          enableNativeProcessFolding: true,
          processDisplayMode: 'standard',
          isStreaming: true,
          assistantWaitingRow: 1,
          processScopeKey: 'standard-live',
        }),
      ),
    )
    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    expect(wrapper.querySelector('[data-quickforge-bot-live="true"]')).toBeNull()
    expect(wrapper.querySelector('.quickforge-assistant-waiting')).not.toBeNull()
  })

  it('reuses the same bot-process tab when turnKey changes between streaming and completed states of the same turn', () => {
    const openedLive = upsertBotProcessTab(
      [],
      { turnKey: 'scope:bot:turn-user:2', anchorMessageIndex: 2, turnNumber: 2 },
      'bot-process-1',
    )
    expect(openedLive.created).toBe(true)

    const reopenedAfterDone = upsertBotProcessTab(
      openedLive.tabs,
      { turnKey: 'scope:bot:id:assistant-final', anchorMessageIndex: 4, anchorMessageId: 'assistant-final', turnNumber: 2 },
      'bot-process-2',
    )
    expect(reopenedAfterDone.created).toBe(false)
    expect(reopenedAfterDone.tabId).toBe('bot-process-1')
    expect(reopenedAfterDone.tabs).toHaveLength(1)
    expect(reopenedAfterDone.tabs[0].botProcess?.turnKey).toBe('scope:bot:id:assistant-final')
    expect(reopenedAfterDone.tabs[0].botProcess?.anchorMessageIndex).toBe(4)
  })

  it('keeps the open-bot-process bar visible when a completed bot turn has only tool calls and no final text', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '静默更新一下', timestamp: 100 },
      makeAssistant([
        { type: 'toolCall', id: 'tc-only', name: 'write_file', arguments: { path: 'a.txt' } },
      ], { timestamp: 200, stopReason: 'stop' }),
      makeToolResult('tc-only', 'write_file', 'saved'),
    ]
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages,
          enableNativeProcessFolding: true,
          processDisplayMode: 'bot-panel',
          isStreaming: false,
          processScopeKey: 'bot-tool-only',
        }),
      ),
    )
    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    const actionsBar = wrapper.querySelector('.quickforge-message-actions')
    expect(actionsBar?.className).toContain('opacity-100')
    expect(wrapper.querySelector('[data-quickforge-action="open-bot-process"]')).not.toBeNull()
  })

  it('streams live message_update changes into BotProcessTabContent and cleans up subscriptions on unmount', () => {
    const listeners = new Set<(event: { type: string }) => void>()
    const streamingMessage = makeAssistant([{ type: 'thinking', thinking: '第一段思考' }], { timestamp: 2100 })
    const agent = {
      state: {
        messages: [
          { role: 'user', content: '第一轮', timestamp: 100 },
          makeAssistant([{ type: 'text', text: '第一轮完成' }], { timestamp: 200 }),
          { role: 'user', content: '第二轮实时问题', timestamp: 2000 },
        ] as AgentMessage[],
        tools: [],
        pendingToolCalls: new Set<string>(),
        streamingMessage: undefined as AgentMessage | undefined,
        isStreaming: true,
      },
      subscribe(listener: (event: { type: string }) => void) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    }

    const originalRaf = globalThis.requestAnimationFrame
    const originalCancelRaf = globalThis.cancelAnimationFrame
    const rafCallbacks = new Map<number, FrameRequestCallback>()
    let nextFrameId = 1
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextFrameId++
      rafCallbacks.set(id, cb)
      return id
    }) as typeof requestAnimationFrame
    globalThis.cancelAnimationFrame = ((id: number) => {
      rafCallbacks.delete(id)
    }) as typeof cancelAnimationFrame

    try {
      host = document.createElement('div')
      document.body.appendChild(host)
      root = createRoot(host)

      act(() => {
        root!.render(createElement(BotProcessTabContent, {
          payload: { turnKey: 'scope:bot:turn-user:2', anchorMessageIndex: 2, anchorTimestamp: 2000, turnNumber: 2 },
          agent: agent as never,
          sessionId: 'bot-live-tab',
        }))
      })

      expect(host.textContent).toContain('第 2 轮')
      expect(host.textContent).toContain('执行中')
      expect(host.querySelector('.quickforge-assistant-waiting')).not.toBeNull()

      agent.state.streamingMessage = streamingMessage
      act(() => {
        for (const listener of listeners) listener({ type: 'message_start' })
      })
      expect(host.querySelector('.quickforge-assistant-waiting')).toBeNull()

      streamingMessage.content = [
        { type: 'thinking', thinking: '第一段思考' },
        { type: 'text', text: '正在输出实时结果' },
      ]
      act(() => {
        for (const listener of listeners) listener({ type: 'message_update' })
      })
      expect(rafCallbacks.size).toBe(1)
      act(() => {
        for (const [id, cb] of Array.from(rafCallbacks.entries())) {
          rafCallbacks.delete(id)
          cb(16)
        }
      })
      expect(host.textContent).toContain('正在输出实时结果')

      act(() => {
        for (const listener of listeners) listener({ type: 'message_update' })
      })
      expect(rafCallbacks.size).toBe(1)
      act(() => {
        root!.unmount()
      })
      root = null
      expect(listeners.size).toBe(0)
      expect(rafCallbacks.size).toBe(0)
    } finally {
      globalThis.requestAnimationFrame = originalRaf
      globalThis.cancelAnimationFrame = originalCancelRaf
    }
  })

  it('defines reduced-motion guard for the live bot process entry without animate-pulse', () => {
    const css = readFileSync('src/styles/chat/process.css', 'utf8')
    expect(css).toContain('.quickforge-bot-live-process')
    expect(css).not.toContain('animate-pulse')
    const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reducedBlock).toContain('.quickforge-bot-live-process')
    expect(reducedBlock).toContain('.quickforge-bot-live-dot')
  })
})
