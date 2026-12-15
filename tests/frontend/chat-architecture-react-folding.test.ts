// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ToolResultMessage } from '@earendil-works/pi-ai'
import {
  clearLiveToolResult,
  clearSessionLiveToolResults,
  getLiveToolResult,
  subscribeLiveToolResult,
} from '../../src/lib/live-tool-results-store'
import {
  handleToolExecutionEnd,
  handleToolExecutionStart,
  handleToolExecutionUpdate,
} from '../../src/lib/server-agent/sse-tool-events'
import type { ServerAgentCore } from '../../src/lib/server-agent/core'
import { AssistantMessage } from '../../src/components/chat/surface/AssistantMessage'
import { UserMessage } from '../../src/components/chat/surface/UserMessage'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import { MessageActionsContext, type MessageActionsConfig } from '../../src/components/chat/surface/message-actions-context'
import type { AssistantMessage as AssistantMessageType } from '../../src/components/chat/surface/ChatTypes'
import { buildTurnProcessPlans } from '../../src/components/chat/surface/process-turn-model'
import {
  clearProcessScopeState,
  readProcessExpandedState,
  writeProcessExpandedState,
} from '../../src/components/chat/surface/process-expanded-store'
import { decorateMessages, decorateUserContextChips } from '../../src/components/chat/panel-decoration/message-actions'
import { decoratePanelProcessBlocks } from '../../src/components/chat/panel-decoration/message-decoration-state'
import { setupDecoratePipeline } from '../../src/components/chat/panel-wiring/decorate-pipeline'
import { computePinnedSummarySignature } from '../../src/hooks/usePinnedSummaryModel'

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

function makeFakeServerAgentCore(sessionId = 'sess-arch'): ServerAgentCore {
  return {
    sessionId,
    stateVersion: 0,
    state: {
      messages: [],
      pendingToolCalls: new Set<string>(),
      pendingToolApproval: null,
    },
    subagentRunPublisher: {
      handleToolStart: vi.fn(),
      handleToolUpdate: vi.fn(),
      handleToolEnd: vi.fn(),
    },
    workflowAgentRunPublisher: {
      handleToolStart: vi.fn(),
      handleToolUpdate: vi.fn(),
      handleToolEnd: vi.fn(),
    },
  } as unknown as ServerAgentCore
}

describe('Milestone 1: live tool results store decouples tool_execution_update from messages', () => {
  afterEach(() => {
    clearSessionLiveToolResults('sess-arch')
    clearLiveToolResult('call-1')
    clearLiveToolResult('call-2')
    clearLiveToolResult('call-oob')
  })

  it('publishes tool_execution_update to live store without cloning messages and notifies only that toolCallId', () => {
    const core = makeFakeServerAgentCore('sess-arch')
    const call1Listener = vi.fn()
    const call2Listener = vi.fn()
    const unsub1 = subscribeLiveToolResult('call-1', call1Listener)
    const unsub2 = subscribeLiveToolResult('call-2', call2Listener)

    try {
      handleToolExecutionStart(core, {
        toolCallId: 'call-1',
        toolName: 'run_command',
      })
      const messagesAfterStart = core.state.messages
      expect(messagesAfterStart).toHaveLength(1)

      handleToolExecutionUpdate(core, {
        toolCallId: 'call-1',
        toolName: 'run_command',
        partialResult: { content: [{ type: 'text', text: 'line 1\n' }] },
      })

      expect(core.state.messages).toBe(messagesAfterStart)
      expect(call1Listener).toHaveBeenCalledTimes(1)
      expect(call2Listener).not.toHaveBeenCalled()
      expect(getLiveToolResult('call-1')?.content).toEqual([{ type: 'text', text: 'line 1\n' }])

      handleToolExecutionEnd(core, {
        toolCallId: 'call-1',
        toolName: 'run_command',
        result: { content: [{ type: 'text', text: 'line 1\ndone' }] },
        isError: false,
      })

      expect(getLiveToolResult('call-1')).toBeUndefined()
      expect(core.state.messages).not.toBe(messagesAfterStart)
      expect(core.state.pendingToolCalls.has('call-1')).toBe(false)
      const finalMsg = core.state.messages[0] as ToolResultMessage
      expect(finalMsg.content).toEqual([{ type: 'text', text: 'line 1\ndone' }])
    } finally {
      unsub1()
      unsub2()
    }
  })

  it('falls back to upserting messages when tool_execution_update arrives before tool_execution_start', () => {
    const core = makeFakeServerAgentCore('sess-arch')
    handleToolExecutionUpdate(core, {
      toolCallId: 'call-oob',
      toolName: 'run_command',
      partialResult: { content: [{ type: 'text', text: 'early chunk' }] },
    })

    expect(core.state.messages).toHaveLength(1)
    expect(core.state.pendingToolCalls.has('call-oob')).toBe(true)
    expect(getLiveToolResult('call-oob')?.content).toEqual([{ type: 'text', text: 'early chunk' }])
  })
})

