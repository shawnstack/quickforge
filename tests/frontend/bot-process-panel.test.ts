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
import { resolveBotProcessTurnRange, sliceBotProcessTurnMessages } from '../../src/lib/bot-process-turn'
import { BotProcessTabContent } from '../../src/components/workspace/BotProcessTabContent'
import { upsertBotProcessTab } from '../../src/components/workspace/workspace-inspector-tabs'
import { panelTabLabel } from '../../src/components/workspace/workspace-panel-tabs'
import { shouldHandleWorkspaceInspectorRequest } from '../../src/components/workspace/workspace-inspector-request'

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

function botTurnMessages(): AgentMessage[] {
  const a1 = makeAssistant([
    { type: 'thinking', thinking: 'plan check' },
    { type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'MEMORY.md' } },
  ], { timestamp: 1000, stopReason: 'toolUse' })
  const a2 = makeAssistant([{ type: 'text', text: '巡检完成，一切正常。' }], { timestamp: 16_000, stopReason: 'stop' })
  return [
    { role: 'user', content: '巡检一下', timestamp: 500 },
    a1,
    makeToolResult('tc-1'),
    a2,
  ]
}

describe('bot process panel', () => {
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

  it('slices exactly one turn out of the message array', () => {
    const messages = [
      { role: 'user', content: 'first', timestamp: 100 },
      makeAssistant([{ type: 'text', text: 'a1' }], { timestamp: 200 }),
      { role: 'user', content: 'second', timestamp: 300 },
      makeAssistant([{ type: 'text', text: 'a2' }], { timestamp: 400 }),
      makeToolResult('tc-9'),
    ]

    expect(resolveBotProcessTurnRange(messages, { turnKey: 't1', anchorMessageIndex: 1 })).toMatchObject({
      startIndex: 0,
      endIndex: 2,
      anchorIndex: 1,
      turnNumber: 1,
    })
    expect(resolveBotProcessTurnRange(messages, { turnKey: 't2', anchorMessageIndex: 3 })).toMatchObject({
      startIndex: 2,
      endIndex: 5,
      anchorIndex: 3,
      turnNumber: 2,
    })
    expect(sliceBotProcessTurnMessages(messages, { turnKey: 't2', anchorMessageIndex: 3 })).toEqual(messages.slice(2, 5))
    expect(resolveBotProcessTurnRange(messages, {
      turnKey: 't2-shifted',
      anchorMessageIndex: 0,
      anchorTimestamp: 400,
    })).toMatchObject({ startIndex: 2, endIndex: 5, anchorIndex: 3 })
    expect(resolveBotProcessTurnRange(messages, {
      turnKey: 'missing',
      anchorMessageIndex: 99,
    })).toBeNull()
  })

  it('projects bot-panel placement onto the action bar and keeps only the final summary in the chat', () => {
    const messages = [
      { role: 'user', content: '巡检一下', timestamp: 500 },
      makeAssistant([{ type: 'toolCall', id: 'tc-1', name: 'read_file', arguments: { path: 'a' } }], { timestamp: 1000, stopReason: 'toolUse' }),
      makeToolResult('tc-1'),
      makeAssistant([{ type: 'text', text: '完成' }], { timestamp: 2000, stopReason: 'stop' }),
    ]
    const plans = buildTurnProcessPlans({
      scopeKey: 'bot',
      turns: [{
        turnIndex: 0,
        assistants: [
          { rowIndex: 1, rowKey: 'r1', messageIndex: 1, message: messages[1] as never, isStreaming: false, hidePendingToolCalls: false },
          { rowIndex: 3, rowKey: 'r3', messageIndex: 3, message: messages[3] as never, isStreaming: false, hidePendingToolCalls: false },
        ],
        isTurnStreaming: false,
      }],
      toolResultsById: new Map([['tc-1', messages[2] as never]]),
      processDisplayMode: 'bot-panel',
    })
    expect(plans.get(1)?.processGroup ?? null).toBeNull()
    expect(plans.get(1)?.visiblePartKeys?.size ?? 0).toBe(0)
    expect(plans.get(3)?.processGroup?.placement).toBe('panel')
    expect(plans.get(3)?.visiblePartKeys?.size).toBe(1)
  })

  it('renders no process group in the chat and exposes an open-bot-process action', () => {
    const messages = botTurnMessages()
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages,
          enableNativeProcessFolding: true,
          processDisplayMode: 'bot-panel',
          isStreaming: false,
          processScopeKey: 'bot-panel-completed',
        }),
      ),
    )
    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    expect(wrapper.querySelector('.quickforge-process-group')).toBeNull()
    expect(wrapper.querySelector('.quickforge-process-summary')).toBeNull()
    expect(wrapper.querySelector('.quickforge-process-group-inline')).toBeNull()
    expect(html).not.toContain('MEMORY.md')
    expect(html).toContain('巡检完成，一切正常。')
    const button = wrapper.querySelector('[data-quickforge-action="open-bot-process"]')
    expect(button?.textContent).toContain('查看过程')
    expect(button?.getAttribute('aria-expanded')).toBeNull()
  })

  it('keeps the chat clean while a bot turn is streaming', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '巡检一下', timestamp: 500 },
      makeAssistant([{ type: 'thinking', thinking: 'still working' }], { timestamp: 1000 }),
    ]
    const html = renderToStaticMarkup(
      createElement(
        MessageActionsContext.Provider,
        { value: sampleActionsConfig() },
        createElement(MessageList, {
          messages,
          streamingAssistant: makeAssistant([{ type: 'thinking', thinking: 'still working' }], { timestamp: 2000 }),
          enableNativeProcessFolding: true,
          processDisplayMode: 'bot-panel',
          isStreaming: true,
          processScopeKey: 'bot-panel-streaming',
        }),
      ),
    )
    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    expect(wrapper.querySelector('.quickforge-process-group')).toBeNull()
    expect(wrapper.querySelector('.quickforge-process-summary')).toBeNull()
  })

  it('opens the sidebar process tab for the clicked turn with its anchor index', () => {
    const messages = botTurnMessages()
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
            isStreaming: false,
            processScopeKey: 'bot-panel-click',
          }),
        ),
      )
    })

    const button = host.querySelector('[data-quickforge-action="open-bot-process"]') as HTMLButtonElement
    expect(button).not.toBeNull()
    act(() => {
      button.click()
    })

    expect(actions.onOpenBotProcess).toHaveBeenCalledTimes(1)
    expect(actions.onOpenBotProcess).toHaveBeenCalledWith(expect.objectContaining({
      anchorMessageIndex: 3,
      anchorTimestamp: 16_000,
      turnKey: expect.stringContaining('scope:bot-panel-click'),
    }))
  })

  it('dedupes bot process tabs by turnKey and labels them by turn number', () => {
    const payload = { turnKey: 'turn-1', anchorMessageIndex: 3, turnNumber: 1 }
    const first = upsertBotProcessTab([], payload, 'bot-process-1')
    expect(first.created).toBe(true)
    expect(first.tabId).toBe('bot-process-1')

    const second = upsertBotProcessTab(first.tabs, payload, 'bot-process-2')
    expect(second.created).toBe(false)
    expect(second.tabId).toBe('bot-process-1')
    expect(second.tabs).toHaveLength(1)

    const third = upsertBotProcessTab(second.tabs, { ...payload, turnKey: 'turn-2', turnNumber: 2 }, 'bot-process-2')
    expect(third.created).toBe(true)
    expect(third.tabs).toHaveLength(2)
    expect(panelTabLabel(third.tabs[0], undefined)).toBe('第 1 轮')
    expect(panelTabLabel(third.tabs[1], undefined)).toBe('第 2 轮')
  })

  it('accepts bot-process requests even when the scope project is global', () => {
    const request = {
      id: 1,
      kind: 'bot-process' as const,
      payload: { turnKey: 'turn-1', anchorMessageIndex: 3, turnNumber: 1 },
      scope: { projectId: 'global-workspace', runtimeScopeId: 'scope' },
    }
    expect(shouldHandleWorkspaceInspectorRequest(request, { projectId: 'global-workspace', runtimeScopeId: 'scope' }, undefined)).toBe(true)
  })

  it('renders only the requested turn inside the bot process tab', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '第一轮问题', timestamp: 500 },
      makeAssistant([{ type: 'text', text: '第一轮回答' }], { timestamp: 1000 }),
      { role: 'user', content: '第二轮问题', timestamp: 2000 },
      makeAssistant([{ type: 'text', text: '第二轮回答' }], { timestamp: 3000 }),
    ]
    const agent = { state: { messages, tools: [], pendingToolCalls: new Set<string>() } }
    const html = renderToStaticMarkup(createElement(BotProcessTabContent, {
      payload: { turnKey: 'turn-2', anchorMessageIndex: 3, anchorTimestamp: 3000, turnNumber: 2 },
      agent: agent as never,
      sessionId: 'bot-session',
    }))
    expect(html).toContain('第 2 轮')
    expect(html).toContain('第二轮问题')
    expect(html).toContain('第二轮回答')
    expect(html).not.toContain('第一轮问题')
    expect(html).not.toContain('第一轮回答')
  })

  it('updates the open process tab from message_update while the Bot is still streaming', () => {
    const messages: AgentMessage[] = [{ role: 'user', content: '继续检查', timestamp: 500 }]
    const state = {
      messages,
      tools: [],
      pendingToolCalls: new Set<string>(),
      streamingMessage: makeAssistant([{ type: 'text', text: '正在读取文件' }], { timestamp: 1000, stopReason: undefined }),
      isStreaming: true,
    }
    let listener: ((event: { type: string }) => void) | undefined
    const agent = {
      state,
      subscribe: (next: (event: { type: string }) => void) => {
        listener = next
        return () => { listener = undefined }
      },
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    act(() => {
      root!.render(createElement(BotProcessTabContent, {
        payload: { turnKey: 'turn-1', anchorMessageIndex: 0, anchorTimestamp: 500, turnNumber: 1 },
        agent: agent as never,
        sessionId: 'bot-session',
      }))
    })
    expect(host.textContent).toContain('正在读取文件')

    act(() => {
      state.streamingMessage = makeAssistant([{ type: 'text', text: '已经读到配置文件' }], { timestamp: 1200, stopReason: undefined })
      listener?.({ type: 'message_update' })
    })

    expect(host.textContent).toContain('已经读到配置文件')
    expect(host.textContent).not.toContain('正在读取文件')
  })

  it('shows the empty hint when the turn can no longer be resolved', () => {
    const html = renderToStaticMarkup(createElement(BotProcessTabContent, {
      payload: { turnKey: 'gone', anchorMessageIndex: 99, anchorMessageId: 'missing-id', turnNumber: 3 },
      agent: { state: { messages: [], tools: [] } } as never,
      sessionId: 'bot-session',
    }))
    expect(html).toContain('这一轮的过程已不可用')
  })

  it('wires AppMain, workspace inspector, surface props and tab strip for bot process', () => {
    const appMain = readFileSync('src/components/app/AppMain.tsx', 'utf8')
    const inspector = readFileSync('src/components/workspace/WorkspaceInspector.tsx', 'utf8')
    const surfaceProps = readFileSync('src/components/chat/panel-host/surface-props.ts', 'utf8')
    const tabStrip = readFileSync('src/components/workspace/WorkspaceTabStrip.tsx', 'utf8')
    const tabs = readFileSync('src/components/workspace/workspace-inspector-tabs.ts', 'utf8')
    const appSource = readFileSync('src/App.tsx', 'utf8')

    expect(appMain).toContain("processDisplayMode={botMode || isBotProject(agentManager.currentToolProject) ? 'bot-panel' : 'standard'}")
    expect(appMain).toContain('onOpenBotProcess={openBotProcess}')
    expect(inspector).toContain("request.kind === 'bot-process'")
    expect(inspector).toContain('<BotProcessTabContent payload={activePanelTab.botProcess}')
    expect(surfaceProps).toContain('onOpenBotProcess: !hostProps.readOnly && hasOpenBotProcess ? onOpenBotProcess : undefined')
    expect(tabStrip).toContain("tab.kind === 'bot-process'")
    expect(tabs).toContain("tab.kind === 'bot-process' && tab.botProcess?.turnKey === turnKey")
    expect(tabs).toContain("tab.kind === 'bot-process') return []")
    expect(appSource).toContain("kind: 'bot-process'")
  })
})
