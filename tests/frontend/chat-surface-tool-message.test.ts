import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import { registerToolRenderer, type ToolRenderer } from '../../src/lib/tool-renderer-registry'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { applyToolDisplaySettingsValue } from '../../src/lib/tool-display-settings'
import { rememberToolDetailsOpen, toolDetailsOpenMemory } from '../../src/lib/tool-renderers/shared'
import { ToolMessage } from '../../src/components/chat/surface/ToolMessage'
import type { ToolCall, ToolResultMessage } from '../../src/components/chat/surface/ChatTypes'

beforeEach(() => {
  applyAppLanguageFromSnapshot('en')
  applyToolDisplaySettingsValue(undefined)
})

const toolCall = (name: string): ToolCall => ({ type: 'toolCall', id: `call-${name}`, name, arguments: { path: 'a.ts' } })
const toolResult = (text: string): ToolResultMessage => ({
  role: 'toolResult', toolCallId: 'call-x', toolName: 'read_file',
  content: [{ type: 'text', text }], isError: false, timestamp: 1,
})

describe('chat surface ToolMessage registry consumption', () => {
  it('renders ReactNode content from a custom renderer without the card wrapper', () => {
    const renderer: ToolRenderer = {
      render: () => ({ content: createElement('div', { className: 'custom-tool' }, 'custom tool body'), isCustom: true }),
    }
    registerToolRenderer('react_custom', renderer)
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('react_custom') }))
    expect(markup).toContain('custom tool body')
    expect(markup).toContain('qf-tool-message')
    expect(markup).not.toContain('bg-card')
  })

  it('wraps ReactNode card content in the default card classes', () => {
    registerToolRenderer('react_card', {
      render: () => ({ content: createElement('span', null, 'card tool body'), isCustom: false }),
    })
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('react_card') }))
    expect(markup).toContain('card tool body')
    expect(markup).toContain('bg-card')
    expect(markup).toContain('border-border')
  })

  it('allows an intentionally empty custom renderer', () => {
    registerToolRenderer('react_empty', { render: () => ({ content: null, isCustom: true }) })
    expect(renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('react_empty') })))
      .toBe('<div class="qf-tool-message"></div>')
  })

  it('renders the default card with params/output folded into ToolDetails (collapsed by default)', () => {
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('tool ran fine') }))
    expect(markup).toContain('Tool Call')
    expect(markup).toContain('<details')
    expect(markup).not.toContain('open=')
    expect(markup).toContain('quickforge-tool-summary')
    expect(markup).not.toContain('tool ran fine')
    expect(markup).not.toContain('a.ts')
  })

  it('generates the default card body only once it is opened', () => {
    rememberToolDetailsOpen('call-unknown_tool', true)
    try {
      const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('tool ran fine') }))
      expect(markup).toContain('open=""')
      expect(markup).toContain('a.ts')
      expect(markup).toMatch(/<details[^>]*open=""[^>]*>[\s\S]*tool ran fine[\s\S]*<\/details>/)
    } finally {
      toolDetailsOpenMemory.delete('call-unknown_tool')
    }
  })

  it('keeps the default card details collapsed regardless of tool display settings', () => {
    applyToolDisplaySettingsValue({ toolDisplayMode: 'detailed' })
    try {
      const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('tool ran fine') }))
      expect(markup).not.toContain('open=')
    } finally {
      applyToolDisplaySettingsValue(undefined)
    }
  })

  it('treats an aborted call without a result as an error result', () => {
    const collapsed = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), aborted: true }))
    expect(collapsed).toContain('quickforge-tool-status-error')
    expect(collapsed).toContain('quickforge-tool-status-dot')
    expect(collapsed).toContain('aria-label="Error"')
    expect(collapsed).not.toContain('text-destructive')
    expect(collapsed).not.toContain('(no output)')
    rememberToolDetailsOpen('call-unknown_tool', true)
    try {
      const opened = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), aborted: true }))
      expect(opened).toContain('(no output)')
    } finally {
      toolDetailsOpenMemory.delete('call-unknown_tool')
    }
  })

  it('renders the default tool card copy in the active language', () => {
    applyAppLanguageFromSnapshot('zh')
    const collapsed = renderToStaticMarkup(
      createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('') }),
    )
    expect(collapsed).toContain('工具调用')
    expect(collapsed).not.toContain('输入')
    rememberToolDetailsOpen('call-unknown_tool', true)
    try {
      const opened = renderToStaticMarkup(
        createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('') }),
      )
      expect(opened).toContain('输入')
      expect(opened).toContain('（无输出）')
    } finally {
      toolDetailsOpenMemory.delete('call-unknown_tool')
    }
  })
})