describe('Milestone 2: native React stopped label and user context chips', () => {
  it('renders localized stopped label natively on aborted AssistantMessage', () => {
    const html = renderToStaticMarkup(createElement(AssistantMessage, {
      message: makeAssistant([{ type: 'text', text: 'partial' }], { stopReason: 'aborted' }),
    }))
    expect(html).toContain('quickforge-message-stopped-label')
    expect(html).toContain('data-quickforge-stopped-label=')
    expect(html).not.toContain('text-destructive italic')
  })

  it('renders user context chips natively and decorateUserContextChips skips React-owned chip containers', () => {
    const message = {
      role: 'user' as const,
      content: 'hello',
      timestamp: 100,
      details: {
        selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }],
        contextReferences: [{ type: 'file', projectId: 'p1', path: 'src/index.ts' }],
      },
    }
    const html = renderToStaticMarkup(createElement(UserMessage, { message }))
    expect(html).toContain('quickforge-message-context-references')
    expect(html).toContain('data-qf-react-context-chips="true"')
    expect(html).toContain('quickforge-capability-chip')
    expect(html).toContain('quickforge-file-reference-chip')

    const host = document.createElement('div')
    host.innerHTML = html
    const userRow = host.firstElementChild as HTMLElement
    const originalChips = userRow.querySelector('.quickforge-message-context-references')
    const firstChildBefore = originalChips?.firstElementChild
    decorateUserContextChips(userRow, message as never)
    expect(userRow.querySelector('.quickforge-message-context-references')).toBe(originalChips)
    expect(originalChips?.firstElementChild).toBe(firstChildBefore)
  })
})

