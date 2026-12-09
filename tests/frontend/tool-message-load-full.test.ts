import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

vi.mock('react', async (importOriginal) => {
  const original = await importOriginal<typeof import('react')>()
  const { hookRuntime } = await import('./helpers/hook-lifecycle')
  return { ...original, ...hookRuntime, useLayoutEffect: hookRuntime.useEffect }
})

import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { registerToolRenderer, type ToolRenderer } from '../../src/lib/tool-renderer-registry'
import { toolDetailsOpenMemory } from '../../src/lib/tool-renderers/shared'
import { LocalWorkspaceToolRenderer } from '../../src/lib/tool-renderers/local-workspace-tool-renderer'
import { LoadFullOutputButton, ToolMessage } from '../../src/components/chat/surface/ToolMessage'
import { flushPromises, HookLifecycle } from './helpers/hook-lifecycle'

type TestNode = ReactElement<Record<string, unknown> & { children?: unknown }>

function nodes(tree: unknown): TestNode[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  const node = tree as TestNode
  return [node, ...nodes(node.props.children), ...nodes(node.props.summary)]
}
function textOf(tree: unknown): string {
  return nodes(tree).flatMap((node) => {
    const children = node.props.children
    return Array.isArray(children) ? children.filter((child): child is string => typeof child === 'string')
      : typeof children === 'string' ? [children] : []
  }).join('')
}
/** 卡片树上「加载完整输出」的元素（组件还没展开，由 mount 在同一 lifecycle 里渲染）。 */
function loadButton(tree: unknown) {
  return nodes(tree).find((node) => node.type === LoadFullOutputButton)
}
const click = (button: TestNode) => button.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() })

const RenderToolMessage = (ToolMessage as unknown as { type: typeof ToolMessage }).type

const URL_A = '/api/sessions/s-a/messages/1/tool-result?case=on-demand'
const URL_B = '/api/sessions/s-b/messages/1/tool-result?case=retry'
const URL_C = '/api/sessions/s-c/messages/1/tool-result?case=late'
const URL_D = '/api/sessions/s-d/messages/1/tool-result?case=exhausted'
const URL_F = '/api/sessions/s-f/messages/1/tool-result?case=summary'

function truncatedResult(url: string, head: string) {
  return {
    role: 'toolResult', toolCallId: 'call-x', toolName: 'run_command', isError: false, timestamp: 1,
    content: [{ type: 'text', text: head, truncated: true, originalLength: 150660, fullTextUrl: url } as never],
  } as never
}

const echoRenderer: ToolRenderer = {
  render: (_params, result) => ({
    isCustom: true,
    content: { type: 'span', props: { className: 'echo', children: `ECHO:${(result?.content as Array<{ text?: string }> | undefined)?.[0]?.text ?? ''}` } } as never,
  }),
}

