import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubagentRunPayload } from '../../src/lib/subagent-run-detail'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/tool-display-settings', () => ({ getCachedToolDisplaySettings: () => ({ toolDisplayMode: 'concise' }) }))

const folding = vi.hoisted(() => ({
  releaseProcessGroups: vi.fn(() => ({ groups: 0, restored: 0, dropped: 0 })),
  decorateProcessBlocks: vi.fn(),
}))
vi.mock('@/components/chat/panel-decoration/process-folding', () => folding)

vi.mock('@/components/chat/surface/MessageList', async () => {
  const { createElement: create } = await import('react')
  const { useAssistantStreaming } = await import('@/components/chat/surface/surface-context')
  return {
    MessageList: () => create('div', { 'data-probe-streaming': String(useAssistantStreaming()) }),
  }
})

import { SubagentTrace } from '../../src/components/workspace/SubagentRunDetailContent'
import { subagentTraceStructureSignature } from '../../src/components/workspace/subagent-trace-structure'

function payload(overrides: Partial<SubagentRunPayload> = {}): SubagentRunPayload {
  return {
    runId: 'run-main', canonicalToolCallId: 'run-main', name: 'explore', label: 'Explore', task: 'Read project',
    context: 'Keep focus', expectedOutput: 'Report findings', status: 'running', statusLabel: 'Running',
    allowedTools: ['run_command'], pendingToolCalls: ['cmd'], tools: [], traceMessages: [],
    input: '{"task":"Read project"}', details: '{"toolCalls":1}', output: '', errorMessage: '',
    detailed: false, fingerprint: 'initial', ...overrides,
  }
}

/** One assistant message whose only rendered part is a text chunk. */
function textTrace(text: string) {
  return [{ role: 'assistant', content: [{ type: 'text', text }], timestamp: 1, stopReason: 'stop' }]
}

/** The same assistant message with an extra tool-call part appended. */
function textAndToolTrace(text: string) {
  return [{
    role: 'assistant',
    content: [
      { type: 'text', text },
      { type: 'toolCall', id: 'cmd', name: 'run_command', arguments: { command: 'npm test' } },
    ],
    timestamp: 1,
    stopReason: 'toolUse',
  }]
}

type TraceInstance = {
  props: { payload: SubagentRunPayload }
  shouldComponentUpdate(nextProps: { payload: SubagentRunPayload }): boolean
  render(): unknown
}

type RenderedElement = {
  props: {
    value?: boolean
    children?: RenderedElement
    pendingToolCalls?: ReadonlySet<string>
    enableNativeProcessFolding?: boolean
    isStreaming?: boolean
    processScopeKey?: string
  }
}

/** 从 render() 结果里取 MessageList 元素的 props（div > Provider > MessageList）。 */
function traceMessageListProps(rendered: unknown): RenderedElement['props'] {
  const outer = rendered as RenderedElement
  const provider = outer.props.children as RenderedElement
  const messageList = provider.props.children as RenderedElement
  return messageList.props
}

function mountedTrace(value: SubagentRunPayload): TraceInstance {
  return new SubagentTrace({ payload: value }) as unknown as TraceInstance
}

beforeEach(() => {
  folding.releaseProcessGroups.mockClear()
  folding.decorateProcessBlocks.mockClear()
})