describe('Milestone 3 & 4: native React ProcessGroup folding and pipeline short-circuiting', () => {
  beforeEach(() => {
    clearProcessScopeState()
  })

  it('folds multi-assistant process steps into anchor row and keeps final reply outside process group', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'plan step' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'a.ts' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const a2 = makeAssistant([
      { type: 'thinking', thinking: 'wrap up' },
      { type: 'text', text: 'Final answer body' },
    ], { timestamp: 2000, stopReason: 'stop' })
    const tr1: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: 'tc-1',
      toolName: 'read_file',
      content: [{ type: 'text', text: 'file contents' }],
      isError: false,
      timestamp: 1500,
    }
    const messages: AgentMessage[] = [
      { role: 'user', content: 'inspect a.ts', timestamp: 500 },
      a1,
      tr1,
      a2,
    ]

    const html = renderToStaticMarkup(createElement(MessageList, {
      messages,
      enableNativeProcessFolding: true,
      isStreaming: false,
      processScopeKey: 'scope-1',
    }))

    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    const list = wrapper.querySelector('.qf-message-list') as HTMLElement
    expect(list.dataset.quickforgeNativeProcessFolding).toBe('true')

    const assistants = Array.from(list.querySelectorAll<HTMLElement>(':scope > .qf-assistant-message'))
    expect(assistants).toHaveLength(2)

    const group = assistants[0].querySelector('.quickforge-process-group') as HTMLElement
    expect(group).not.toBeNull()
    expect(group.dataset.quickforgeProcessReact).toBe('true')
    expect(group.dataset.expanded).toBe('false')
    expect(group.querySelectorAll('.qf-thinking-block')).toHaveLength(2)
    expect(group.querySelectorAll('.qf-tool-message')).toHaveLength(1)
    expect(group.querySelectorAll('.quickforge-process-stage')).toHaveLength(1)

    const finalSummary = assistants[1].querySelector('.qf-markdown-block[data-quickforge-process-final-summary="true"]')
    expect(finalSummary).not.toBeNull()
    expect(finalSummary?.textContent).toContain('Final answer body')
    expect(finalSummary?.closest('.quickforge-process-group')).toBeNull()
  })

  it('reuses historical turn process plan references when a later turn streams', () => {
    const oldAssistant = makeAssistant([
      { type: 'thinking', thinking: 'old thought' },
      { type: 'text', text: 'old reply' },
    ], { timestamp: 1000 })
    const liveAssistant1 = makeAssistant([
      { type: 'thinking', thinking: 'new thought 1' },
    ], { timestamp: 3000 })
    const liveAssistant2 = makeAssistant([
      { type: 'thinking', thinking: 'new thought 1 + more' },
    ], { timestamp: 3000 })

    const emptyResults = new Map<string, ToolResultMessage>()
    const first = buildTurnProcessPlans({
      scopeKey: 'scope-cache',
      turns: [
        {
          turnIndex: 0,
          assistants: [{ rowIndex: 1, rowKey: 'assistant:1000', message: oldAssistant, isStreaming: false, hidePendingToolCalls: false }],
          isTurnStreaming: false,
        },
        {
          turnIndex: 1,
          assistants: [{ rowIndex: 3, rowKey: 'assistant:3000', message: liveAssistant1, isStreaming: true, hidePendingToolCalls: true }],
          isTurnStreaming: true,
        },
      ],
      toolResultsById: emptyResults,
    })

    const second = buildTurnProcessPlans({
      scopeKey: 'scope-cache',
      turns: [
        {
          turnIndex: 0,
          assistants: [{ rowIndex: 1, rowKey: 'assistant:1000', message: oldAssistant, isStreaming: false, hidePendingToolCalls: false }],
          isTurnStreaming: false,
        },
        {
          turnIndex: 1,
          assistants: [{ rowIndex: 3, rowKey: 'assistant:3000', message: liveAssistant2, isStreaming: true, hidePendingToolCalls: true }],
          isTurnStreaming: true,
        },
      ],
      toolResultsById: emptyResults,
    })

    expect(second.get(1)).toBe(first.get(1))
    expect(second.get(3)).not.toBe(first.get(3))
  })

  it('preserves user expanded preference across streaming to committed transitions', () => {
    const key = 'scope:s1:turn:0:started:1000'
    expect(readProcessExpandedState('s1', key, true)).toBe(true)
    writeProcessExpandedState('s1', key, false)
    expect(readProcessExpandedState('s1', key, true)).toBe(false)
    expect(readProcessExpandedState('s1', key, false)).toBe(false)
  })

  it('skips imperative decoratePanelProcessBlocks and handoff dataset when native folding is active', () => {
    const panel = document.createElement('div')
    const list = document.createElement('div')
    list.className = 'qf-message-list'
    list.dataset.quickforgeNativeProcessFolding = 'true'
    const assistant = document.createElement('div')
    assistant.className = 'qf-assistant-message'
    const thinking = document.createElement('div')
    thinking.className = 'qf-thinking-block'
    assistant.append(thinking)
    list.append(assistant)
    panel.append(list)

    decoratePanelProcessBlocks(panel, [assistant], false)
    expect(panel.querySelector('.quickforge-process-group')).toBeNull()

    const rafCallbacks: FrameRequestCallback[] = []
    const origRaf = window.requestAnimationFrame
    const origCaf = window.cancelAnimationFrame
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = vi.fn()

    try {
      const decorate = vi.fn()
      const pipeline = setupDecoratePipeline({
        panel,
        host: panel,
        sessionId: 'sess-native',
        decorate,
        decorateStreaming: vi.fn(),
        decorateFnRef: { current: null },
        decorateInFlightRef: { current: false },
        isDisposed: () => false,
        isAgentStreaming: () => false,
        syncProcessStreamingState: vi.fn(),
        isScrollFollowing: () => false,
        scheduleScrollToBottom: vi.fn(),
      })

      pipeline.scheduleProcessHandoff()
      expect(panel.dataset.quickforgeProcessHandoff).toBeUndefined()
      expect(rafCallbacks).toHaveLength(1)
      pipeline.cleanup()
    } finally {
      window.requestAnimationFrame = origRaf
      window.cancelAnimationFrame = origCaf
    }
  })
})

