import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle } from './helpers/hook-lifecycle'

const language = vi.hoisted(() => ({ current: 'en' }))
const storage = vi.hoisted(() => ({
  customProviders: { getAll: vi.fn(), set: vi.fn(), delete: vi.fn() },
  providerKeys: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
}))
const confirmDialog = vi.hoisted(() => ({ alert: vi.fn(), confirm: vi.fn() }))
const fetchRoutes = vi.hoisted(() => ({} as Record<string, (body: unknown) => unknown>))

vi.mock('@/lib/i18n', () => ({ t: (key: string) => `${language.current}:${key}` }))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...(await import('./helpers/hook-lifecycle')).hookRuntime,
}))
vi.mock('@/storage', () => ({ getAppStorage: () => storage }))
vi.mock('@/lib/pi-chat', () => ({
  DEFAULT_CONNECTION: { name: 'QuickForge', baseUrl: 'http://127.0.0.1:8710/v1', modelId: 'model', contextWindow: 128000, maxTokens: 8192, supportsImages: false },
  normalizeModelForProvider: (model: unknown) => model,
}))
vi.mock('@/lib/model-list-cache', () => ({ clearModelListCache: vi.fn() }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/ui/confirm-dialog', () => ({
  showAlert: (...args: unknown[]) => confirmDialog.alert(...args),
  showConfirm: confirmDialog.confirm,
}))

import { CustomProvidersSettingsTab } from '../../src/components/settings/tabs/CustomProvidersSettingsTab'
import { ConnectionSection } from '../../src/components/settings/custom-providers/connection-section'
import { SettingsSelect } from '../../src/components/settings/SettingsSelect'
import { ModelListSection } from '../../src/components/settings/custom-providers/model-list-section'
import type { AnyModel } from '../../src/components/settings/custom-providers/shared'
import { ProviderListPane } from '../../src/components/settings/custom-providers/provider-list-pane'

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
function findByType(tree: TestNode[], type: unknown): ReactElement<Record<string, unknown>> {
  return tree.find((node) => node.type === type) as ReactElement<Record<string, unknown>>
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let lifecycle = new HookLifecycle()
afterEach(() => {
  lifecycle.unmount()
  lifecycle = new HookLifecycle()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  for (const key of Object.keys(fetchRoutes)) delete fetchRoutes[key]
})

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    const route = fetchRoutes[url]
    const body = init?.body ? JSON.parse(init.body) : {}
    return { ok: true, json: async () => (route ? route(body) : { ok: true }) }
  }))
}

const baseModel = (id: string) => ({
  id,
  name: `${id} (DeepSeek)`,
  api: 'openai-completions',
  provider: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 8192,
})

const fixture = () => ({
  id: 'p1',
  name: 'DeepSeek',
  type: 'openai-completions',
  baseUrl: 'https://api.deepseek.com/v1',
  models: [baseModel('deepseek-chat'), baseModel('deepseek-reasoner')],
})

type TabProps = { customProvider?: string; active?: boolean }
function renderTab(props: TabProps = {}) {
  return nodes(lifecycle.render(() => CustomProvidersSettingsTab(props)))
}
/** 挂载 + 等异步 loadProviders 完成 + 读取加载后的树。 */
async function loadTab(props: TabProps = {}) {
  renderTab(props)
  await flush()
  return renderTab(props)
}
function renderChild(factory: () => unknown) {
  return nodes(lifecycle.render(factory))
}