describe('chat surface ToolMessage MCP fallback without tool definitions', () => {
  it('renders the MCP card when only the tool name is known', () => {
    const markup = renderToStaticMarkup(
      createElement(ToolMessage, {
        toolCall: { type: 'toolCall', id: 'call-mcp', name: 'mcp__filesystem__read_file', arguments: { path: 'a.ts' } },
      }),
    )

    expect(markup).toContain('quickforge-mcp-tool')
    expect(markup).toContain('filesystem')
    expect(markup).toContain('read_file')
    expect(markup).not.toContain('工具调用')
    expect(markup).not.toContain('Tool Call')
  })

  it('keeps non-MCP unknown tools on the generic fallback card', () => {
    const markup = renderToStaticMarkup(
      createElement(ToolMessage, { toolCall: toolCall('totally_unknown_tool') }),
    )

    expect(markup).not.toContain('quickforge-mcp-tool')
    expect(markup).toContain('Tool Call')
  })
})

describe('chat surface ToolMessage memoization', () => {
  it('is wrapped in React.memo so stable props skip re-renders while one message streams', () => {
    expect((ToolMessage as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'))
  })

  it('renders a truncated tool result with its head text and a "load full output" button instead of the full body', () => {
    const truncated: ToolResultMessage = {
      role: 'toolResult', toolCallId: 'call-x', toolName: 'run_command', isError: false, timestamp: 1,
      content: [{
        type: 'text',
        text: 'first 4k of output…\n\n…[输出过长，已截断]',
        truncated: true,
        originalLength: 150660,
        fullTextUrl: '/api/sessions/s/messages/12/tool-result',
      } as never],
    }
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('run_command'), result: truncated }))
    expect(markup).toContain('first 4k of output')
    expect(markup).toContain('quickforge-tool-load-full')
    expect(markup).toContain('Load full output')
    expect(markup).not.toContain('FULL_BODY_SHOULD_NOT_BE_HERE')
  })

  it('clamps the truncated head by line count only, without a hand-computed max height', () => {
    const markup = renderToStaticMarkup(createElement(ToolMessage, {
      toolCall: toolCall('run_command'),
      result: {
        role: 'toolResult', toolCallId: 'call-x', toolName: 'run_command', isError: false, timestamp: 1,
        content: [{ type: 'text', text: 'HEAD_CLAMP', truncated: true, fullTextUrl: '/api/sessions/s/messages/1/tool-result?case=clamp' } as never],
      } as never,
    }))
    const start = markup.indexOf('<pre')
    expect(start).toBeGreaterThanOrEqual(0)
    const openTag = markup.slice(start, markup.indexOf('>', start) + 1)
    expect(openTag).toContain('-webkit-line-clamp:6')
    expect(openTag).not.toContain('max-h-')
    expect(markup).toContain('data-truncated-head-lines="6"')
  })

  it('renders a non-truncated tool result as before (no button)', () => {
    const collapsed = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('plain output') }))
    expect(collapsed).not.toContain('quickforge-tool-load-full')
    expect(collapsed).not.toContain('quickforge-tool-truncated')
    rememberToolDetailsOpen('call-unknown_tool', true)
    try {
      const opened = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool'), result: toolResult('plain output') }))
      expect(opened).toContain('plain output')
      expect(opened).not.toContain('quickforge-tool-load-full')
    } finally {
      toolDetailsOpenMemory.delete('call-unknown_tool')
    }
  })
})