describe('Phase 2: native MessageActionBar, TurnErrorLine, goal-internal class, and pinned-summary signature', () => {
  function sampleActionsConfig(): MessageActionsConfig {
    return {
      readOnly: false,
      historyActionsDisabled: false,
      allowRollback: true,
      allowRetry: true,
      disableFork: false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      onRetryAfterError: vi.fn(),
    }
  }

  it('renders native React action bar and turn error line under MessageActionsContext and skips imperative duplication', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'question', timestamp: 1000 },
      makeAssistant([{ type: 'text', text: '' }], {
        stopReason: 'error',
        errorMessage: 'AI stream idle timeout after 60000ms',
        timestamp: 2000,
      }),
    ]
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, { messages, enableNativeProcessFolding: true, isStreaming: false }),
      ),
    )

    expect(html).toContain('data-qf-react-actions="true"')
    expect(html).toContain('data-qf-react-turn-error="true"')
    expect(html).toContain('quickforge-error-line')
    expect(html).toContain('data-tone="warn"')
    expect(html).toContain('data-error-kind="timeout"')
    expect(html).toContain('data-quickforge-action="error-copy-raw"')
    expect(html).not.toContain('bg-destructive/10')
    expect(html).toContain('data-quickforge-action="error-retry"')

    const panel = document.createElement('div')
    panel.innerHTML = html
    const rows = Array.from(panel.querySelectorAll<HTMLElement>('.qf-user-message, .qf-assistant-message'))
    const originalActionBar = rows[0].querySelector('.quickforge-message-actions')
    const originalErrorLine = rows[1].querySelector('.quickforge-error-line')
    decorateMessages({
      panel,
      getMessages: () => messages as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
      onRetryAfterError: vi.fn(),
      messageRows: rows,
    })
    expect(rows[0].querySelectorAll('.quickforge-message-actions')).toHaveLength(1)
    expect(rows[0].querySelector('.quickforge-message-actions')).toBe(originalActionBar)
    expect(rows[1].querySelectorAll('.quickforge-error-line')).toHaveLength(1)
    expect(rows[1].querySelector('.quickforge-error-line')).toBe(originalErrorLine)
  })

  it('mutes historical turn errors, keeps raw details available, and unifies read-only error rendering without bg-destructive/10', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'first', timestamp: 1000 },
      makeAssistant([{ type: 'text', text: '' }], {
        stopReason: 'error',
        errorMessage: 'AI stream idle timeout after 180000ms',
        timestamp: 2000,
      }),
      { role: 'user', content: 'second', timestamp: 3000 },
      makeAssistant([{ type: 'text', text: 'recovered' }], { timestamp: 4000 }),
    ]

    const htmlWithActions = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, { messages, enableNativeProcessFolding: true, isStreaming: false }),
      ),
    )
    expect(htmlWithActions).toContain('data-tone="muted"')
    expect(htmlWithActions).not.toContain('data-quickforge-action="error-retry"')
    expect(htmlWithActions).toContain('data-quickforge-action="error-details"')
    expect(htmlWithActions).toContain('data-quickforge-action="error-copy-raw"')

    const readOnlyHtml = renderToStaticMarkup(
      createElement(MessageList, {
        messages: [
          { role: 'user', content: 'q', timestamp: 1000 },
          makeAssistant([{ type: 'text', text: '' }], {
            stopReason: 'error',
            errorMessage: '401 Unauthorized: Incorrect API key provided',
            timestamp: 2000,
          }),
        ],
        enableNativeProcessFolding: true,
        isStreaming: false,
      }),
    )
    expect(readOnlyHtml).toContain('quickforge-error-line')
    expect(readOnlyHtml).toContain('data-tone="danger"')
    expect(readOnlyHtml).toContain('data-error-kind="auth"')
    expect(readOnlyHtml).not.toContain('bg-destructive/10')
    expect(readOnlyHtml).not.toContain('data-quickforge-action="error-retry"')
    expect(readOnlyHtml).toContain('data-quickforge-action="error-details"')
  })

  it('marks goal internal user messages natively on UserMessage without rendering an action bar', () => {
    const internalMsg = {
      role: 'user' as const,
      content: 'continue goal',
      timestamp: 1000,
      metadata: { quickforgeGoalRun: 'execution' },
    }
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(UserMessage, { message: internalMsg as never, actionMessageIndex: 0 }),
      ),
    )
    expect(html).toContain('quickforge-goal-internal-user-message')
    expect(html).not.toContain('quickforge-message-actions')
  })

  it('keeps pinned-summary signature stable across unrelated read_file calls and invalidates on todo/goal changes', () => {
    const makeAgent = (messages: AgentMessage[], goal: unknown = null) => ({
      state: {
        messages,
        pendingToolCalls: new Set<string>(),
        backgroundCommands: [],
        goal: goal as never,
      },
      subscribe: () => () => {},
    })
    const base = makeAgent([{ role: 'user', content: 'hi', timestamp: 1 }])
    const withReadFile = makeAgent([
      { role: 'user', content: 'hi', timestamp: 1 },
      makeAssistant([{ type: 'toolCall', id: 'tc-r', name: 'read_file', arguments: { path: 'a.ts' } }]),
    ])
    const withGoal = makeAgent(
      [{ role: 'user', content: 'hi', timestamp: 1 }],
      { id: 'g1', revision: 2, status: 'running', updatedAt: 100 },
    )

    expect(computePinnedSummarySignature(withReadFile, true)).toBe(computePinnedSummarySignature(base, true))
    expect(computePinnedSummarySignature(withGoal, true)).not.toBe(computePinnedSummarySignature(base, true))
  })
})