describe('subagent trace structure signature', () => {
  it('ignores content-only growth inside an already rendered part', () => {
    expect(subagentTraceStructureSignature(textTrace('Hello')))
      .toBe(subagentTraceStructureSignature(textTrace('Hello, longer answer')))
  })

  it('ignores chunks and rows the message list never renders', () => {
    const withBlankChunk = [{ role: 'assistant', content: [{ type: 'text', text: '   ' }, { type: 'text', text: 'Kept' }], timestamp: 1 }]
    const withEmptyChunk = [{ role: 'assistant', content: [{ type: 'text', text: '' }, { type: 'text', text: 'Kept' }], timestamp: 1 }]
    expect(subagentTraceStructureSignature(withBlankChunk))
      .toBe(subagentTraceStructureSignature(withEmptyChunk))

    const withLookupRows = [
      ...withBlankChunk,
      { role: 'toolResult', toolCallId: 'cmd', content: [{ type: 'text', text: 'log' }], timestamp: 2 },
      { role: 'artifact', action: 'create', filename: 'a.md', timestamp: '3' },
    ]
    expect(subagentTraceStructureSignature(withLookupRows))
      .toBe(subagentTraceStructureSignature(withBlankChunk))
  })

  it('changes when a rendered part or a message row changes', () => {
    const base = subagentTraceStructureSignature(textTrace('Hello'))
    expect(subagentTraceStructureSignature(textAndToolTrace('Hello'))).not.toBe(base)
    expect(subagentTraceStructureSignature([...textTrace('Hello'), ...textTrace('Second turn')])).not.toBe(base)
  })

  it('changes when a sliding window swaps same-shaped rows for new identities', () => {
    const windowed = (timestamp: number) => [
      { role: 'user', content: 'Question', timestamp },
      { role: 'assistant', content: [{ type: 'text', text: 'Answer' }], timestamp: timestamp + 1 },
    ]

    expect(subagentTraceStructureSignature(windowed(20)))
      .not.toBe(subagentTraceStructureSignature(windowed(10)))

    const grown = windowed(20).map((message) => (message.role === 'assistant'
      ? { ...message, content: [{ type: 'text', text: 'Answer, longer' }] }
      : message))
    expect(subagentTraceStructureSignature(grown)).toBe(subagentTraceStructureSignature(windowed(20)))
  })

  it('ignores a tool result arriving for an already rendered tool call', () => {
    const base = [
      { role: 'assistant', content: [{ type: 'toolCall', id: 'cmd', name: 'run_command', arguments: { command: 'npm test' } }], timestamp: 1, stopReason: 'toolUse' },
    ]
    const withResult = [
      ...base,
      { role: 'toolResult', toolCallId: 'cmd', content: [{ type: 'text', text: 'passed' }], timestamp: 2 },
    ]

    expect(subagentTraceStructureSignature(withResult)).toBe(subagentTraceStructureSignature(base))
  })
})

describe('SubagentTrace folding ownership', () => {
  it('delegates process folding natively to MessageList and never performs imperative DOM release/re-fold', () => {
    const running = mountedTrace(payload({ runId: 'run-42', status: 'running', traceMessages: textAndToolTrace('Tick 1') }))
    const runningProps = traceMessageListProps(running.render())
    expect(runningProps.enableNativeProcessFolding).toBe(true)
    expect(runningProps.isStreaming).toBe(true)
    expect(runningProps.processScopeKey).toBe('subagent:run-42')

    const done = mountedTrace(payload({ runId: 'run-42', status: 'done', traceMessages: textAndToolTrace('Tick 1') }))
    const doneProps = traceMessageListProps(done.render())
    expect(doneProps.enableNativeProcessFolding).toBe(true)
    expect(doneProps.isStreaming).toBe(false)
    expect(doneProps.processScopeKey).toBe('subagent:run-42')

    expect(folding.releaseProcessGroups).not.toHaveBeenCalled()
    expect(folding.decorateProcessBlocks).not.toHaveBeenCalled()
  })

  it('bails out of Inspector re-renders that carry the same payload snapshot', () => {
    const value = payload({ traceMessages: textTrace('Tick 1') })
    const instance = mountedTrace(value)

    expect(instance.shouldComponentUpdate({ payload: value })).toBe(false)
    expect(instance.shouldComponentUpdate({ payload: payload({ fingerprint: 'tick-2' }) })).toBe(true)
  })

  it('provides the streaming flag to the trace subtree instead of relying on the DOM', () => {
    const running = renderToStaticMarkup(createElement(SubagentTrace, { payload: payload({ status: 'running' }) }))
    expect(running).toContain('data-quickforge-subagent-streaming="true"')
    expect(running).toContain('data-probe-streaming="true"')

    const done = renderToStaticMarkup(createElement(SubagentTrace, { payload: payload({ status: 'done' }) }))
    expect(done).toContain('data-probe-streaming="false"')
  })

  it('reuses the pendingToolCalls Set identity while the pending ids are unchanged', () => {
    const instance = mountedTrace(payload({ traceMessages: textTrace('Tick 1') }))
    const first = traceMessageListProps(instance.render())
    expect(first.pendingToolCalls).toBeInstanceOf(Set)

    instance.props = { payload: payload({ fingerprint: 'tick-2', traceMessages: textTrace('Tick 2 longer') }) }
    const second = traceMessageListProps(instance.render())
    expect(second.pendingToolCalls).toBe(first.pendingToolCalls)

    instance.props = { payload: payload({ fingerprint: 'tick-3', pendingToolCalls: ['cmd', 'probe'] }) }
    const third = traceMessageListProps(instance.render())
    expect(third.pendingToolCalls).not.toBe(first.pendingToolCalls)
    expect([...(third.pendingToolCalls ?? [])]).toEqual(['cmd', 'probe'])
  })
})
