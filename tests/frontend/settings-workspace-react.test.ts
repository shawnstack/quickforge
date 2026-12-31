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

const keys: SettingsInitialTab[] = ['defaults', 'appearance', 'network', 'sshHosts', 'memory', 'customModels', 'agents', 'skills', 'mcp', 'plugins', 'hooks', 'scheduledTasks', 'projectCommands', 'worktree', 'data', 'about']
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
afterEach(() => {
  lifecycle.unmount()
  lifecycle = new HookLifecycle()
  language.current = 'en'
  useUIStore.getState().clearSettingsTabRequest()
  vi.unstubAllGlobals()
})

function render(initialTab: SettingsInitialTab = 'appearance', customProvider?: string, onBack = vi.fn()) {
  return lifecycle.render(() => nodes(SettingsWorkspacePage({ initialTab, customProvider, onBack })))
}
function content(tree: TestNode[]) { return tree.find((node) => node.type === ReactSettingsTabContent)! }

describe('pure React settings registry', () => {
  it('preserves all sixteen ordered keys, names, descriptions and initial provider', () => {
    const registry = createSettingsTabs('provider-id')
    expect(registry.items.map((item) => item.key)).toEqual(keys)
    expect(registry.items.map((item) => item.getTabName())).toEqual([
      'en:defaultOptions', 'en:appearance', 'en:networkAndDevices', 'en:sshHosts', 'en:memory', 'en:customModels', 'en:agentsTab', 'en:skills',
      'en:mcpServers', 'en:plugins', 'en:hooksTab', 'en:scheduledTasks', 'en:projectCommands', 'en:worktreeSettingsTab', 'en:dataManagement', 'en:about',
    ])
    const memoryItem = registry.items[registry.indexOf('memory')]
    expect(memoryItem).not.toHaveProperty('beta', true)
    expect(memoryItem.keywords).not.toMatch(/beta/i)
    expect(memoryItem.keywords).toContain('工作记忆')
    expect(memoryItem.keywords).toContain('经验记忆')
    expect(registry.groups.map((group) => group.key)).toEqual(['basic', 'ai', 'automation'])
    expect(registry.groups.find((group) => group.key === 'ai')?.items[0]?.key).toBe('memory')
    for (const key of keys) {
      const item = registry.items[registry.indexOf(key)]
      expect(item.content.type).toBe(ReactSettingsTabContent)
      expect(item.content.props).toMatchObject({ tabKey: key, customProvider: 'provider-id' })
      expect(item.getDescription === undefined).toBe(key === 'mcp' || key === 'plugins')
    }
    language.current = 'zh'
    expect(registry.items[0].getTabName()).toBe('zh:defaultOptions')
    expect(registry.items[0].getDescription?.()).toBe('zh:defaultOptionsDescription')
    const customModelsIndex = registry.indexOf('customModels')
    expect(createSettingsTabs('next-provider').items[customModelsIndex].content.key).not.toBe(registry.items[customModelsIndex].content.key)
  })

  it('renders distinct lazy React components and preserves management page contracts', () => {
    const components = keys.map((tabKey) => {
      const tree = nodes(ReactSettingsTabContent({ tabKey, customProvider: 'chosen' }))
      return tree.find((node) => typeof node.type === 'object')!
    })
    expect(new Set(components.map((node) => node.type)).size).toBe(keys.length)
    expect(components[keys.indexOf('customModels')].props.customProvider).toBe('chosen')
    expect(components[keys.indexOf('skills')].props).toMatchObject({ active: true, scope: 'global', embedded: true })
    expect(components[keys.indexOf('mcp')].props.active).toBe(true)
    useUIStore.setState({ openSessionRequest: null })
    ;(components[keys.indexOf('scheduledTasks')].props.onOpenSession as (sessionId: string) => void)('session-1')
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

  it('finds the general tab when searching for conversation trace or prediction switches in either language', () => {
    for (const query of ['轨迹', 'trace', '对话预测', '输入预测', '下一步建议', 'Input prediction', 'Suggested next steps']) {
      let tree = render('appearance')
      const search = tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')!
      ;(search.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value: query } })
      tree = render('appearance')
      expect(tree.some((node) => node.type === 'button' && text(node) === 'en:defaultOptions'), query).toBe(true)
      expect(tree.some((node) => node.type === 'button' && text(node) === 'en:appearance'), query).toBe(false)
    }
  })

  it('disables browser autofill on the settings search input', () => {
    const tree = render('defaults')
    const inputs = tree.filter((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')
    expect(inputs).toHaveLength(1)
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
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(true)
    expect(persistentHost('customModels')?.props.hidden).toBe(false)
    expect(tree.find((node) => node.props.hidden === true)).toBeUndefined()

    click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
    tree = render('customModels', undefined, onBack)
    expect(persistentHost('customModels')?.props.hidden).toBe(true)
    expect(nodes(persistentHost('customModels')!).some((node) => node.type === ReactSettingsTabContent && node.props.tabKey === 'customModels')).toBe(true)
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(false)
    expect(contents('memory')).toHaveLength(1)
    expect(contents('memory')[0].props.active).toBeUndefined()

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
    const mountedKey = hostOf('customModels')?.key
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(true)

    click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
    tree = render('customModels', undefined, onBack)
    expect(hostOf('customModels')?.props.hidden).toBe(true)
    expect(hostOf('customModels')?.key).toBe(mountedKey)
    expect(nodes(hostOf('customModels')).some((node) => node.type === ReactSettingsTabContent && node.props.tabKey === 'customModels')).toBe(true)
    expect(contents('customModels')).toHaveLength(1)
    expect(contents('customModels')[0].props.active).toBe(false)
    expect(contents('defaults')).toHaveLength(0)
    expect(contents('about')).toHaveLength(0)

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

      click(tree.find((node) => node.type === 'button' && text(node) === 'en:memory')!)
      tree = render(tabKey)
      expect(hostOf(tabKey)?.props.hidden).toBe(true)
      expect(nodes(hostOf(tabKey)).some((node) => node.type === ReactSettingsTabContent && node.props.tabKey === tabKey)).toBe(true)
      expect(contentOf(tabKey)?.props.active).toBe(false)
      expect(contentOf('memory')?.props.active).toBeUndefined()
    }
  })

  it('stops the state-preserving tabs while hidden and reloads them on reactivation', () => {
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
    const backupSource = readFileSync(new URL('../../src/components/settings/tabs/BackupSettingsTab.tsx', import.meta.url), 'utf8')
    expect(backupSource).not.toContain('useEffect')
  })

  it('reloads the custom providers list whenever the tab is reactivated', () => {
    customProviders.getAll.mockClear()
    const renderTab = (active?: boolean) => lifecycle.render(() => CustomProvidersSettingsTab({ active }))
    renderTab(false)
    expect(customProviders.getAll).not.toHaveBeenCalled()
    renderTab(true)
    expect(customProviders.getAll).toHaveBeenCalledTimes(1)
    renderTab(false)
    renderTab(true)
    expect(customProviders.getAll).toHaveBeenCalledTimes(2)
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
    click(tree.find((node) => node.props['aria-label'] === 'en:backToSettings')!)
    tree = render('appearance', undefined, onBack)
    expect(tree.some((node) => node.props['aria-label'] === 'en:backToSettings')).toBe(false)
    expect(content(tree).props.tabKey).toBe('about')
    click(tree.find((node) => node.props['aria-label'] === 'en:backToWorkspace')!)
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('consumes settingsTabRequest to switch tab, clear search, and enter mobile detail', () => {
    let tree = render('defaults')
    const search = tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')!
    ;(search.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value: 'memory' } })
    render('defaults')

    useUIStore.getState().requestSettingsTab('network')
    render('defaults')
    tree = render('defaults')

    const activeContent = tree.find((node) => node.type === ReactSettingsTabContent && node.props.active === true)
    expect(activeContent?.props.tabKey).toBe('network')
    expect(useUIStore.getState().settingsTabRequest).toBeNull()
    expect(tree.find((node) => node.type === 'input' && node.props['aria-label'] === 'en:searchSettings')!.props.value).toBe('')
    expect(tree.some((node) => node.props['aria-label'] === 'en:backToSettings')).toBe(true)
  })

  it('back and scroll-to-top labels come from i18n and follow the language', () => {
    let tree = render()
    expect(tree.some((node) => node.props['aria-label'] === 'en:backToWorkspace' && text(node) === 'en:backToWorkspace')).toBe(true)
    expect(tree.some((node) => node.props['aria-label'] === 'en:backToTop')).toBe(true)
    language.current = 'zh'
    tree = render()
    expect(tree.some((node) => node.props['aria-label'] === 'zh:backToWorkspace' && text(node) === 'zh:backToWorkspace')).toBe(true)
    expect(tree.some((node) => node.props['aria-label'] === 'zh:backToTop')).toBe(true)
  })

  it('keeps no hardcoded Chinese string outside comments', () => {
    const source = readFileSync(new URL('../../src/components/settings/SettingsWorkspacePage.tsx', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    expect(source.match(/[\u4e00-\u9fff]/g)).toBeNull()
  })
})
