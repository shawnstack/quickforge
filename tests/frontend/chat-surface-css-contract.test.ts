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
import { appCss } from '../helpers/app-css'

const css = appCss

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

  it('hides the usage line with a selector that matches that DOM shape', () => {
    expect(css).toMatch(/\.qf-assistant-message > \.qf-usage-line,[\s\S]*?\{\s*display: none !important;/)
    expect(css).toMatch(
      /\[data-quickforge-subagent-process="true"\] \.qf-assistant-message \.qf-usage-line/,
    )
    expect(css).not.toContain('> div > .px-4.mt-2.text-xs.text-muted-foreground')
    expect(css).not.toMatch(/message-list\s+assistant-message/)
  })

  it('does not resurrect the removed composer stats row selector', () => {
    expect(css).not.toContain('qf-usage-bar')
  })
})

describe('user message bubble alignment contract', () => {
  it('renders the bubble as a direct child of the flex root', () => {
    const markup = renderToStaticMarkup(
      createElement(UserMessage, { message: { role: 'user', content: 'hello', timestamp: 1 } }),
    )

    expect(markup).toContain('<div class="qf-user-message flex justify-start mx-4"><div class="user-message-container ')
  })

  it('right-aligns the bubble from the current DOM shape', () => {
    expect(css).toMatch(/\.qf-user-message > \.user-message-container \{\s*order: 1;\s*align-self: flex-end;\s*\}/)
    expect(css).not.toContain('.quickforge-user-message > div.flex.justify-start')
  })

  it('keeps the max-width ceiling for the bubble tied to the chat content width', () => {
    const bubbleRule = css.match(/\.qf-user-message \.user-message-container,[\s\S]*?\n\}/)?.[0] ?? ''
    expect(bubbleRule).toContain('max-width: min(78%, calc(var(--quickforge-chat-content-max-width) * 0.8)) !important')
    expect(css).toMatch(/@media \(width < 48rem\) \{\s*\.quickforge-user-message \.user-message-container,\s*\.qf-user-message \.user-message-container \{\s*max-width: min\(86%, 45rem\) !important;/)
  })

  it('keeps the user action row ordered after the bubble', () => {
    expect(css).toMatch(/\.quickforge-user-message > \.quickforge-message-actions \{\s*order: 2;\s*align-self: flex-end;\s*\}/)
  })
})

describe('chat markdown typography contract', () => {
  it('restores heading and paragraph rules that Tailwind preflight would collapse', () => {
    expect(css).toMatch(/\.qf-markdown-block :where\(h1, h2, h3, h4, h5, h6\) \{\s*font-weight:/)
    expect(css).toMatch(/\.qf-markdown-block h1 \{[\s\S]*?font-size:/)
    expect(css).toContain('.qf-markdown-block p {')
  })

  it('styles markdown links and tables from scoped CSS instead of utility classes', () => {
    expect(css).toContain('.qf-markdown-block a:hover')
    expect(css).toMatch(/\.qf-markdown-block a:hover \{[\s\S]*?text-decoration-color: color-mix\(in oklab, currentColor 76%, transparent\)/)
    expect(css).toContain('.qf-markdown-block table')
    expect(css).toMatch(/\.qf-markdown-block table \{[\s\S]*?border-collapse: collapse;/)
  })

  it('keeps the markdown link hover guarded by hover-capable media', () => {
    expect(css).toMatch(
      /@media \(hover: hover\) \{\s*\.qf-markdown-block a:hover \{\s*color: var\(--primary\);\s*text-decoration-color: color-mix\(in oklab, currentColor 76%, transparent\);\s*\}\s*\}/,
    )
    expect(css).not.toMatch(/\n\.qf-markdown-block a:hover \{/)
  })

  it('keeps the inline code line-height aligned with the legacy markdown rule', () => {
    expect(css).toMatch(
      /\.qf-markdown-block :not\(pre\) > code \{[\s\S]*?font-size: var\(--text-sm, 0\.875rem\);\s*line-height: var\(--text-sm--line-height\);/,
    )
  })

  it('applies message font-size without depending on decoration-only classes', () => {
    const fontSizeRule = css.match(
      /\.quickforge-assistant-message \.qf-markdown-block,[\s\S]*?font-size: var\(--quickforge-message-font-size, 14px\);/,
    )?.[0] ?? ''
    expect(fontSizeRule).toContain('.qf-assistant-message .qf-markdown-block')
    expect(fontSizeRule).toContain('.qf-user-message .qf-markdown-block')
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
    expect(css).toContain('.quickforge-tool-status-dot {')
    expect(css).toContain('html.dark .quickforge-tool-status-dot {')
    expect(css).toContain('.quickforge-tool-summary:hover .quickforge-tool-status-dot')
  })

  it('gives the subagent command marquee flexible remaining width so horizontal scrolling can activate', () => {
    expect(css).toMatch(/\.quickforge-subagent-label \{\s*flex: 0 1 auto;\s*max-width: 100%;/)
    expect(css).toMatch(/\.quickforge-subagent-marquee \{\s*display: inline-flex;\s*flex: 1 1 auto;\s*min-width: 0;/)
  })

  it('keeps the fallback tool card carded in the panel and flattens it only inside process groups', () => {
    const markup = renderToStaticMarkup(createElement(ToolMessage, { toolCall: toolCall('unknown_tool') }))
    expect(markup).toContain('bg-card')
    expect(markup).toContain('border-border')

    expect(css).toMatch(
      /\.quickforge-process-body \.qf-tool-message \{\s*padding: 0 !important;\s*border: 0 !important;\s*border-radius: 0 !important;\s*background: transparent !important;\s*box-shadow: none !important;\s*color: inherit;\s*\}/,
    )
    expect(css).not.toContain('.qf-tool-message > div:first-child')
  })
})

describe('code highlight palette contract', () => {
  /** 变量在文件里的全部取值，文档顺序即主题顺序（`:root` 亮色在前、`.dark` 在后）。 */
  function oklchValues(name: string): string[] {
    const pattern = new RegExp(`--${name}:\\s*([^;]+);`, 'g')
    return [...css.matchAll(pattern)].map((match) => (match[1] ?? '').trim().replace(/ 0\./g, ' .'))
  }

  it('keeps the diff fg/bg pair at the pre-removal highlight.js values in both themes', () => {
    const legacyPairs: Array<[string, string, string]> = [
      ['qf-hl-addition-bg', 'oklch(98.4% .029 166.113)', 'oklch(18.8% .06 166.113)'],
      ['qf-hl-addition-fg', 'oklch(40.3% .111 145.348)', 'oklch(87% .147 145.348)'],
      ['qf-hl-deletion-bg', 'oklch(98.1% .025 17.672)', 'oklch(23.3% .129 17.672)'],
      ['qf-hl-deletion-fg', 'oklch(43.1% .183 27.522)', 'oklch(92% .067 17.672)'],
    ]
    for (const [name, light, dark] of legacyPairs) {
      expect(oklchValues(name), name).toEqual([light, dark])
    }
  })

  it('declares both color and background-color on the diff token rules', () => {
    for (const token of ['addition', 'deletion'] as const) {
      const rule = css.match(new RegExp(`\\.qf-hl-${token} \\{[^}]*\\}`))?.[0] ?? ''
      expect(rule).toContain(`color: var(--qf-hl-${token}-fg);`)
      expect(rule).toContain(`background-color: var(--qf-hl-${token}-bg);`)
    }
  })

  it('keeps punctuation uncolored: no punct variable and no punct rule', () => {
    expect(css).not.toMatch(/--qf-hl-punct\s*:/)
    expect(css).not.toMatch(/\.qf-hl-punct\s*\{/)
  })

  it('re-declares the legacy heading / list / code / quote values in both themes', () => {
    const legacy: Array<[string, string, string]> = [
      ['qf-hl-heading', 'oklch(43.5% .141 237.016)', 'oklch(52.3% .181 237.016)'],
      ['qf-hl-list', 'oklch(53.7% .108 88.766)', 'oklch(86.6% .141 88.766)'],
      ['qf-hl-code', 'oklch(54% .019 247.858)', 'oklch(62.6% .025 247.858)'],
      ['qf-hl-quote', 'oklch(40.3% .111 145.348)', 'oklch(81.2% .159 145.348)'],
    ]
    for (const [name, light, dark] of legacy) {
      expect(oklchValues(name), name).toEqual([light, dark])
      expect(css).toMatch(new RegExp(`\\.${name} \\{[^}]*color: var\\(--${name}\\);`))
    }
  })

  it('keeps the legacy glyph effects that never depended on a color variable', () => {
    expect(css).toMatch(/\.qf-hl-heading \{[^}]*font-weight: 700;/)
    expect(css).toMatch(/\.qf-hl-strong \{ font-weight: 700; \}/)
    expect(css).toMatch(/\.qf-hl-emphasis \{ font-style: italic; \}/)
    expect(css).not.toMatch(/--qf-hl-strong\s*:/)
    expect(css).not.toMatch(/--qf-hl-emphasis\s*:/)
  })

  it('keeps the legacy `.hljs-link` contract: no rule, the target inherits the body color', () => {
    expect(css).not.toMatch(/--qf-hl-link\s*:/)
    expect(css).not.toMatch(/\.qf-hl-link\s*\{/)
  })
})

describe('svg/mermaid code block frame contract', () => {
  it('keeps the decorated SVG block frameless like the pre-removal card reset', () => {
    expect(css).toMatch(
      /\.quickforge-svg-code-block \{\s*position: relative;\s*border: 0 !important;\s*background: transparent !important;\s*box-shadow: none !important;\s*\}/,
    )
    expect(css).toMatch(
      /\.quickforge-svg-code-block > div:first-child \{\s*padding-left: 0 !important;\s*padding-right: 0 !important;\s*\}/,
    )
  })

  it('does not resurrect the removed pi-web-ui toolbar classes', () => {
    expect(css).not.toMatch(/\.quickforge-svg-code-toolbar-floating\s*[,{]/)
    expect(css).not.toMatch(/\.quickforge-svg-code-toolbar-floating\s*>/)
  })
})

describe('thinking header visibility contract', () => {
  it('never hides a raw thinking header: adoption failures must stay visible', () => {
    expect(css).not.toMatch(/\.thinking-header\b[^{}]*\{[^}]*display:\s*none/)
    expect(css).not.toContain('.qf-chat-panel .quickforge-process-body .qf-thinking-block > .thinking-header')
  })

  it('keeps the raw header fallback visible outside process bodies', () => {
    expect(css).toMatch(
      /\n\.qf-thinking-block > \.thinking-header:not\(\.quickforge-process-thinking-header\) \{\s*color: color-mix\(in oklab, var\(--muted-foreground\) 88%, transparent\);\s*transition: color 160ms ease;\s*\}/,
    )
  })

  it('gives the native button full width so absolute hint views have flex space', () => {
    const headerRule = css.match(
      /\.quickforge-process-body \.qf-thinking-block > \.quickforge-process-thinking-header \{[^}]*\}/,
    )?.[0] ?? ''
    expect(headerRule).toMatch(/\bdisplay: flex;/)
    expect(headerRule).toMatch(/(?:^|[;{])\s*width: 100%;/)
    expect(headerRule).toContain('box-sizing: border-box;')
    expect(headerRule).toContain('gap: 0.5rem;')

    const hintRule = css.match(/\.quickforge-process-thinking-hint \{[^}]*\}/)?.[0] ?? ''
    expect(hintRule).toContain('flex: 1 1 auto;')
    expect(hintRule).toContain('min-width: 0;')
    expect(hintRule).toContain('overflow: hidden;')
    expect(hintRule).toContain('text-align: left;')
    expect(css).toMatch(
      /\.quickforge-process-thinking-hint \.quickforge-marquee-view \{\s*position: absolute;\s*inset: 0;/,
    )
  })

  it('aligns process thinking rows with tool rows on geometry, chevron visibility, hover states, and panel spacing', () => {
    const iconBoxRule = css.match(
      /\.quickforge-process-thinking-icon,\s*\.quickforge-process-thinking-chevron \{[^}]*\}/,
    )?.[0] ?? ''
    expect(iconBoxRule).toContain('width: 0.875rem;')
    expect(iconBoxRule).toContain('height: 0.875rem;')

    const iconSvgRule = css.match(
      /\.quickforge-process-thinking-icon svg,\s*\.quickforge-process-thinking-chevron svg \{[^}]*\}/,
    )?.[0] ?? ''
    expect(iconSvgRule).toContain('width: 0.875rem;')
    expect(iconSvgRule).toContain('height: 0.875rem;')

    const chevronRule = css.match(/\n\n\.quickforge-process-thinking-chevron \{[^}]*\}/)?.[0] ?? ''
    expect(chevronRule).toContain('margin-left: -0.25rem;')
    expect(chevronRule).toContain('opacity: 0.62;')
    expect(chevronRule).not.toContain('visibility: hidden;')

    const expandedChevronRule = css.match(/(?:^|\n)\.quickforge-process-thinking-chevron-expanded \{[^}]*\}/)?.[0] ?? ''
    expect(expandedChevronRule).toContain('transform: rotate(90deg);')
    expect(expandedChevronRule).toContain('opacity: 1;')

    expect(css).toContain('.quickforge-process-thinking-header:hover .quickforge-process-thinking-icon')
    expect(css).toContain(':is(.quickforge-local-tool, .quickforge-mcp-tool, .quickforge-default-tool) > .quickforge-tool-summary:hover')
    expect(css).toContain(':is(.quickforge-local-tool, .quickforge-mcp-tool, .quickforge-default-tool)[open] > .quickforge-tool-summary .quickforge-tool-chevron')
    expect(css).toContain('.quickforge-process-body .quickforge-tool-summary')
    expect(css).toContain('.quickforge-process-body .qf-tool-message .quickforge-tool-panel.mt-3')

    const workflowCardRule = css.match(/\.quickforge-workflow-card \{[^}]*\}/)?.[0] ?? ''
    expect(workflowCardRule).toContain('gap: 0.5rem;')
  })

  it('covers the adopted header wherever the decoration layer can place it', () => {
    expect(css).toMatch(
      /\.quickforge-process-body \.qf-thinking-block > \.quickforge-process-thinking-header \{\s*display: flex;/,
    )
    expect(renderToStaticMarkup(createElement(ThinkingBlock, { content: 'reasoning trace' }))).toMatch(
      /^<div class="qf-thinking-block thinking-block"><button type="button" class="thinking-header [^"]*"/,
    )
  })
})

describe('chat row font scale contract', () => {
  /** 取 selector 起始处到该规则闭合花括号的原文（这些规则的声明块内无嵌套花括号）。 */
  function declarationBlock(selector: string) {
    const start = css.indexOf(selector)
    if (start < 0) return ''
    const end = css.indexOf('}', start)
    return end < 0 ? '' : css.slice(start, end)
  }

  const MESSAGE_FONT_SCALE = 'font-size: calc(var(--quickforge-message-font-size, 14px) * 0.875)'

  it('keeps process summaries on the message font scale instead of the interface rem base', () => {
    for (const selector of [
      '.quickforge-process-summary {',
      '.quickforge-process-stage-summary {',
    ]) {
      const block = declarationBlock(selector)
      expect(block, selector).toContain(MESSAGE_FONT_SCALE)
      expect(block, selector).not.toContain('font-size: 0.875rem')
    }
  })

  it('keeps the adopted thinking row header on the message font scale', () => {
    const block = declarationBlock(
      '.quickforge-process-body .qf-thinking-block > .quickforge-process-thinking-header {',
    )
    expect(block).toContain(MESSAGE_FONT_SCALE)
    expect(block).not.toContain('font-size: 0.875rem')
  })

  it('covers the tool rows whose summary line carries the text-sm escape hatch', () => {
    const block = declarationBlock('.quickforge-local-tool > .quickforge-tool-summary,')
    expect(block).toContain('.qf-tool-message > .space-y-2 > .quickforge-default-tool > .quickforge-tool-summary')
    expect(block).not.toContain('.quickforge-tool-message')
    expect(block).toContain(MESSAGE_FONT_SCALE)

    const fallbackMarkup = renderToStaticMarkup(createElement(ToolMessage, {
      toolCall: { type: 'toolCall', id: 'call-fallback-scale', name: 'unknown_tool', arguments: {} },
    }))
    expect(fallbackMarkup).toContain('class="qf-tool-message ')
    expect(fallbackMarkup).toContain('quickforge-default-tool')
  })

  it('unifies tool row icons on the 0.875rem scale and keeps inline summaries and workflow cards aligned', () => {
    const toolIcons = declarationBlock('.quickforge-tool-type-icon,\n.quickforge-tool-status-icon {')
    expect(toolIcons).toContain('width: 0.875rem;')
    expect(toolIcons).toContain('height: 0.875rem;')
    expect(toolIcons).toContain('flex: 0 0 auto;')

    const chevron = declarationBlock('.quickforge-tool-chevron {')
    expect(chevron).toContain('width: 0.875rem;')
    expect(chevron).toContain('height: 0.875rem;')

    const commandSummary = declarationBlock('.quickforge-command-summary {')
    expect(commandSummary).not.toContain('vertical-align: bottom;')

    const fileSummary = declarationBlock('\n.quickforge-tool-file-summary {')
    expect(fileSummary).toContain('vertical-align: top;')

    const webkitMarker = declarationBlock('.quickforge-tool-summary::-webkit-details-marker {')
    expect(webkitMarker).toContain('display: none;')

    const workflowShell = declarationBlock('.quickforge-workflow-tool-shell {')
    expect(workflowShell).toContain('overflow: visible;')

    const workflowCard = declarationBlock('.quickforge-workflow-card {')
    expect(workflowCard).toContain('width: calc(100% + 0.625rem);')
    expect(workflowCard).toContain('max-width: calc(100% + 0.625rem);')

    const workflowPreparing = declarationBlock('.quickforge-workflow-preparing {')
    expect(workflowPreparing).toContain('min-height: 1.625rem;')
    expect(workflowPreparing).toContain('line-height: 1.5;')
  })

  it('locks the console to the chat column without horizontal-overflow shadows', () => {
    const column = declarationBlock('.qf-chat-panel > .qf-scroll-container > .max-w-3xl,')
    expect(column).toContain('min-width: 0;')
    expect(column).not.toContain('overflow-x: clip;')

    const chain = declarationBlock('.qf-chat-panel .qf-tool-message,')
    expect(chain).toContain('.qf-chat-panel .quickforge-local-tool > .mt-3')
    expect(chain).toContain('.qf-chat-panel .quickforge-tool-panel')
    expect(chain).toContain('min-width: 0;')
    expect(chain).toContain('max-width: 100%;')

    const block = declarationBlock('.qf-console-block {')
    expect(block).toContain('width: 100%;')
    expect(block).toContain('max-width: 100%;')
    expect(block).toContain('min-width: 0;')
    expect(block).toContain('overflow: hidden;')

    const scroll = declarationBlock('.qf-console-scroll {')
    expect(scroll).toContain('width: 0;')
    expect(scroll).toContain('min-width: 100%;')
    expect(scroll).toContain('max-width: 100%;')
    expect(scroll).toContain('overflow-x: auto;')
    expect(scroll).toContain('overflow-y: auto;')
    expect(scroll).toContain('-webkit-overflow-scrolling: touch;')
    expect(scroll).toContain('touch-action: pan-x pan-y;')
    expect(scroll).toContain('white-space: pre;')
    expect(scroll).not.toContain('mask-image')
    expect(scroll).not.toContain('pre-wrap')

    expect(declarationBlock('.qf-console-scroll[data-overflow-start="true"][data-overflow-end="true"] {')).toBe('')
    expect(declarationBlock('.qf-console-scroll[data-overflow-start="true"] {')).toBe('')
    expect(declarationBlock('.qf-console-scroll[data-overflow-end="true"] {')).toBe('')

    const summary = declarationBlock('.quickforge-local-tool,\n.quickforge-local-tool-shell,\n.quickforge-tool-summary {')
    expect(summary).toContain('max-width: 100%;')
    expect(summary).toContain('overflow: hidden;')

    const commandSummary = declarationBlock('.quickforge-command-summary {')
    expect(commandSummary).toContain('white-space: pre;')
    expect(commandSummary).not.toContain('text-overflow: ellipsis;')
    const commandRow = declarationBlock('.quickforge-tool-summary:has(.quickforge-command-summary) {')
    expect(commandRow).toContain('overflow-x: auto;')
    expect(commandRow).toContain('overflow-y: hidden;')
    expect(commandRow).toContain('-webkit-overflow-scrolling: touch;')
    expect(commandRow).toContain('touch-action: pan-x pan-y;')
  })

  it.each([
    '.qf-console-scroll',
    '.quickforge-diff-block',
    '.quickforge-process-body .qf-thinking-block > .qf-markdown-block',
    '.quickforge-bot-heartbeat-body',
    '.quickforge-bot-reflection-body',
    '.quickforge-todo-history-list--scrollable',
    '.quickforge-workflow-error-text',
  ])('keeps %s scrollable and chains vertical scrolling to the conversation at its edges', (selector) => {
    const block = declarationBlock(`${selector} {`)
    expect(block).toMatch(/overflow(?:-y)?: auto;/)
    expect(block).toContain('overscroll-behavior-x: contain;')
    expect(block).not.toMatch(/overscroll-behavior(?:-y)?:\s*(?:contain|none)/)
  })

  it('keeps the message scroller vertical-only and scrolls wide display math in place', () => {
    const scroller = declarationBlock('.qf-chat-panel > .qf-scroll-container {')
    expect(scroller).toContain('overscroll-behavior-y: contain;')
    expect(scroller).toContain('overflow-anchor: none;')
    expect(scroller).toContain('overflow-x: hidden;')
    expect(scroller).toContain('scrollbar-gutter: stable both-edges;')

    const katexScroll = declarationBlock('.quickforge-katex-scroll {')
    expect(katexScroll).toContain('overflow-x: auto;')
    expect(katexScroll).toContain('overflow-y: hidden;')
    expect(katexScroll).toContain('-webkit-overflow-scrolling: touch;')
    expect(katexScroll).toContain('scrollbar-width: none;')
    const katexScrollbar = declarationBlock('.quickforge-katex-scroll::-webkit-scrollbar {')
    expect(katexScrollbar).toContain('display: none;')

    const displayMath = renderToStaticMarkup(createElement(KatexMath, { latex: 'a+b', display: true }))
    expect(displayMath).toContain('class="quickforge-katex-scroll my-4"')
    const inlineMath = renderToStaticMarkup(createElement(KatexMath, { latex: 'a+b' }))
    expect(inlineMath).not.toContain('quickforge-katex-scroll')
  })
})

describe('process fold hierarchy contract', () => {
  it('indents stage children with a soft left guide line, keeping the top-level body flat', () => {
    const stageBodyRules = [...css.matchAll(/\n\.quickforge-process-stage-body \{[\s\S]*?\n\}/g)].map((match) => match[0])
    const indentRule = stageBodyRules.find((rule) => rule.includes('border-left')) ?? ''
    expect(indentRule).not.toBe('')
    expect(indentRule).toContain('border-left: 1px solid color-mix(in oklab, var(--border) 60%, transparent)')
    const indent = indentRule.match(/(?:padding|margin)-left: ([0-9.]+)rem/)
    expect(indent).not.toBeNull()
    expect(Number(indent?.[1])).toBeGreaterThan(0)
    const sharedRule = css.match(/\.quickforge-process-body,\s*\.quickforge-process-stage-body \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(sharedRule).not.toContain('padding-left')
    expect(sharedRule).not.toContain('border-left')
    expect(css).not.toMatch(/^\.quickforge-process-body \{[^}]*\b(?:padding|border)-left/m)
    expect(css).not.toMatch(/\.quickforge-process-step[^{]*\{[^}]*border-left/)
  })
})
