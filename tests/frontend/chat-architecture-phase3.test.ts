// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import { MessageActionsContext, type MessageActionsConfig } from '../../src/components/chat/surface/message-actions-context'
import {
  buildTurnArtifactPlans,
  clearArtifactCardExpandedScope,
  readArtifactCardExpanded,
  writeArtifactCardExpanded,
} from '../../src/components/chat/surface/artifact-turn-model'
import type { AssistantMessage as AssistantMessageType } from '../../src/components/chat/surface/ChatTypes'
import { syncAssistantArtifactCard } from '../../src/components/chat/panel-decoration/assistant-artifact-card'
import { decorateMessages } from '../../src/components/chat/panel-decoration/message-actions'
import { setupDecoratePipeline } from '../../src/components/chat/panel-wiring/decorate-pipeline'

function makeAssistant(
  content: AssistantMessageType['content'],
  overrides: Partial<AssistantMessageType> = {},
): AssistantMessageType {
  return {
    role: 'assistant',
    content,
    api: 'openai-completions',
    provider: 'openai',
    model: 'gpt-4o',
    usage: {
      input: 10,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 30,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
    ...overrides,
  }
}

describe('Phase 3: native AssistantArtifactCards, GoalIterationDivider, and streaming pipeline convergence', () => {
  afterEach(() => {
    clearArtifactCardExpandedScope()
  })

  function artifactActionsConfig(): MessageActionsConfig {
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
      onOpenFilePreview: vi.fn(),
      onRollbackTurn: vi.fn(),
      onReviewFileChanges: vi.fn(),
      onRevealFile: vi.fn(),
    }
  }

  it('renders native React presented-file and changed-files artifact cards with net diff merging and skips imperative duplication', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'update files', timestamp: 1000 },
      makeAssistant([
        { type: 'toolCall', id: 'tc-w1', name: 'write_file', arguments: { path: 'src/demo.ts' } },
        { type: 'toolCall', id: 'tc-e1', name: 'edit_file', arguments: { path: 'src/demo.ts' } },
        { type: 'toolCall', id: 'tc-p1', name: 'present_files', arguments: { files: ['docs/report.md'] } },
      ], { timestamp: 1001 }),
      {
        role: 'toolResult',
        toolCallId: 'tc-w1',
        toolName: 'write_file',
        content: [{ type: 'text', text: 'ok' }],
        details: {
          path: 'src/demo.ts',
          turnId: 'turn-1',
          diff: { addedLines: 10, removedLines: 0 },
        },
        isError: false,
        timestamp: 1002,
      } as unknown as AgentMessage,
      {
        role: 'toolResult',
        toolCallId: 'tc-e1',
        toolName: 'edit_file',
        content: [{ type: 'text', text: 'ok' }],
        details: {
          path: 'src/demo.ts',
          turnId: 'turn-1',
          diff: { addedLines: 2, removedLines: 4 },
        },
        isError: false,
        timestamp: 1003,
      } as unknown as AgentMessage,
      {
        role: 'toolResult',
        toolCallId: 'tc-p1',
        toolName: 'present_files',
        content: [{ type: 'text', text: 'ok' }],
        details: {
          files: [{ path: 'docs/report.md', kind: 'markdown', preview: true }],
        },
        isError: false,
        timestamp: 1004,
      } as unknown as AgentMessage,
      makeAssistant([{ type: 'text', text: 'All updated.' }], { timestamp: 1005 }),
    ]

    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: artifactActionsConfig() },
        createElement(MessageList, {
          messages,
          fullMessages: messages,
          enableNativeProcessFolding: true,
          isStreaming: false,
          processScopeKey: 'session-artifact',
          rolledBackTurns: new Set(['turn-1']),
        }),
      ),
    )

    expect(html).toContain('data-qf-react-artifact-cards="true"')
    expect(html).toContain('data-quickforge-artifact-card="file"')
    expect(html).toContain('data-quickforge-artifact-card="changed"')
    expect(html).toContain('data-qf-react-artifact-card="true"')
    expect(html).toContain('report.md')
    expect(html).toContain('demo.ts')
    expect(html).toContain('+8')
    expect(html).toContain('disabled=""')

    const panel = document.createElement('div')
    panel.innerHTML = html
    const rows = Array.from(panel.querySelectorAll<HTMLElement>('.qf-user-message, .qf-assistant-message'))
    const originalCards = Array.from(panel.querySelectorAll<HTMLElement>('[data-quickforge-artifact-card]'))
    expect(originalCards).toHaveLength(2)

    syncAssistantArtifactCard({
      panel,
      displayEntries: [
        { message: messages[0] as never },
        { message: messages[1] as never },
        { message: messages[5] as never },
      ],
      messageElements: rows,
      messages: messages as never,
      streaming: false,
      onOpenFilePreview: vi.fn(),
      onRollbackTurn: vi.fn(),
    })

    const afterCards = Array.from(panel.querySelectorAll<HTMLElement>('[data-quickforge-artifact-card]'))
    expect(afterCards).toHaveLength(2)
    expect(afterCards[0]).toBe(originalCards[0])
    expect(afterCards[1]).toBe(originalCards[1])
  })

  it('excludes only the trailing active turn from artifact plans while streaming so historical turns stay mounted', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'turn 1', timestamp: 1 },
      makeAssistant([{ type: 'toolCall', id: 'tc-1', name: 'write_file', arguments: { path: 'a.ts' } }], { timestamp: 2 }),
      {
        role: 'toolResult',
        toolCallId: 'tc-1',
        toolName: 'write_file',
        content: [{ type: 'text', text: 'ok' }],
        details: { path: 'a.ts', diff: { addedLines: 3, removedLines: 0 } },
        isError: false,
        timestamp: 3,
      } as unknown as AgentMessage,
      { role: 'user', content: 'turn 2', timestamp: 4 },
      makeAssistant([{ type: 'toolCall', id: 'tc-2', name: 'write_file', arguments: { path: 'b.ts' } }], { timestamp: 5 }),
      {
        role: 'toolResult',
        toolCallId: 'tc-2',
        toolName: 'write_file',
        content: [{ type: 'text', text: 'ok' }],
        details: { path: 'b.ts', diff: { addedLines: 1, removedLines: 0 } },
        isError: false,
        timestamp: 6,
      } as unknown as AgentMessage,
    ]
    const displayMessages = [messages[0], messages[1], messages[3], messages[4]]

    const streamingPlans = buildTurnArtifactPlans(messages, displayMessages, { excludeTrailingTurn: true })
    expect(streamingPlans?.has(1)).toBe(true)
    expect(streamingPlans?.has(3)).toBe(false)

    const committedPlans = buildTurnArtifactPlans(messages, displayMessages, { excludeTrailingTurn: false })
    expect(committedPlans?.has(1)).toBe(true)
    expect(committedPlans?.has(3)).toBe(true)
  })

  it('persists changed-files card expanded preference per scope and turn', () => {
    expect(readArtifactCardExpanded('s1', 'u:0')).toBe(false)
    writeArtifactCardExpanded('s1', 'u:0', true)
    expect(readArtifactCardExpanded('s1', 'u:0')).toBe(true)
    expect(readArtifactCardExpanded('s2', 'u:0')).toBe(false)
    clearArtifactCardExpandedScope('s1')
    expect(readArtifactCardExpanded('s1', 'u:0')).toBe(false)
  })

  it('renders native GoalIterationDivider on both UserMessage and AssistantMessage and skips imperative duplication', () => {
    const messages: AgentMessage[] = [
      {
        role: 'user',
        content: 'internal planning',
        timestamp: 1000,
        metadata: { quickforgeGoalRun: 'planning' },
        details: { quickforgeGoalIteration: { goalId: 'goal-1', kind: 'planning', iteration: 0, outcome: 'running' } },
      } as unknown as AgentMessage,
      makeAssistant([{ type: 'text', text: 'Done round 1' }], {
        timestamp: 2000,
        details: { quickforgeGoalIteration: { goalId: 'goal-1', kind: 'execution', iteration: 1, outcome: 'completed' } },
      } as Partial<AssistantMessageType>),
    ]

    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: artifactActionsConfig() },
        createElement(MessageList, { messages, enableNativeProcessFolding: true, isStreaming: false }),
      ),
    )

    expect(html).toContain('data-qf-react-goal-divider="true"')
    expect(html).toContain('quickforge-goal-iteration-divider')

    const panel = document.createElement('div')
    panel.innerHTML = html
    const rows = Array.from(panel.querySelectorAll<HTMLElement>('.qf-user-message, .qf-assistant-message'))
    const originalUserDivider = rows[0].querySelector('.quickforge-goal-iteration-divider')
    const originalAssistantDivider = rows[1].querySelector('.quickforge-goal-iteration-divider')
    expect(originalUserDivider).not.toBeNull()
    expect(originalAssistantDivider).not.toBeNull()

    decorateMessages({
      panel,
      getMessages: () => messages as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
      messageRows: rows,
    })

    expect(rows[0].querySelectorAll('.quickforge-goal-iteration-divider')).toHaveLength(1)
    expect(rows[0].querySelector('.quickforge-goal-iteration-divider')).toBe(originalUserDivider)
    expect(rows[1].querySelectorAll('.quickforge-goal-iteration-divider')).toHaveLength(1)
    expect(rows[1].querySelector('.quickforge-goal-iteration-divider')).toBe(originalAssistantDivider)
  })

  it('skips streaming decorate scheduling on tool_execution_update when native process folding is active', () => {
    const panel = document.createElement('div')
    const list = document.createElement('div')
    list.className = 'qf-message-list'
    list.dataset.quickforgeNativeProcessFolding = 'true'
    panel.appendChild(list)

    const rafCallbacks: FrameRequestCallback[] = []
    const origRaf = window.requestAnimationFrame
    const origCaf = window.cancelAnimationFrame
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame

    try {
      const decorateStreaming = vi.fn()
      const scheduleScrollToBottom = vi.fn()
      const pipeline = setupDecoratePipeline({
        panel,
        host: panel,
        sessionId: 's-stream-tool',
        decorate: vi.fn(),
        decorateStreaming,
        decorateFnRef: { current: null },
        decorateInFlightRef: { current: false },
        isDisposed: () => false,
        isAgentStreaming: () => true,
        syncProcessStreamingState: vi.fn(),
        isScrollFollowing: () => true,
        scheduleScrollToBottom,
      })

      pipeline.scheduleToolInterfaceUpdate('streaming')
      expect(rafCallbacks).toHaveLength(1)
      rafCallbacks[0](16)
      expect(rafCallbacks).toHaveLength(1)
      expect(decorateStreaming).not.toHaveBeenCalled()
      expect(scheduleScrollToBottom).toHaveBeenCalledTimes(1)
      pipeline.cleanup()
    } finally {
      window.requestAnimationFrame = origRaf
      window.cancelAnimationFrame = origCaf
    }
  })
})
