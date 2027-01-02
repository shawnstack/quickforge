import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AssistantMessage } from '../../src/components/chat/surface/AssistantMessage'
import { KatexMath } from '../../src/components/chat/surface/KatexMath'
import { ThinkingBlock } from '../../src/components/chat/surface/ThinkingBlock'
import { ToolMessage } from '../../src/components/chat/surface/ToolMessage'
import { UserMessage } from '../../src/components/chat/surface/UserMessage'
import type {
  AssistantMessage as AssistantMessageType,
  ToolCall,
  Usage,
} from '../../src/components/chat/surface/ChatTypes'
import { getLocalWorkspaceTools } from '../../src/lib/local-tools'

function usage(): Usage {
  return {
    input: 10,
    output: 20,
    cacheRead: 100,
    cacheWrite: 5,
    totalTokens: 135,
    cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 },
  }
}

function assistantMessage(overrides: Partial<AssistantMessageType> = {}): AssistantMessageType {
  return {
    role: 'assistant',
    content: [],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-test',
    usage: usage(),
    stopReason: 'stop',
    timestamp: 1,
    ...overrides,
  }
}

describe('per-message usage line contract', () => {
  it('renders the usage line as a direct child of div.qf-assistant-message', () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessage, { message: assistantMessage() }))

    expect(markup).toMatch(/^<div class="qf-assistant-message"><div class="qf-usage-line [^>]*>[^<]*<\/div><\/div>$/)
    expect(markup).toContain('↑10 ↓20 R100 W5 $0.0030')
  })

  it('keeps the usage line a direct sibling of the content container', () => {
    const markup = renderToStaticMarkup(
      createElement(AssistantMessage, {
        message: assistantMessage({ content: [{ type: 'text', text: 'assistant body' }] }),
      }),
    )

    expect(markup).toContain('<div class="qf-assistant-message"><div class="flex flex-col gap-1.5 px-4">')
    expect(markup).toMatch(/<\/div><div class="qf-usage-line [^>]*>↑10 ↓20 R100 W5 \$0\.0030<\/div><\/div>$/)
  })
})

describe('user message bubble alignment contract', () => {
  it('renders the bubble as a direct child of the flex root', () => {
    const markup = renderToStaticMarkup(
      createElement(UserMessage, { message: { role: 'user', content: 'hello', timestamp: 1 } }),
    )

    expect(markup).toContain('<div class="qf-user-message flex justify-start mx-4"><div class="user-message-container ')
  })
})