describe('tool card: truncated output is loaded on demand', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    applyAppLanguageFromSnapshot('en')
    toolDetailsOpenMemory.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    registerToolRenderer('run_command', echoRenderer)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    toolDetailsOpenMemory.clear()
  })

  /**
   * 挂载一张卡。卡片树上的按钮是一个尚未展开的元素，所以每次渲染都在
   * **同一个** lifecycle 里把卡片和按钮一起渲染：按钮的 hook 槽位在两次
   * 渲染之间保持稳定，它的「加载中 / 失败」状态才留得住。
   */
  function mount(
    result: never,
    tool: { toolName: string; params: Record<string, unknown> } = { toolName: 'run_command', params: { command: 'npm test' } },
  ) {
    const lifecycle = new HookLifecycle()
    const props = { toolCall: { type: 'toolCall', id: 'call-x', name: tool.toolName, arguments: tool.params }, result }
    let tree!: TestNode
    let button!: TestNode
    const render = () => lifecycle.render(() => {
      tree = RenderToolMessage(props) as unknown as TestNode
      const element = loadButton(tree)
      if (element) button = (LoadFullOutputButton as unknown as (props: unknown) => TestNode)(element.props)
      return tree
    })
    render()
    return {
      tree: () => tree,
      button: () => button,
      click: () => { click(button); render() },
      rerender: render,
    }
  }

  it('shows only the head until the user clicks; nothing is fetched on mount', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ text: 'FULL_BODY_A' }) })
    const box = mount(truncatedResult(URL_A, 'first 4k of output…\n\n…[输出过长，已截断]'))

    await flushPromises()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(textOf(box.tree())).toContain('first 4k of output')
    expect(textOf(box.tree())).not.toContain('FULL_BODY_A')
    expect(loadButton(box.tree())).toBeDefined()

    box.click()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(URL_A)
    expect(box.button().props.disabled).toBe(true)

    await flushPromises()
    box.rerender()
    expect(textOf(box.tree())).toContain('ECHO:FULL_BODY_A')
    expect(textOf(box.tree())).not.toContain('first 4k of output')
    expect(loadButton(box.tree())).toBeUndefined()
  })

  it('keeps the head and offers a retry that really fetches again', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => null })
    const box = mount(truncatedResult(URL_B, 'HEAD_B'))
    box.click()
    await flushPromises()
    box.rerender()

    expect(textOf(box.tree())).toContain('HEAD_B')
    expect(textOf(box.tree())).not.toContain('ECHO:undefined')
    expect(textOf(box.button())).toContain('Retry')

    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ text: 'FULL_BODY_B' }) })
    box.click()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await flushPromises()
    box.rerender()
    expect(textOf(box.tree())).toContain('ECHO:FULL_BODY_B')
  })

  it('drops a response that arrives after the button unmounted', async () => {
    let resolveFetch!: (value: unknown) => void
    fetchMock.mockReturnValue(new Promise((resolve) => { resolveFetch = resolve }))

    const lifecycle = new HookLifecycle()
    const onLoaded = vi.fn()
    let tree!: TestNode
    lifecycle.render(() => { tree = LoadFullOutputButton({ url: URL_C, onLoaded }) as unknown as TestNode; return tree })
    click(tree)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    lifecycle.unmount()

    resolveFetch({ ok: true, json: async () => ({ text: 'LATE_BODY' }) })
    await flushPromises()
    expect(onLoaded).not.toHaveBeenCalled()
  })

  it('stops offering a retry after several failures instead of letting the user click forever', async () => {    // 按钮写着「重试」，但服务端要是真坏了，无限点下去是把排查成本转嫁给用户。
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => null })
    const box = mount(truncatedResult(URL_D, 'HEAD_D'))

    box.click()
    await flushPromises()
    box.rerender()
    expect(textOf(box.button())).toContain('Retry')
    expect(box.button().props.disabled).toBe(false)

    box.click()
    await flushPromises()
    box.rerender()
    expect(textOf(box.button())).toContain('Retry')

    box.click()
    await flushPromises()
    box.rerender()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(box.button().props['data-load-full-state']).toBe('exhausted')
    expect(box.button().props.disabled).toBe(true)
    expect(textOf(box.button())).not.toContain('Retry')
    expect(textOf(box.tree())).toContain('HEAD_D')
  })

  it('does not change the summary line when the full text replaces the head', async () => {
    registerToolRenderer('grep_files', new LocalWorkspaceToolRenderer('grep_files', 'searchFiles'))
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ text: 'FULL\nBODY\n……' }) })
    const result = {
      role: 'toolResult', toolCallId: 'call-x', toolName: 'grep_files', isError: false, timestamp: 1,
      content: [{ type: 'text', text: 'HEAD_F', truncated: true, fullTextUrl: URL_F } as never],
      details: { query: 'needle-in-details', path: 'src', matchCount: 7 },
    } as never
    const box = mount(result, { toolName: 'grep_files', params: { path: 'src' } })
    const summaryText = () => textOf(nodes(box.tree()).find((node) => String(node.props.className ?? '').includes('quickforge-tool-summary')))
    const before = summaryText()
    expect(before).toContain('needle-in-details')

    box.click()
    await flushPromises()
    box.rerender()

    expect(summaryText()).toBe(before)
    expect(loadButton(box.tree())).toBeUndefined()
    expect(textOf(box.tree())).not.toContain('HEAD_F')
  })
})