describe('custom providers layered settings tab', () => {
  it('selects the deep-linked provider and wires all three layers', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('sk-live')
    stubFetch()
    const tree = await loadTab({ customProvider: 'DeepSeek' })

    const list = findByType(tree, ProviderListPane)
    expect(list.props.providers).toHaveLength(1)
    expect(list.props.selectedId).toBe('p1')
    expect(list.props.keyConfigured).toMatchObject({ p1: true })

    const connection = findByType(tree, ConnectionSection)
    expect(connection.props.provider).toMatchObject({ id: 'p1', name: 'DeepSeek' })
    expect(connection.props.isDraft).toBe(false)
    expect(connection.props.keyConfigured).toBe(true)

    const models = findByType(tree, ModelListSection)
    expect(models.props.provider.models).toHaveLength(2)
    expect(models.props.canDiscover).toBe(true)
  })

  it('restores the last visited provider on open and persists selection', async () => {
    const second = { ...fixture(), id: 'p2', name: 'LiteLLM', models: [baseModel('claude-sonnet')] }
    storage.customProviders.getAll.mockResolvedValue([fixture(), second])
    storage.providerKeys.get.mockResolvedValue('')
    const store: Record<string, string> = {}
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => { store[key] = value },
      removeItem: (key: string) => { delete store[key] },
    })
    stubFetch()
    const key = 'quickforge:custom-providers:last-selected:v1'

    store[key] = JSON.stringify({ id: 'p2', name: 'LiteLLM' })
    let tree = await loadTab()
    expect(findByType(tree, ProviderListPane).props.selectedId).toBe('p2')

    // 手动切换 → 写入记忆
    ;(findByType(tree, ProviderListPane).props.onSelect as (id: string) => void)('p1')
    expect(JSON.parse(store[key])).toMatchObject({ id: 'p1', name: 'DeepSeek' })

    store[key] = JSON.stringify({ id: 'gone', name: 'LiteLLM' })
    lifecycle.unmount()
    lifecycle = new HookLifecycle()
    tree = await loadTab()
    expect(findByType(tree, ProviderListPane).props.selectedId).toBe('p2')

    // 草稿选中不覆盖记忆
    ;(findByType(tree, ProviderListPane).props.onAddPreset as (preset: string) => void)('openai')
    expect(JSON.parse(store[key]).id).toBe('p2')
  })

  it('saving the connection layer rewrites the provider and migrates the key on rename', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('sk-old')
    stubFetch()
    let tree = await loadTab({ customProvider: 'DeepSeek' })
    const connection = findByType(tree, ConnectionSection)
    const ok = await (connection.props.onSaveConnection as (draft: unknown, apiKey: string) => Promise<boolean>)(
      {
        name: 'DeepSeek 2',
        baseUrl: 'https://api.deepseek.com/v1',
        protocol: 'openai-completions',
        headerRows: [{ key: 'X-Title', value: 'QuickForge' }],
      },
      '',
    )
    expect(ok).toBe(true)

    expect(storage.customProviders.set).toHaveBeenCalledTimes(1)
    const saved = storage.customProviders.set.mock.calls[0][0]
    expect(saved).toMatchObject({ id: 'p1', name: 'DeepSeek 2', type: 'openai-completions' })
    expect(saved.models).toHaveLength(2)
    expect(saved.models[0]).toMatchObject({ id: 'deepseek-chat', provider: 'DeepSeek 2', headers: { 'X-Title': 'QuickForge' } })
    expect(storage.providerKeys.delete).toHaveBeenCalledWith('DeepSeek')
    expect(storage.providerKeys.set).toHaveBeenCalledWith('DeepSeek 2', 'sk-old')

    tree = renderTab({ customProvider: 'DeepSeek' })
    expect(findByType(tree, ConnectionSection).props.provider.name).toBe('DeepSeek 2')
  })

  it('saving the key only touches key storage and the apiKey mirror', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('')
    stubFetch()
    const tree = await loadTab({ customProvider: 'DeepSeek' })
    const connection = findByType(tree, ConnectionSection)
    const ok = await (connection.props.onSaveKey as (value: string) => Promise<boolean>)('sk-new')
    expect(ok).toBe(true)

    expect(storage.providerKeys.set).toHaveBeenCalledWith('DeepSeek', 'sk-new')
    expect(storage.customProviders.set).toHaveBeenCalledTimes(1)
    expect(storage.customProviders.set.mock.calls[0][0]).toMatchObject({ id: 'p1', apiKey: 'sk-new' })

    await (findByType(renderTab({ customProvider: 'DeepSeek' }), ConnectionSection).props.onSaveKey as (value: string) => Promise<boolean>)('')
    expect(storage.providerKeys.delete).toHaveBeenCalledWith('DeepSeek')
    expect(storage.customProviders.set.mock.calls[1][0].apiKey).toBeUndefined()
  })

  it('toggling model visibility writes the provider immediately', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('')
    stubFetch()
    const tree = await loadTab({ customProvider: 'DeepSeek' })
    ;(findByType(tree, ModelListSection).props.onToggleVisible as (index: number) => void)(0)
    await flush()

    expect(storage.customProviders.set).toHaveBeenCalledTimes(1)
    const saved = storage.customProviders.set.mock.calls[0][0]
    expect(saved.models[0].quickforgeHidden).toBe(true)
    expect(saved.models[1].quickforgeHidden).toBeUndefined()
  })

  it('saving a model row validates duplicates before writing', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('')
    stubFetch()
    const tree = await loadTab({ customProvider: 'DeepSeek' })
    const models = findByType(tree, ModelListSection)
    const draft = {
      modelId: 'deepseek-reasoner',
      contextWindow: 128000,
      maxTokens: 8192,
      reasoning: false,
      supportsImages: false,
      visibleInSelectors: true,
    }
    const ok = await (models.props.onSaveModel as (index: number | 'new', draft: unknown) => Promise<boolean>)(0, draft)
    expect(ok).toBe(false)
    expect(confirmDialog.alert).toHaveBeenCalledWith('en:duplicateModelId')
    expect(storage.customProviders.set).not.toHaveBeenCalled()
  })

  it('fetching models merges fresh server ids into the model list', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('')
    fetchRoutes['/api/models/provider-discover'] = () => ({ ok: true, models: ['deepseek-chat', 'deepseek-v4'] })
    stubFetch()
    let tree = await loadTab({ customProvider: 'DeepSeek' })
    ;(findByType(tree, ModelListSection).props.onDiscover as () => void)()
    await flush()

    expect(storage.customProviders.set).toHaveBeenCalledTimes(1)
    const saved = storage.customProviders.set.mock.calls[0][0]
    expect(saved.models.map((model: { id: string }) => model.id)).toEqual(['deepseek-chat', 'deepseek-reasoner', 'deepseek-v4'])
    tree = renderTab({ customProvider: 'DeepSeek' })
    expect(findByType(tree, ModelListSection).props.notice).toBe('en:fetchedModels')
  })

  it('adding via preset creates a draft that persists through the connection layer', async () => {
    storage.customProviders.getAll.mockResolvedValue([])
    storage.providerKeys.get.mockResolvedValue('')
    stubFetch()
    let tree = await loadTab()
    ;(findByType(tree, ProviderListPane).props.onAddPreset as (key: string) => void)('openai')
    tree = renderTab()

    const connection = findByType(tree, ConnectionSection)
    expect(connection.props.isDraft).toBe(true)
    expect(connection.props.provider).toMatchObject({ name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' })
    expect(connection.props.provider.models[0].id).toBe('gpt-4o')
    expect(findByType(tree, ModelListSection).props.canDiscover).toBe(false)

    const ok = await (connection.props.onSaveConnection as (draft: unknown, apiKey: string) => Promise<boolean>)(
      { name: 'OpenAI Prod', baseUrl: 'https://api.openai.com/v1', protocol: 'openai-completions', headerRows: [] },
      'sk-openai',
    )
    expect(ok).toBe(true)

    expect(storage.customProviders.set).toHaveBeenCalledTimes(1)
    const saved = storage.customProviders.set.mock.calls[0][0]
    expect(saved.id).not.toBe('draft')
    expect(saved).toMatchObject({ name: 'OpenAI Prod', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-openai' })
    expect(saved.models[0].id).toBe('gpt-4o')
    expect(storage.providerKeys.set).toHaveBeenCalledWith('OpenAI Prod', 'sk-openai')

    tree = renderTab()
    expect(findByType(tree, ConnectionSection).props.isDraft).toBe(false)
    expect(findByType(tree, ProviderListPane).props.draftProvider).toBeNull()
  })

  it('discarding a draft provider requires confirmation', async () => {
    storage.customProviders.getAll.mockResolvedValue([])
    storage.providerKeys.get.mockResolvedValue('')
    confirmDialog.confirm.mockResolvedValue(false)
    stubFetch()
    let tree = await loadTab()
    ;(findByType(tree, ProviderListPane).props.onAddPreset as (key: string) => void)('openai')
    tree = renderTab()
    const draft = findByType(tree, ProviderListPane).props.draftProvider
    expect(draft).not.toBeNull()

    await (findByType(tree, ProviderListPane).props.onDelete as (provider: unknown) => Promise<void>)(draft)
    expect(confirmDialog.confirm).toHaveBeenCalledOnce()
    expect(confirmDialog.confirm.mock.calls[0][0]).toMatchObject({ variant: 'destructive' })
    tree = renderTab()
    expect(findByType(tree, ProviderListPane).props.draftProvider).not.toBeNull()

    confirmDialog.confirm.mockResolvedValue(true)
    await (findByType(tree, ProviderListPane).props.onDelete as (provider: unknown) => Promise<void>)(draft)
    tree = renderTab()
    expect(findByType(tree, ProviderListPane).props.draftProvider).toBeNull()
    expect(findByType(tree, ProviderListPane).props.selectedId).toBeNull()
  })

  it('deleting a provider confirms then removes provider and key', async () => {
    confirmDialog.confirm.mockResolvedValue(true)
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('')
    stubFetch()
    let tree = await loadTab({ customProvider: 'DeepSeek' })
    await (findByType(tree, ProviderListPane).props.onDelete as (provider: unknown) => Promise<void>)(fixture())
    await flush()
    expect(confirmDialog.confirm).toHaveBeenCalledOnce()
    expect(storage.customProviders.delete).toHaveBeenCalledWith('p1')
    expect(storage.providerKeys.delete).toHaveBeenCalledWith('DeepSeek')
    tree = renderTab({ customProvider: 'DeepSeek' })
    expect(findByType(tree, ProviderListPane).props.selectedId).toBeNull()
  })

  it('batch-updates model visibility atomically in CustomProvidersSettingsTab', async () => {
    storage.customProviders.getAll.mockResolvedValue([fixture()])
    storage.providerKeys.get.mockResolvedValue('sk-live')
    stubFetch()
    const tree = await loadTab({ customProvider: 'DeepSeek' })
    const batchFn = findByType(tree, ModelListSection).props.onBatchSetVisible as (indices: number[], visible: boolean) => void
    batchFn([0, 1], false)
    await flush()

    expect(storage.customProviders.set).toHaveBeenCalledTimes(1)
    const saved = storage.customProviders.set.mock.calls[0][0]
    expect(saved.models.map((m: AnyModel) => m.quickforgeHidden)).toEqual([true, true])
  })
})

describe('custom providers connection section (child render)', () => {
  const sectionProps = () => ({
    provider: fixture(),
    isDraft: false,
    keyConfigured: true,
    onRevealKey: vi.fn(async () => 'sk-stored'),
    onSaveConnection: vi.fn(async () => true),
    onSaveKey: vi.fn(async () => true),
  })

  function expandConnection(props: ReturnType<typeof sectionProps>) {
    let tree = renderChild(() => ConnectionSection(props))
    const toggle = tree.find((node) => node.type === 'button' && text(node).includes('en:editConnection'))
    if (toggle) {
      click(toggle)
      tree = renderChild(() => ConnectionSection(props))
    }
    return tree
  }

  it('starts collapsed as a summary when configured, and expands on toggle or expandSignal', () => {
    const props = sectionProps()
    let tree = renderChild(() => ConnectionSection(props))
    expect(tree.some((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')).toBe(false)
    expect(text(tree)).toContain('en:keyConfigured')
    expect(text(tree)).toContain('en:editConnection')

    tree = renderChild(() => ConnectionSection({ ...props, expandSignal: 1 }))
    expect(tree.some((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')).toBe(true)
  })

  it('auto-expands when key is not configured', () => {
    const props = { ...sectionProps(), keyConfigured: false }
    const tree = renderChild(() => ConnectionSection(props))
    expect(tree.some((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')).toBe(true)
  })

  it('reveals the stored key on demand without marking the connection dirty', async () => {
    const props = sectionProps()
    let tree = expandConnection(props)
    const eye = () => tree.find((node) => node.type === 'button' && node.props['aria-label'] === 'en:showApiKey')!

    let keyInput = tree.find((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')!
    expect(keyInput.props.value).toBe('')
    expect(keyInput.props.placeholder).toBe('en:storedKeyHiddenHint')

    click(eye())
    await flush()
    tree = renderChild(() => ConnectionSection(props))

    expect(props.onRevealKey).toHaveBeenCalledTimes(1)
    keyInput = tree.find((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')!
    expect(keyInput.props.value).toBe('sk-stored')
    expect(keyInput.props.type).toBe('text')
    expect(text(tree)).not.toContain('en:connectionDirty')

    click(tree.find((node) => node.type === 'button' && node.props['aria-label'] === 'en:hideApiKey')!)
    await flush()
    tree = renderChild(() => ConnectionSection(props))
    expect(props.onRevealKey).toHaveBeenCalledTimes(1)
  })

  it('keeps password managers away, requires inline confirmation to clear key, and saves typed key', () => {
    const props = sectionProps()
    let tree = expandConnection(props)
    const formatSelect = findByType(tree, SettingsSelect)
    expect(formatSelect.props.value).toBe('openai-completions')
    expect(formatSelect.props.options).toEqual([
      { value: 'openai-completions', label: 'en:apiFormatChatCompletions' },
      { value: 'anthropic-messages', label: 'en:apiFormatAnthropicMessages' },
    ])
    expect(text(tree)).toContain('en:keyConfigured')
    expect(text(tree)).toContain('en:clearKey')
    const keyInput = tree.find((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')!
    expect(keyInput.props.autoComplete).toBe('new-password')
    expect(keyInput.props.type).toBe('password')

    // 首次点击进入行内确认态，不立即清除
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:clearKey')!)
    expect(props.onSaveKey).not.toHaveBeenCalled()
    tree = renderChild(() => ConnectionSection(props))
    expect(text(tree)).toContain('en:confirmClearKey')

    // 再次点击才执行清除
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:confirmClearKey')!)
    expect(props.onSaveKey).toHaveBeenCalledWith('')

    change(keyInput, 'sk-new')
    tree = renderChild(() => ConnectionSection(props))
    expect(text(tree)).toContain('en:connectionDirty')
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:saveConnection')!)
    const [, apiKey] = props.onSaveConnection.mock.calls[0]
    expect(apiKey).toBe('sk-new')
  })

  it('tracks connection edits as dirty and saves the whole connection draft', async () => {
    const props = sectionProps()
    let tree = expandConnection(props)
    expect(text(tree)).not.toContain('en:connectionDirty')

    change(tree.find((node) => node.type === 'input' && node.props.value === 'DeepSeek')!, 'DeepSeek 2')
    tree = renderChild(() => ConnectionSection(props))
    expect(text(tree)).toContain('en:connectionDirty')

    click(tree.find((node) => node.type === 'button' && text(node) === 'en:saveConnection')!)
    expect(props.onSaveConnection).toHaveBeenCalledTimes(1)
    const [draft, apiKey] = props.onSaveConnection.mock.calls[0]
    expect(draft).toMatchObject({ name: 'DeepSeek 2', baseUrl: 'https://api.deepseek.com/v1' })
    expect(apiKey).toBe('')

    await flush()
    tree = renderChild(() => ConnectionSection(props))
    expect(text(tree)).not.toContain('en:connectionDirty')
  })

  it('draft providers show the key field inline and label the section hint accordingly', () => {
    const props = { ...sectionProps(), isDraft: true, keyConfigured: false }
    const tree = renderChild(() => ConnectionSection(props))
    expect(tree.some((node) => node.type === 'input' && node.props.name === 'qf-provider-api-key')).toBe(true)
    expect(text(tree)).toContain('en:keySavedWithConnection')
    expect(text(tree)).toContain('en:keyNotConfigured')
    expect(text(tree)).toContain('en:saveConnection')
    expect(text(tree)).not.toContain('en:discard')
  })
})

describe('custom providers list pane (child render)', () => {
  const paneProps = () => ({
    providers: [fixture()],
    draftProvider: null,
    selectedId: 'p1',
    keyConfigured: { p1: false },
    loading: false,
    onSelect: vi.fn(),
    onAddPreset: vi.fn(),
    onDelete: vi.fn(),
  })

  it('passes key status into rows and opens the preset picker', () => {
    const props = paneProps()
    let tree = renderChild(() => ProviderListPane(props))
    expect(text(tree)).toContain('en:providersListTitle')
    expect(tree.some((node) => node.props?.keyConfigured === false)).toBe(true)

    click(tree.find((node) => node.type === 'button' && text(node) === 'en:addProvider')!)
    tree = renderChild(() => ProviderListPane(props))
    expect(text(tree)).toContain('en:presetGroupQuick')
    expect(text(tree)).toContain('en:presetGroupCustom')
    click(tree.find((node) => node.type === 'button' && text(node).startsWith('en:presetOpenai'))!)
    expect(props.onAddPreset).toHaveBeenCalledWith('openai')
  })
})