describe('tool row flattening contract', () => {
  const toolCall = (name: string): ToolCall => ({ type: 'toolCall', id: `call-${name}`, name, arguments: {} })

  it('renders the MCP tool row flat: no card classes on the qf-tool-message root', () => {
    getLocalWorkspaceTools([
      { name: 'mcp__contract__echo', label: 'Echo', parameters: { type: 'object' }, description: 'MCP tool' },
    ])
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('mcp__contract__echo') }))

    expect(markup).toContain('class="qf-tool-message"')
    expect(markup).toContain('quickforge-mcp-tool')
    expect(markup).toContain('quickforge-tool-summary')
    expect(markup).not.toContain('bg-card')
    expect(markup).not.toContain('border-border')
    expect(markup).not.toContain('p-2.5')
    expect(markup).not.toContain('shadow-xs')
  })

  it('renders the subagent run summary flat: no card classes on the qf-tool-message root', () => {
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('run_subagent') }))

    expect(markup).toContain('class="qf-tool-message"')
    expect(markup).toContain('quickforge-subagent-tool')
    expect(markup).toContain('quickforge-tool-summary')
    expect(markup).not.toContain('bg-card')
    expect(markup).not.toContain('border-border')
    expect(markup).not.toContain('p-2.5')
    expect(markup).not.toContain('shadow-xs')
  })

  it('hides the running status icon and applies the running sweep on the subagent summary while streaming', () => {
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('run_subagent'), pending: true }))

    expect(markup).toContain('quickforge-subagent-tool')
    expect(markup).toMatch(/class="quickforge-subagent-label quickforge-tool-running-sweep">[^<]+</)
    expect(markup).not.toContain('quickforge-tool-status-icon')
    expect(markup).not.toContain('animate-spin')
  })

  it.each([
    ['mcp', { type: 'toolCall' as const, id: 'call-mcp-run', name: 'mcp__contract__run', arguments: { query: 'test' } }],
    ['todo_write', { type: 'toolCall' as const, id: 'call-todo-run', name: 'todo_write', arguments: { todos: [] } }],
    ['ask_user', { type: 'toolCall' as const, id: 'call-ask-run', name: 'ask_user', arguments: { question: 'Proceed?' } }],
    ['default', { type: 'toolCall' as const, id: 'call-default-run', name: 'unknown_contract_tool', arguments: { query: 'test' } }],
  ])('applies the title running sweep and hides the spinner while %s is running', (_kind, call) => {
    const resultOf = (isError: boolean) => ({
      role: 'toolResult' as const, toolCallId: call.id, toolName: call.name,
      content: [{ type: 'text' as const, text: isError ? 'boom' : 'ok' }], isError, timestamp: 1,
    })
    const runningMarkup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: call, pending: true }))
    expect(runningMarkup).toContain('aria-busy="true"')
    expect(runningMarkup).toContain('class="quickforge-tool-label quickforge-tool-running-sweep"')
    expect(runningMarkup).not.toContain('quickforge-tool-status-icon')
    expect(runningMarkup).not.toContain('animate-spin')

    const doneMarkup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: call, result: resultOf(false) }))
    expect(doneMarkup).not.toContain('aria-busy="true"')
    expect(doneMarkup).not.toContain('quickforge-tool-running-sweep')

    const errorMarkup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: call, result: resultOf(true) }))
    expect(errorMarkup).not.toContain('quickforge-tool-running-sweep')
    expect(errorMarkup).toContain('quickforge-tool-status-error')
  })

  it('renders a soft status dot instead of a solid red cross circle for failed tool calls', () => {
    getLocalWorkspaceTools([
      { name: 'mcp__contract__fail', label: 'Fail', parameters: { type: 'object' }, description: 'MCP tool' },
    ])
    const markup = renderToStaticMarkup(createElement(ToolMessage, {
      toolCall: toolCall('mcp__contract__fail'),
      result: {
        role: 'toolResult',
        toolCallId: 'call-mcp__contract__fail',
        toolName: 'mcp__contract__fail',
        content: [{ type: 'text', text: 'boom' }],
        isError: true,
        timestamp: 1,
      },
    }))

    expect(markup).toContain('quickforge-tool-status-icon')
    expect(markup).toContain('quickforge-tool-status-error')
    expect(markup).toContain('quickforge-tool-status-dot')
    expect(markup).toContain('role="img"')
    expect(markup).not.toContain('text-destructive')
    expect(markup).not.toContain('m15 9-6 6')
  })

  it('keeps the fallback tool card carded in the panel and flattens it only inside process groups', () => {
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool') }))
    expect(markup).toContain('bg-card')
    expect(markup).toContain('border-border')
  })
})

describe('thinking header visibility contract', () => {
  it('covers the adopted header wherever the decoration layer can place it', () => {
    expect(renderToStaticMarkup(createElement(ThinkingBlock, { content: 'reasoning trace' }))).toMatch(
      /^<div class="qf-thinking-block thinking-block"><button type="button" class="thinking-header [^"]*"/,
    )
  })
})

describe('chat row font scale contract', () => {
  it('covers the tool rows whose summary line carries the text-sm escape hatch', () => {
    const fallbackMarkup = renderToStaticMarkup(createElement(ToolMessage, {
      toolCall: { type: 'toolCall', id: 'call-fallback-scale', name: 'unknown_tool', arguments: {} },
    }))
    expect(fallbackMarkup).toContain('class="qf-tool-message ')
    expect(fallbackMarkup).toContain('quickforge-default-tool')
  })

  it('keeps the message scroller vertical-only and scrolls wide display math in place', () => {
    const displayMath = renderToStaticMarkup(createElement(KatexMath, { latex: 'a+b', display: true }))
    expect(displayMath).toContain('class="quickforge-katex-scroll my-4"')
    const inlineMath = renderToStaticMarkup(createElement(KatexMath, { latex: 'a+b' }))
    expect(inlineMath).not.toContain('quickforge-katex-scroll')
  })
})
