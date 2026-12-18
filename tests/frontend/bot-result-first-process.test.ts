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
import { buildTurnProcessPlans } from '../../src/components/chat/surface/process-turn-model'
import { clearProcessScopeState } from '../../src/components/chat/surface/process-expanded-store'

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
  }
}

describe('Bot result-first process display mode', () => {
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

  it('keeps standard mode unchanged with top process summary and expanded streaming turns', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'inspect files' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'a.ts' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const a2 = makeAssistant([
      { type: 'text', text: 'Normal reply' },
    ], { timestamp: 2000, stopReason: 'stop' })
    const messages: AgentMessage[] = [
      { role: 'user', content: 'check', timestamp: 500 },
      a1,
      makeToolResult('tc-1'),
      a2,
    ]

    const completedHtml = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages,
          enableNativeProcessFolding: true,
          processDisplayMode: 'standard',
          isStreaming: false,
          processScopeKey: 'std-completed',
        }),
      ),
    )
    const wrapper = document.createElement('div')
    wrapper.innerHTML = completedHtml
    expect(wrapper.querySelector('.quickforge-process-summary')).not.toBeNull()
    expect(wrapper.querySelector('[data-quickforge-action="toggle-process"]')).toBeNull()
    expect(wrapper.querySelector('.quickforge-process-group-inline')).toBeNull()

    const streamingHtml = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages: [{ role: 'user', content: 'check', timestamp: 500 }, a1, makeToolResult('tc-1')],
          streamingAssistant: makeAssistant([{ type: 'thinking', thinking: 'still working' }], { timestamp: 2000 }),
          enableNativeProcessFolding: true,
          processDisplayMode: 'standard',
          isStreaming: true,
          processScopeKey: 'std-streaming',
        }),
      ),
    )
    const streamingWrapper = document.createElement('div')
    streamingWrapper.innerHTML = streamingHtml
    const group = streamingWrapper.querySelector('.quickforge-process-group') as HTMLElement
    expect(group?.dataset.expanded).toBe('true')
  })

  it('keeps streaming turns collapsed at the top by default in result-first mode', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'checking inbox' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'inbox.md' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages: [{ role: 'user', content: 'wake', timestamp: 500 }, a1, makeToolResult('tc-1')],
          streamingAssistant: makeAssistant([{ type: 'thinking', thinking: 'drafting' }], { timestamp: 2000 }),
          enableNativeProcessFolding: true,
          processDisplayMode: 'result-first',
          isStreaming: true,
          processScopeKey: 'bot-stream',
        }),
      ),
    )

    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    const group = wrapper.querySelector('.quickforge-process-group') as HTMLElement
    expect(group).not.toBeNull()
    expect(group.dataset.expanded).toBe('false')
    expect(group.dataset.quickforgeProcessPlacement).toBe('top')
    expect(group.querySelector('.quickforge-process-summary')?.textContent).toContain('执行中')
  })

  it('hides the top process header on completed bot replies and toggles inline process below the action bar', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'plan check' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'MEMORY.md' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const a2 = makeAssistant([
      { type: 'text', text: '巡检完成，一切正常。' },
    ], { timestamp: 16_000, stopReason: 'stop' })
    const messages: AgentMessage[] = [
      { role: 'user', content: '巡检一下', timestamp: 500 },
      a1,
      makeToolResult('tc-1'),
      a2,
    ]

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    act(() => {
      root!.render(
        createElement(
          MessageActionsContext.Provider,
          { value: sampleActionsConfig() },
          createElement(MessageList, {
            messages,
            enableNativeProcessFolding: true,
            processDisplayMode: 'result-first',
            isStreaming: false,
            processScopeKey: 'bot-done',
          }),
        ),
      )
    })

    const assistants = Array.from(host.querySelectorAll<HTMLElement>('.qf-assistant-message'))
    expect(assistants).toHaveLength(2)
    expect(assistants[0].classList.contains('quickforge-process-source-empty')).toBe(true)
    expect(host.querySelector('.quickforge-process-summary')).toBeNull()
    expect(assistants[1].textContent).toContain('巡检完成，一切正常。')

    const actionsBar = assistants[1].querySelector('.quickforge-message-actions') as HTMLElement
    expect(actionsBar).not.toBeNull()
    expect(actionsBar.dataset.processExpanded).toBeUndefined()

    const toggleButton = actionsBar.querySelector('[data-quickforge-action="toggle-process"]') as HTMLButtonElement
    expect(toggleButton).not.toBeNull()
    expect(toggleButton.textContent).toContain('查看过程')
    expect(toggleButton.title).toContain('已执行')
    expect(toggleButton.getAttribute('aria-expanded')).toBe('false')

    const inlineGroup = assistants[1].querySelector('.quickforge-process-group-inline') as HTMLElement
    expect(inlineGroup).not.toBeNull()
    expect(inlineGroup.dataset.expanded).toBe('false')
    expect(inlineGroup.dataset.quickforgeProcessPlacement).toBe('action-bar')
    expect(inlineGroup.querySelectorAll('.qf-tool-message')).toHaveLength(1)
    expect(actionsBar.nextElementSibling).toBe(inlineGroup)

    act(() => {
      toggleButton.click()
    })

    expect(toggleButton.textContent).toContain('收起过程')
    expect(toggleButton.getAttribute('aria-expanded')).toBe('true')
    expect(actionsBar.dataset.processExpanded).toBe('true')
    expect(inlineGroup.dataset.expanded).toBe('true')

    act(() => {
      toggleButton.click()
    })

    expect(toggleButton.textContent).toContain('查看过程')
    expect(toggleButton.getAttribute('aria-expanded')).toBe('false')
    expect(actionsBar.dataset.processExpanded).toBeUndefined()
    expect(inlineGroup.dataset.expanded).toBe('false')
  })

  it('preserves mid-stream manual expansion when a single-assistant turn finishes and moves to the action bar', () => {
    const streamingMsg = makeAssistant([
      { type: 'thinking', thinking: 'analyzing' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'a.ts' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const committedMsg = makeAssistant([
      { type: 'thinking', thinking: 'analyzing' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'a.ts' } },
      { type: 'text', text: '处理完毕。' },
    ], { timestamp: 1000, stopReason: 'stop' })

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    act(() => {
      root!.render(
        createElement(
          MessageActionsContext.Provider,
          { value: sampleActionsConfig() },
          createElement(MessageList, {
            messages: [{ role: 'user', content: 'go', timestamp: 500 }, makeToolResult('tc-1')],
            streamingAssistant: streamingMsg,
            enableNativeProcessFolding: true,
            processDisplayMode: 'result-first',
            isStreaming: true,
            processScopeKey: 'bot-single-handoff',
          }),
        ),
      )
    })

    const topSummary = host.querySelector('.quickforge-process-summary') as HTMLButtonElement
    expect(topSummary).not.toBeNull()
    expect((host.querySelector('.quickforge-process-group') as HTMLElement).dataset.expanded).toBe('false')

    act(() => {
      topSummary.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    })
    expect((host.querySelector('.quickforge-process-group') as HTMLElement).dataset.expanded).toBe('true')

    act(() => {
      root!.render(
        createElement(
          MessageActionsContext.Provider,
          { value: sampleActionsConfig() },
          createElement(MessageList, {
            messages: [{ role: 'user', content: 'go', timestamp: 500 }, committedMsg, makeToolResult('tc-1')],
            enableNativeProcessFolding: true,
            processDisplayMode: 'result-first',
            isStreaming: false,
            processScopeKey: 'bot-single-handoff',
          }),
        ),
      )
    })

    expect(host.querySelector('.quickforge-process-summary')).toBeNull()
    const inlineGroup = host.querySelector('.quickforge-process-group-inline') as HTMLElement
    expect(inlineGroup).not.toBeNull()
    expect(inlineGroup.dataset.expanded).toBe('true')
    const toggleButton = host.querySelector('[data-quickforge-action="toggle-process"]') as HTMLButtonElement
    expect(toggleButton.textContent).toContain('收起过程')
  })

  it('preserves mid-stream manual expansion when a multi-assistant turn finishes and transfers ownership to the final row', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'step 1' },
      { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'a.ts' } },
    ], { timestamp: 1000, stopReason: 'toolUse' })
    const a2 = makeAssistant([
      { type: 'text', text: '全部完成了。' },
    ], { timestamp: 3000, stopReason: 'stop' })

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    act(() => {
      root!.render(
        createElement(
          MessageActionsContext.Provider,
          { value: sampleActionsConfig() },
          createElement(MessageList, {
            messages: [{ role: 'user', content: 'go', timestamp: 500 }, a1, makeToolResult('tc-1')],
            streamingAssistant: makeAssistant([{ type: 'thinking', thinking: 'step 2' }], { timestamp: 3000 }),
            enableNativeProcessFolding: true,
            processDisplayMode: 'result-first',
            isStreaming: true,
            processScopeKey: 'bot-multi-handoff',
          }),
        ),
      )
    })

    const topSummary = host.querySelector('.quickforge-process-summary') as HTMLButtonElement
    act(() => {
      topSummary.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    })
    expect((host.querySelector('.quickforge-process-group') as HTMLElement).dataset.expanded).toBe('true')

    act(() => {
      root!.render(
        createElement(
          MessageActionsContext.Provider,
          { value: sampleActionsConfig() },
          createElement(MessageList, {
            messages: [{ role: 'user', content: 'go', timestamp: 500 }, a1, makeToolResult('tc-1'), a2],
            enableNativeProcessFolding: true,
            processDisplayMode: 'result-first',
            isStreaming: false,
            processScopeKey: 'bot-multi-handoff',
          }),
        ),
      )
    })

    const inlineGroup = host.querySelector('.quickforge-process-group-inline') as HTMLElement
    expect(inlineGroup).not.toBeNull()
    expect(inlineGroup.dataset.expanded).toBe('true')
  })

  it('keeps the top process summary for errored, aborted, tool-only, and action-bar-less turns', () => {
    const erroredTurn: AgentMessage[] = [
      { role: 'user', content: 'run', timestamp: 100 },
      makeAssistant([
        { type: 'toolCall', id: 'tc-e', name: 'run_command', arguments: { command: 'exit 1' } },
        { type: 'text', text: 'partial' },
      ], { timestamp: 200, stopReason: 'error', errorMessage: 'boom' }),
      makeToolResult('tc-e', 'run_command', 'err', true),
    ]
    const abortedTurn: AgentMessage[] = [
      { role: 'user', content: 'run', timestamp: 100 },
      makeAssistant([
        { type: 'thinking', thinking: 'working' },
        { type: 'text', text: 'stopped halfway' },
      ], { timestamp: 200, stopReason: 'aborted' }),
    ]
    const toolOnlyTurn: AgentMessage[] = [
      { role: 'user', content: 'run', timestamp: 100 },
      makeAssistant([
        { type: 'toolCall', id: 'tc-t', name: 'read_file', arguments: { path: 'a.ts' } },
        { type: 'text', text: '   ' },
      ], { timestamp: 200, stopReason: 'stop' }),
      makeToolResult('tc-t'),
    ]

    for (const [scopeKey, messages] of [
      ['err', erroredTurn],
      ['abort', abortedTurn],
      ['tool-only', toolOnlyTurn],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(
          MessageActionsContext.Provider,
          { value: sampleActionsConfig() },
          createElement(MessageList, {
            messages,
            enableNativeProcessFolding: true,
            processDisplayMode: 'result-first',
            isStreaming: false,
            processScopeKey: scopeKey,
          }),
        ),
      )
      const wrapper = document.createElement('div')
      wrapper.innerHTML = html
      expect(wrapper.querySelector('.quickforge-process-summary')).not.toBeNull()
      expect(wrapper.querySelector('.quickforge-process-group-inline')).toBeNull()
    }

    const noActionsHtml = renderToStaticMarkup(
      createElement(MessageList, {
        messages: [
          { role: 'user', content: 'hi', timestamp: 100 },
          makeAssistant([
            { type: 'thinking', thinking: 'ponder' },
            { type: 'text', text: 'Done' },
          ], { timestamp: 200 }),
        ],
        enableNativeProcessFolding: true,
        processDisplayMode: 'result-first',
        isStreaming: false,
        processScopeKey: 'no-actions',
      }),
    )
    const noActionsWrapper = document.createElement('div')
    noActionsWrapper.innerHTML = noActionsHtml
    expect(noActionsWrapper.querySelector('.quickforge-process-summary')).not.toBeNull()
  })

  it('does not leak cached plans across standard and result-first modes', () => {
    const a1 = makeAssistant([
      { type: 'thinking', thinking: 'think' },
      { type: 'text', text: 'Answer' },
    ], { timestamp: 1000 })
    const turns = [{
      turnIndex: 0,
      assistants: [{ rowIndex: 1, rowKey: 'a:1', message: a1, isStreaming: false, hidePendingToolCalls: false }],
      isTurnStreaming: false,
    }]
    const emptyResults = new Map<string, ToolResultMessage>()

    const standardPlan = buildTurnProcessPlans({
      scopeKey: 'cache-mode',
      turns,
      toolResultsById: emptyResults,
      processDisplayMode: 'standard',
    })
    const resultFirstPlan = buildTurnProcessPlans({
      scopeKey: 'cache-mode',
      turns,
      toolResultsById: emptyResults,
      processDisplayMode: 'result-first',
    })

    expect(standardPlan.get(1)?.processGroup?.placement).toBe('top')
    expect(resultFirstPlan.get(1)?.processGroup?.placement).toBe('action-bar')
  })

  it('wires AppMain, i18n copy, and CSS flex order for bot process display mode', () => {
    const appMainSource = readFileSync('src/components/app/AppMain.tsx', 'utf8')
    const i18nSource = readFileSync('src/lib/i18n.ts', 'utf8')
    const processCss = readFileSync('src/styles/chat/process.css', 'utf8')

    expect(appMainSource).toContain("processDisplayMode={botMode || isBotProject(agentManager.currentToolProject) ? 'bot-panel' : 'standard'}")
    expect(i18nSource).toContain("viewProcess: 'View process'")
    expect(i18nSource).toContain("hideProcess: 'Hide process'")
    expect(i18nSource).toContain("viewProcess: '查看过程'")
    expect(i18nSource).toContain("hideProcess: '收起过程'")
    expect(processCss).toMatch(/\.quickforge-assistant-message\s*>\s*\.quickforge-process-group-inline\s*\{[\s\S]*order:\s*3;/)
  })
})
