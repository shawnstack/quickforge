import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle } from './helpers/hook-lifecycle'

const language = vi.hoisted(() => ({ current: 'en' }))
const customProviders = vi.hoisted(() => ({ getAll: vi.fn(async () => [] as unknown[]) }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => `${language.current}:${key}` }))
vi.mock('react', async (importOriginal) => {
  const original = await importOriginal<typeof import('react')>()
  const { reactMockWithRuntime } = await import('./helpers/hook-lifecycle')
  return reactMockWithRuntime(original)
})
// 只渲染自定义模型 tab 以验证重新激活重载；存储/连接层替换为最小桩，避免拉入无关实现。
vi.mock('@/storage', () => ({
  getAppStorage: () => ({
    customProviders: { getAll: customProviders.getAll },
    providerKeys: { get: async () => '' },
  }),
}))
vi.mock('@/lib/pi-chat', () => ({
  DEFAULT_CONNECTION: { name: 'QuickForge', baseUrl: 'http://127.0.0.1:8710/v1', modelId: 'model', contextWindow: 128000, maxTokens: 8192, supportsImages: false },
  normalizeModelForProvider: (model: unknown) => model,
}))
vi.mock('@/lib/model-list-cache', () => ({ clearModelListCache: vi.fn() }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn(), showConfirm: vi.fn() }))

import { createSettingsTabs, type SettingsInitialTab } from '../../src/lib/settings-tabs'
import { ReactSettingsTabContent } from '../../src/lib/react-settings-tabs'
import { SettingsWorkspacePage } from '../../src/components/settings/SettingsWorkspacePage'
import { CustomProvidersSettingsTab } from '../../src/components/settings/tabs/CustomProvidersSettingsTab'
import { useUIStore } from '../../src/stores/ui-store'

const keys: SettingsInitialTab[] = ['defaults', 'appearance', 'memory', 'workingMemory', 'network', 'customModels', 'agents', 'skills', 'mcp', 'plugins', 'hooks', 'scheduledTasks', 'dreaming', 'projectCommands', 'data', 'about']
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
let lifecycle = new HookLifecycle()
afterEach(() => { lifecycle.unmount(); lifecycle = new HookLifecycle(); language.current = 'en'; vi.unstubAllGlobals() })

function render(initialTab: SettingsInitialTab = 'appearance', customProvider?: string, onBack = vi.fn()) {
  return lifecycle.render(() => nodes(SettingsWorkspacePage({ initialTab, customProvider, onBack })))
}
function content(tree: TestNode[]) { return tree.find((node) => node.type === ReactSettingsTabContent)! }

