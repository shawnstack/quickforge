// @vitest-environment jsdom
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
import { buildTurnProcessPlans, type TurnProcessGroupPlan } from '../../src/components/chat/surface/process-turn-model'
import { useProcessGroupExpanded } from '../../src/components/chat/surface/ProcessGroup'
import { clearProcessScopeState, writeProcessExpandedState } from '../../src/components/chat/surface/process-expanded-store'

function sampleActionsConfig(overrides: Partial<MessageActionsConfig> = {}): MessageActionsConfig {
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
    ...overrides,
  }
}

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

describe('Process folding regressions (D-09 ~ D-12)', () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applyAppLanguageFromSnapshot('zh')
    clearProcessScopeState()
  })

  afterEach(() => {
    clearProcessScopeState()
    applyAppLanguageFromSnapshot('en')
  })

  it('D-09: passes entry.isStreaming to assistantContentParts so unclosed <next> trailers match rendering', () => {
    const streamingMsg = makeAssistant([
      { type: 'thinking', thinking: 'analyzing issue' },
      { type: 'text', text: '最终答复内容' },
      { type: 'text', text: '<next>\n下一步建议' },
    ], { timestamp: 1000 })

    const plans = buildTurnProcessPlans({
      scopeKey: 'd09-scope',
      turns: [
        {
          turnIndex: 0,
          assistants: [
            {
              rowIndex: 1,
              rowKey: 'assistant:1000',
              message: streamingMsg,
              isStreaming: true,
              hidePendingToolCalls: true,
            },
          ],
          isTurnStreaming: true,
        },
      ],
      toolResultsById: new Map<string, ToolResultMessage>(),
    })

    const plan = plans.get(1)
    expect(plan).toBeDefined()
    expect(plan?.finalSummaryPartKey).toBe('text:1')
    const timelineTexts = plan?.processGroup?.sections
      .flatMap((section) => section.items)
      .filter((item) => item.part.kind === 'text')
      .map((item) => (item.part.kind === 'text' ? item.part.text : '')) ?? []
    expect(timelineTexts).toEqual([])
  })

  it('D-10: keeps historical action bar and inline process placement when scrolled off tail during streaming', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'historical reasoning' },
      { type: 'toolCall', id: 'tc-h1', name: 'read_file', arguments: { path: 'notes.md' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const a2 = makeAssistant([
      { type: 'text', text: '历史轮次已完成答复' },
    ], { timestamp: 2000, stopReason: 'stop' })
    const tr: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: 'tc-h1',
      toolName: 'read_file',
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
      timestamp: 1500,
    }
    const messages: AgentMessage[] = [
      { role: 'user', content: '历史提问', timestamp: 500 },
      a1,
      tr,
      a2,
    ]

    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages,
          enableNativeProcessFolding: true,
          processDisplayMode: 'result-first',
          isStreaming: false,
          actionsStreaming: true,
          processScopeKey: 'd10-off-tail',
        }),
      ),
    )

    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    const assistants = Array.from(wrapper.querySelectorAll<HTMLElement>('.qf-assistant-message'))
    expect(assistants).toHaveLength(2)
    const actionsBar = assistants[1].querySelector('.quickforge-message-actions') as HTMLElement | null
    expect(actionsBar).not.toBeNull()
    expect(wrapper.querySelector('.quickforge-process-summary')).toBeNull()
    expect(assistants[1].querySelector('.quickforge-process-group-inline')).not.toBeNull()
    expect(actionsBar?.querySelector('[data-quickforge-action="toggle-process"]')).not.toBeNull()
    const forkBtn = actionsBar?.querySelector('[data-quickforge-action="fork"]') as HTMLButtonElement | null
    expect(forkBtn).not.toBeNull()
    expect(forkBtn?.disabled).toBe(true)
  })

  it('D-11: keeps turnKey, expanded state, and plan cache stable when older turns are prepended', () => {
    const oldAssistant = makeAssistant([
      { type: 'thinking', thinking: 'older thought' },
      { type: 'text', text: 'older reply' },
    ], { timestamp: 1000 })
    const currentAssistant = makeAssistant([
      { type: 'thinking', thinking: 'current thought' },
      { type: 'text', text: 'current reply' },
    ], { timestamp: 3000 })
    const oldUser: AgentMessage = { role: 'user', content: 'old question', timestamp: 500 }
    const currentUser: AgentMessage = { role: 'user', content: 'current question', timestamp: 2500 }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      act(() => {
        root.render(
          createElement(MessageList, {
            messages: [currentUser, currentAssistant],
            messageIndexOffset: 2,
            enableNativeProcessFolding: true,
            processDisplayMode: 'standard',
            isStreaming: false,
            processScopeKey: 'd11-paging',
          }),
        )
      })

      const initialGroup = host.querySelector('.quickforge-process-group') as HTMLElement
      expect(initialGroup).not.toBeNull()
      const initialKey = initialGroup.dataset.quickforgeProcessKey
      expect(initialGroup.dataset.expanded).toBe('false')

      const summaryBtn = initialGroup.querySelector('.quickforge-process-summary') as HTMLButtonElement
      act(() => {
        summaryBtn.click()
      })
      expect(initialGroup.dataset.expanded).toBe('true')

      act(() => {
        root.render(
          createElement(MessageList, {
            messages: [oldUser, oldAssistant, currentUser, currentAssistant],
            messageIndexOffset: 0,
            enableNativeProcessFolding: true,
            processDisplayMode: 'standard',
            isStreaming: false,
            processScopeKey: 'd11-paging',
          }),
        )
      })

      const groups = Array.from(host.querySelectorAll<HTMLElement>('.quickforge-process-group'))
      expect(groups).toHaveLength(2)
      expect(groups[1].dataset.quickforgeProcessKey).toBe(initialKey)
      expect(groups[1].dataset.expanded).toBe('true')
    } finally {
      act(() => {
        root.unmount()
      })
      host.remove()
    }

    const emptyResults = new Map<string, ToolResultMessage>()
    const before = buildTurnProcessPlans({
      scopeKey: 'd11-cache',
      turns: [
        {
          turnIndex: 0,
          assistants: [
            {
              rowIndex: 1,
              rowKey: 'assistant:3000',
              messageIndex: 3,
              message: currentAssistant,
              isStreaming: false,
              hidePendingToolCalls: false,
            },
          ],
          isTurnStreaming: false,
        },
      ],
      toolResultsById: emptyResults,
    })

    const after = buildTurnProcessPlans({
      scopeKey: 'd11-cache',
      turns: [
        {
          turnIndex: 0,
          assistants: [
            {
              rowIndex: 1,
              rowKey: 'assistant:1000',
              messageIndex: 1,
              message: oldAssistant,
              isStreaming: false,
              hidePendingToolCalls: false,
            },
          ],
          isTurnStreaming: false,
        },
        {
          turnIndex: 1,
          assistants: [
            {
              rowIndex: 3,
              rowKey: 'assistant:3000',
              messageIndex: 3,
              message: currentAssistant,
              isStreaming: false,
              hidePendingToolCalls: false,
            },
          ],
          isTurnStreaming: false,
        },
      ],
      toolResultsById: emptyResults,
    })

    expect(after.get(3)?.processGroup?.turnKey).toBe(before.get(1)?.processGroup?.turnKey)
    expect(after.get(3)).toBe(before.get(1))
  })

  it('D-12: reads fresh store state when useProcessGroupExpanded transitions plan -> null -> same turnKey', () => {
    const scopeKey = 'd12-scope'
    const planA: TurnProcessGroupPlan = {
      turnKey: 'scope:d12-scope:msg:1:started:1000',
      turnIndex: 0,
      isStreaming: false,
      defaultExpanded: false,
      placement: 'action-bar',
      label: '已执行',
      sections: [],
      itemCount: 1,
    }
    const planB: TurnProcessGroupPlan = {
      ...planA,
      turnKey: 'scope:d12-scope:msg:3:started:2000',
      turnIndex: 1,
    }

    let latestExpanded = false
    let latestToggle: ((target: HTMLElement) => void) | null = null

    function ExpandedHarness({ plan }: { plan: TurnProcessGroupPlan | null }) {
      const { expanded, toggle } = useProcessGroupExpanded(scopeKey, plan)
      latestExpanded = expanded
      latestToggle = toggle
      return createElement('button', { type: 'button', 'data-expanded': String(expanded) })
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      act(() => {
        root.render(createElement(ExpandedHarness, { plan: planA }))
      })
      expect(latestExpanded).toBe(false)

      const btn = host.querySelector('button') as HTMLButtonElement
      act(() => {
        latestToggle?.(btn)
      })
      expect(latestExpanded).toBe(true)

      act(() => {
        root.render(createElement(ExpandedHarness, { plan: null }))
      })
      expect(latestExpanded).toBe(false)

      writeProcessExpandedState(scopeKey, planA.turnKey, false)

      act(() => {
        root.render(createElement(ExpandedHarness, { plan: planA }))
      })
      expect(latestExpanded).toBe(false)

      act(() => {
        root.render(createElement(ExpandedHarness, { plan: planB }))
      })
      writeProcessExpandedState(scopeKey, planA.turnKey, true)

      act(() => {
        root.render(createElement(ExpandedHarness, { plan: planA }))
      })
      expect(latestExpanded).toBe(true)
    } finally {
      act(() => {
        root.unmount()
      })
      host.remove()
    }
  })
})
