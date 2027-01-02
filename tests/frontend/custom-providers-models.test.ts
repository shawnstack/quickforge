import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle } from './helpers/hook-lifecycle'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => `en:${key}` }))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...(await import('./helpers/hook-lifecycle')).hookRuntime,
}))
vi.mock('@/lib/pi-chat', () => ({
  DEFAULT_CONNECTION: { name: 'QuickForge', baseUrl: 'http://127.0.0.1:8710/v1', modelId: 'model', contextWindow: 128000, maxTokens: 8192, supportsImages: false },
  normalizeModelForProvider: (model: unknown) => model,
}))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))

import { ModelListSection, ModelRow, type ModelTestOutcome } from '../../src/components/settings/custom-providers/model-list-section'
import { formatTokenCount, stripUrlProtocol, type AnyModel } from '../../src/components/settings/custom-providers/shared'

type TestNode = ReactElement<Record<string, unknown> & { children?: unknown }>
function nodes(tree: unknown): TestNode[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  const node = tree as TestNode
  return [node, ...nodes(node.props.children)]
}
function text(tree: unknown): string {
  if (typeof tree === 'string') return tree
  if (Array.isArray(tree)) return tree.map(text).join('')
  return tree && typeof tree === 'object' && 'props' in tree ? text((tree as TestNode).props.children) : ''
}
function click(node: TestNode) { (node.props.onClick as () => void)() }
function change(node: TestNode, value: string) {
  ;(node.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value } })
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const baseModel = (id: string) => ({
  id,
  name: `${id} (DeepSeek)`,
  api: 'openai-completions' as const,
  provider: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com/v1',
  reasoning: false,
  input: ['text'] as ('text' | 'image')[],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 8192,
})

let lifecycle = new HookLifecycle()
afterEach(() => {
  lifecycle.unmount()
  lifecycle = new HookLifecycle()
  vi.clearAllMocks()
})

function renderChild(factory: () => unknown) {
  return nodes(lifecycle.render(factory))
}

describe('custom providers model list, row race guard & formatting', () => {
  const rowProps = () => ({
    model: baseModel('deepseek-chat') as unknown as AnyModel,
    index: 0,
    canDelete: true,
    onSave: vi.fn(async () => true),
    onRemove: vi.fn(),
    onToggleVisible: vi.fn(),
    onTest: vi.fn(async () => ({ ok: true })),
    onQuickTest: vi.fn(async () => ({ ok: true }) as ModelTestOutcome),
    onRequestEditConnection: vi.fn(),
  })

  it('runs a one-click connectivity test from the row icon and shows inline feedback banner', async () => {
    const props = rowProps()
    props.onQuickTest.mockResolvedValueOnce({ ok: false, error: 'ECONNREFUSED' })
    let tree = renderChild(() => ModelRow(props))
    click(tree.find((node) => node.type === 'button' && node.props['aria-label'] === 'en:testThisModel')!)
    expect(props.onQuickTest).toHaveBeenCalledWith(0)
    await flush()
    tree = renderChild(() => ModelRow(props))
    expect(tree.find((node) => node.props?.title === 'ECONNREFUSED')).toBeTruthy()
    expect(text(tree)).toContain('ECONNREFUSED')
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:configureConnection')!)
    expect(props.onRequestEditConnection).toHaveBeenCalledTimes(1)

    props.onQuickTest.mockResolvedValueOnce({ ok: true, durationMs: 320 })
    tree = renderChild(() => ModelRow(props))
    click(tree.find((node) => node.type === 'button' && node.props['aria-label'] === 'en:testThisModel')!)
    await flush()
    tree = renderChild(() => ModelRow(props))
    expect(tree.find((node) => node.props?.title === 'en:connectionOk')).toBeTruthy()
  })

  it('ignores stale quick-test responses arriving out of order', async () => {
    const props = rowProps()
    let resolveFirst!: (outcome: ModelTestOutcome) => void
    let resolveSecond!: (outcome: ModelTestOutcome) => void
    props.onQuickTest
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))

    let tree = renderChild(() => ModelRow(props))
    const testBtn = () => tree.find((node) => node.type === 'button' && node.props['aria-label'] === 'en:testThisModel')!
    click(testBtn())
    tree = renderChild(() => ModelRow(props))
    click(testBtn())

    // 第二次请求先返回成功
    resolveSecond({ ok: true, durationMs: 180 })
    await flush()
    tree = renderChild(() => ModelRow(props))
    expect(tree.find((node) => node.props?.title === 'en:connectionOk')).toBeTruthy()

    // 第一次旧请求后返回失败，不得覆盖已成功的新状态
    resolveFirst({ ok: false, error: 'STALE_ERROR' })
    await flush()
    tree = renderChild(() => ModelRow(props))
    expect(tree.find((node) => node.props?.title === 'en:connectionOk')).toBeTruthy()
    expect(text(tree)).not.toContain('STALE_ERROR')
  })

  it('filters models by search and visibility, and runs batch visibility updates with original indices', () => {
    const provider = {
      id: 'p1',
      name: 'DeepSeek',
      type: 'openai-completions' as const,
      baseUrl: 'https://api.deepseek.com/v1',
      models: [
        baseModel('deepseek-chat'),
        { ...baseModel('deepseek-reasoner'), quickforgeHidden: true },
        baseModel('gpt-4.1'),
      ],
    }
    const onBatchSetVisible = vi.fn()
    const listProps = {
      provider,
      notice: '',
      discovering: false,
      canDiscover: false,
      onSaveModel: vi.fn(async () => true),
      onRemoveModel: vi.fn(),
      onToggleVisible: vi.fn(),
      onBatchSetVisible,
      onTestModel: vi.fn(async () => ({ ok: true })),
      onQuickTest: vi.fn(async () => ({ ok: true })),
      onDiscover: vi.fn(),
    }

    let tree = renderChild(() => ModelListSection(listProps))
    // 草稿态下「从服务器拉取」按钮保留但置灰禁用
    const fetchBtn = tree.find((node) => node.type === 'button' && text(node).includes('en:fetchModels'))!
    expect(fetchBtn.props.disabled).toBe(true)

    // 搜索过滤到 deepseek（原索引 0 和 1）
    const searchInput = tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchModelsPlaceholder')!
    change(searchInput, 'deepseek')
    tree = renderChild(() => ModelListSection(listProps))
    const rows = tree.filter((node) => node.type === ModelRow)
    expect(rows.map((node) => (node.props.model as AnyModel).id)).toEqual(['deepseek-chat', 'deepseek-reasoner'])

    // 点击「全隐」仅作用于当前筛选的原始索引 [0, 1]
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:hideAllModels')!)
    expect(onBatchSetVisible).toHaveBeenCalledWith([0, 1], false)

    // 切换到「已隐藏」分段，仅显示索引 1
    click(tree.find((node) => node.type === 'button' && node.props.role === 'tab' && text(node).includes('en:filterHiddenModels'))!)
    tree = renderChild(() => ModelListSection(listProps))
    expect(tree.filter((node) => node.type === ModelRow).map((node) => node.props.index)).toEqual([1])
  })

  it('formats token counts and strips URL protocol cleanly', () => {
    expect(formatTokenCount(200000)).toBe('200K')
    expect(formatTokenCount(1047576)).toBe('1.0M')
    expect(formatTokenCount(1000000)).toBe('1M')
    expect(formatTokenCount(512)).toBe('512')
    expect(stripUrlProtocol('https://api.deepseek.com/v1/')).toBe('api.deepseek.com/v1')
    expect(stripUrlProtocol('http://localhost:4000/v1')).toBe('localhost:4000/v1')
  })
})