describe('pure React settings registry', () => {
  it('preserves all sixteen ordered keys, names, descriptions and initial provider', () => {
    const registry = createSettingsTabs('provider-id')
    expect(registry.items.map((item) => item.key)).toEqual(keys)
    expect(registry.items.map((item) => item.getTabName())).toEqual([
      'en:defaultOptions', 'en:appearance', 'en:memory', 'en:workingMemory', 'en:networkAndDevices', 'en:customModels', 'en:agentsTab', 'en:skills',
      'en:mcpServers', 'en:plugins', 'en:hooksTab', 'en:scheduledTasks', 'en:dreamingTab', 'en:projectCommands', 'en:dataManagement', 'en:about',
    ])
    // Beta 徽章只挂在 beta 标记的 tab 上：工作记忆 + 梦境
    expect(registry.items.filter((item) => item.beta).map((item) => item.key)).toEqual(['workingMemory', 'dreaming'])
    // 三种记忆收进同一个「记忆」分组，按「人写 → AI 边干边写 → 后台自动写」排序。
    expect(registry.groups.map((group) => group.key)).toEqual(['basic', 'memory', 'ai', 'automation'])
    expect(registry.groups.find((group) => group.key === 'memory')?.items.map((item) => item.key)).toEqual([
      'memory', 'workingMemory', 'dreaming',
    ])
    for (const key of keys) {
      const item = registry.items[registry.indexOf(key)]
      expect(item.content.type).toBe(ReactSettingsTabContent)
      expect(item.content.props).toMatchObject({ tabKey: key, customProvider: 'provider-id' })
      expect(item.getDescription === undefined).toBe(key === 'mcp' || key === 'plugins')
    }
    language.current = 'zh'
    expect(registry.items[0].getTabName()).toBe('zh:defaultOptions')
    expect(registry.items[0].getDescription?.()).toBe('zh:defaultOptionsDescription')
    // Provider changes reset the tab instance, preserving the old factory's auto-edit behavior.
    const customModelsIndex = registry.indexOf('customModels')
    expect(createSettingsTabs('next-provider').items[customModelsIndex].content.key).not.toBe(registry.items[customModelsIndex].content.key)
  })

  it('renders distinct lazy React components and preserves management page contracts', () => {
    const components = keys.map((tabKey) => {
      const tree = nodes(ReactSettingsTabContent({ tabKey, customProvider: 'chosen' }))
      return tree.find((node) => typeof node.type === 'object')!
    })
    expect(new Set(components.map((node) => node.type)).size).toBe(16)
    expect(components[5].props.customProvider).toBe('chosen')
    expect(components[7].props).toMatchObject({ active: true, scope: 'global', embedded: true })
    expect(components[8].props.active).toBe(true)
    // 原 window CustomEvent 桥已由 ui-store 请求信号替代（tab 工厂零 props）。
    useUIStore.setState({ openSessionRequest: null })
    ;(components[11].props.onOpenSession as (sessionId: string) => void)('session-1')
    expect(useUIStore.getState().openSessionRequest).toMatchObject({ sessionId: 'session-1' })
  })

  it('forwards the workspace active flag into the tabs that can be reactivated', () => {
    const component = (tabKey: SettingsInitialTab, active: boolean) =>
      nodes(ReactSettingsTabContent({ tabKey, active })).find((node) => typeof node.type === 'object')!
    for (const tabKey of ['defaults', 'customModels', 'network', 'data', 'about'] as const) {
      expect(component(tabKey, true).props.active).toBe(true)
      expect(component(tabKey, false).props.active).toBe(false)
    }
  })

  it('has no imperative entry bridge or legacy shared-control imports', () => {
    for (const path of [
      'src/lib/settings-tabs.ts', 'src/lib/react-settings-tabs.tsx', 'src/components/settings/SettingsWorkspacePage.tsx',
      'src/components/settings/tabs/shared.tsx', 'src/components/settings/SettingsSelect.tsx', 'src/components/ui/info-tip.tsx',
    ]) {
      const source = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
      const bareRuntimeImports = [...source.matchAll(/^\s*import\s+(?!type\b)(?:[^'"]*?)from\s+['"]([^'".][^'"]*)['"]/gm)]
        .map((match) => match[1])
        .filter((specifier) => !specifier.startsWith('@/') && !specifier.startsWith('.'))
        .filter((specifier) => !/^(react|react-dom|lucide-react|clsx|class-variance-authority|tailwind-merge)(\/|$)/.test(specifier))
      expect(bareRuntimeImports).toEqual([])
      expect(source).not.toMatch(/replaceChildren|extends SettingsTab|createRoot|import ['"]@\/lib\/(?:info-tip|quickforge-settings-select)/)
    }
  })
})

describe('React settings workspace navigation', () => {
  it('renders the three navigation groups in order and pins about separately', () => {
    const tree = render('defaults')
    const allText = text(tree)
    const labels = ['en:settingsGroupBasic', 'en:settingsGroupAi', 'en:settingsGroupAutomation'].map((label) => allText.indexOf(label))
    expect(labels.every((index) => index >= 0)).toBe(true)
    expect(labels[0]).toBeLessThan(labels[1])
    expect(labels[1]).toBeLessThan(labels[2])
    expect(allText.indexOf('en:about')).toBeGreaterThan(labels[2])
  })

  it('filters grouped navigation by keywords and clears the search after selection', () => {
    let tree = render('defaults')
    const search = tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')!
    ;(search.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value: 'proxy' } })
    tree = render('defaults')
    expect(tree.some((node) => node.type === 'button' && text(node) === 'en:networkAndDevices')).toBe(true)
    expect(tree.some((node) => node.type === 'button' && text(node) === 'en:appearance')).toBe(false)

    click(tree.find((node) => node.type === 'button' && text(node) === 'en:networkAndDevices')!)
    tree = render('defaults')
    const activeContent = tree.find((node) => node.type === ReactSettingsTabContent && node.props.active === true)
    expect(activeContent?.props.tabKey).toBe('network')
    expect(tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')!.props.value).toBe('')
    expect(tree.some((node) => node.type === 'button' && text(node) === 'en:appearance')).toBe(true)
  })

  it('finds the general tab when searching for the conversation trace switch in either language', () => {
    // 「对话轨迹」开关住在「通用 → 交互」，不在独立的 tab 里；搜索要能靠关键词把人带到那一页。
    for (const query of ['轨迹', 'trace']) {
      let tree = render('appearance')
      const search = tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')!
      ;(search.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value: query } })
      tree = render('appearance')
      expect(tree.some((node) => node.type === 'button' && text(node) === 'en:defaultOptions'), query).toBe(true)
      expect(tree.some((node) => node.type === 'button' && text(node) === 'en:appearance'), query).toBe(false)
    }
  })

  it('disables browser autofill on both search inputs', () => {
    const tree = render('defaults')
    const inputs = tree.filter((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')
    expect(inputs).toHaveLength(2)
    for (const input of inputs) {
      expect(input.props).toMatchObject({
        type: 'text',
        name: 'qf-settings-search',
        autoComplete: 'off',
        autoCorrect: 'off',
        autoCapitalize: 'off',
        spellCheck: false,
      })
    }
  })

  it('keeps password managers from claiming non-login secret fields', () => {
    for (const [path, name] of [
      ['src/components/settings/tabs/LanAccessSettingsTab.tsx', 'qf-lan-access-password'],
      ['src/components/settings/custom-providers/connection-section.tsx', 'qf-provider-api-key'],
    ] as const) {
      const source = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
      expect(source).toContain(`name="${name}"`)
      expect(source).toContain('autoComplete="new-password"')
    }
  })

  it('uses the initial tab/provider and a React content element', () => {
    const tree = render('customModels', 'custom-id')
    expect(content(tree).props).toMatchObject({ tabKey: 'customModels', customProvider: 'custom-id' })
    expect(tree.find((node) => node.props['aria-current'] === 'page') && text(tree.find((node) => node.props['aria-current'] === 'page'))).toBe('en:customModels')
  })

  it('keeps the custom providers tab mounted but hidden across switches, preserving unsaved form state', () => {
    const onBack = vi.fn()
    let tree = render('customModels', undefined, onBack)
    const contents = (tabKey: string) => tree.filter((node) => node.type === ReactSettingsTabContent && node.props.tabKey === tabKey)
    const persistentHost = (tabKey: string) => tree.find((node) => node.key === tabKey && node.props.hidden !== undefined)
    // 首次激活即挂载为唯一可见内容
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(true)
    expect(persistentHost('customModels')?.props.hidden).toBe(false)
    expect(tree.find((node) => node.props.hidden === true)).toBeUndefined()

    // 切到其它 tab：custom providers 内容留在持久容器中仅隐藏，不卸载（表单状态不丢）
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
    tree = render('customModels', undefined, onBack)
    expect(persistentHost('customModels')?.props.hidden).toBe(true)
    expect(nodes(persistentHost('customModels')!).some((node) => node.type === ReactSettingsTabContent && node.props.tabKey === 'customModels')).toBe(true)
    expect(contents('customModels')).toHaveLength(1)
    // 非激活：active=false，tab 内部据此停掉后台工作
    expect(contents('customModels')[0].props.active).toBe(false)
    expect(contents('memory')).toHaveLength(1)
    // 无页内中间态的 tab 不注入 active，仍按现状条件渲染
    expect(contents('memory')[0].props.active).toBeUndefined()

    // 切回：同一持久容器恢复可见（未卸载重建），其它 tab 仍按现状卸载
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:customModels')!)
    tree = render('customModels', undefined, onBack)
    expect(persistentHost('customModels')?.props.hidden).toBe(false)
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(true)
    expect(contents('memory')).toHaveLength(0)
    expect(tree.filter((node) => node.props.hidden === true)).toHaveLength(0)
  })

  it('keeps visited persistent tab hosts mounted under the same key after switching tabs', () => {
    const onBack = vi.fn()
    let tree = render('customModels', undefined, onBack)
    const hostOf = (key: string) => tree.find((node) => node.key === key && node.props.hidden !== undefined)
    const contents = (key: string) => tree.filter((node) => node.type === ReactSettingsTabContent && node.props.tabKey === key)
    // 常驻挂载的依据：createSettingsTabs 生成的稳定 key（同一 key 即同一组件实例，不被卸载重建）
    const mountedKey = hostOf('customModels')?.key
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(true)

    // 切到其它 tab：已访问的常驻 tab host 保持挂载、仅以 hidden 隐藏（旧版只做 DOM detach）
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
    tree = render('customModels', undefined, onBack)
    expect(hostOf('customModels')?.props.hidden).toBe(true)
    expect(hostOf('customModels')?.key).toBe(mountedKey)
    expect(nodes(hostOf('customModels')).some((node) => node.type === ReactSettingsTabContent && node.props.tabKey === 'customModels')).toBe(true)
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(false)
    // 未访问过的常驻 tab 不会被提前挂载
    expect(contents('defaults')).toHaveLength(0)
    expect(contents('about')).toHaveLength(0)

    // 切回：同一 key 的 host 重新可见，hidden 标记清除
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:customModels')!)
    tree = render('customModels', undefined, onBack)
    expect(hostOf('customModels')?.props.hidden).toBe(false)
    expect(hostOf('customModels')?.key).toBe(mountedKey)
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(true)
    expect(tree.filter((node) => node.props.hidden === true)).toHaveLength(0)
  })

  it('keeps every other tab with page-local state mounted and hidden after leaving it', () => {
    const tabNames: [SettingsInitialTab, string][] = [
      ['defaults', 'en:defaultOptions'],
      ['data', 'en:dataManagement'],
      ['network', 'en:networkAndDevices'],
      ['about', 'en:about'],
    ]
    for (const [tabKey, tabName] of tabNames) {
      lifecycle.unmount()
      lifecycle = new HookLifecycle()
      let tree = render(tabKey)
      const contentOf = (key: string) => tree.find((node) => node.type === ReactSettingsTabContent && node.props.tabKey === key)
      const hostOf = (key: string) => tree.find((node) => node.key === key && node.props.hidden !== undefined)
      expect(tree.some((node) => node.type === 'button' && text(node) === tabName)).toBe(true)
      expect(contentOf(tabKey)?.props.active).toBe(true)

      // 切到无中间态的 tab：host 仍挂载（hidden），组件实例未卸载 → 页内中间态 state 不被重置
      click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
      tree = render(tabKey)
      expect(hostOf(tabKey)?.props.hidden).toBe(true)
      expect(nodes(hostOf(tabKey)).some((node) => node.type === ReactSettingsTabContent && node.props.tabKey === tabKey)).toBe(true)
      expect(contentOf(tabKey)?.props.active).toBe(false)
      expect(contentOf('memory')?.props.active).toBeUndefined()
    }
  })

  it('stops the state-preserving tabs while hidden and reloads them on reactivation', () => {
    // 这些 tab 的加载 effect 对齐旧版 Lit connectedCallback：首次激活与每次重新激活时执行，
    // 显式 active === false 时跳过（无 props 的单测仍按激活处理）；backup 无生命周期钩子，无需 active。
    for (const path of [
      'src/components/settings/tabs/DefaultOptionsSettingsTab.tsx',
      'src/components/settings/tabs/CustomProvidersSettingsTab.tsx',
      'src/components/settings/tabs/ArchivedConversationsSettingsTab.tsx',
      'src/components/settings/tabs/LanAccessSettingsTab.tsx',
      'src/components/settings/tabs/NetworkProxySettingsSection.tsx',
      'src/components/share/ShareLinksSettingsPage.tsx',
      'src/components/settings/tabs/AboutSettingsTab.tsx',
    ]) {
      const source = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
      expect(source).toContain('if (active === false) return')
      expect(source).toContain('}, [active])')
    }
    // backup：旧版同样没有 connectedCallback/disconnectedCallback，仅靠常驻挂载保留中间态。
    const backupSource = readFileSync(new URL('../../src/components/settings/tabs/BackupSettingsTab.tsx', import.meta.url), 'utf8')
    expect(backupSource).not.toContain('useEffect')
  })

  it('reloads the custom providers list whenever the tab is reactivated', () => {
    // 旧版 Lit：切走仅 detach，切回触发 connectedCallback → 每次都重新 loadProviders。
    customProviders.getAll.mockClear()
    const renderTab = (active?: boolean) => lifecycle.render(() => CustomProvidersSettingsTab({ active }))
    renderTab(false)
    expect(customProviders.getAll).not.toHaveBeenCalled()
    renderTab(true)
    expect(customProviders.getAll).toHaveBeenCalledTimes(1)
    // 切走再切回 → 再次加载
    renderTab(false)
    renderTab(true)
    expect(customProviders.getAll).toHaveBeenCalledTimes(2)
    // active === undefined（无 props 直接调用）按激活处理，保持既有语义
    lifecycle.unmount()
    lifecycle = new HookLifecycle()
    renderTab()
    expect(customProviders.getAll).toHaveBeenCalledTimes(3)
  })

  it('retains desktop selection and mobile drill/back semantics', () => {
    const onBack = vi.fn()
    let tree = render('appearance', undefined, onBack)
    click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
    tree = render('appearance', undefined, onBack)
    expect(content(tree).props.tabKey).toBe('memory')
    const mobile = tree.find((node) => node.props.className === 'quickforge-settings-mobile-list-item' && text(node) === 'en:about')!
    click(mobile)
    tree = render('appearance', undefined, onBack)
    expect(content(tree).props.tabKey).toBe('about')
    click(tree.find((node) => node.props['aria-label'] === '返回设置')!)
    tree = render('appearance', undefined, onBack)
    expect(tree.some((node) => node.props['aria-label'] === '返回设置')).toBe(false)
    expect(content(tree).props.tabKey).toBe('about')
    click(tree.find((node) => node.props['aria-label'] === '返回工作区')!)
    expect(onBack).toHaveBeenCalledOnce()
  })
})
