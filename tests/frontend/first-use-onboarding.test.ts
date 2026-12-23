import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle } from './helpers/hook-lifecycle'

const storage = vi.hoisted(() => ({
  customProviders: { getAll: vi.fn(), set: vi.fn(), delete: vi.fn() },
  providerKeys: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
}))
const confirmDialog = vi.hoisted(() => ({ alert: vi.fn(), confirm: vi.fn() }))

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) => (
    params ? `${key}:${JSON.stringify(params)}` : key
  ),
}))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...(await import('./helpers/hook-lifecycle')).hookRuntime,
}))
vi.mock('@/storage', () => ({ getAppStorage: () => storage }))
vi.mock('@/lib/pi-chat', () => ({
  DEFAULT_CONNECTION: {
    name: 'LiteLLM Anthropic',
    baseUrl: 'http://localhost:4000/v1',
    modelId: 'anthropic/claude-sonnet-4',
    contextWindow: 128000,
    maxTokens: 8192,
    supportsImages: true,
  },
  normalizeModelForProvider: (model: unknown) => model,
}))
vi.mock('@/lib/model-list-cache', () => ({ clearModelListCache: vi.fn() }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/ui/confirm-dialog', () => ({
  showAlert: (...args: unknown[]) => confirmDialog.alert(...args),
  showConfirm: confirmDialog.confirm,
}))

import { ModelSetupEmptyState } from '../../src/components/chat/ModelSetupEmptyState'
import { FirstUseGuideCard } from '../../src/components/chat/FirstUseGuideCard'
import {
  decodePresetProviderTarget,
  encodePresetProviderTarget,
} from '../../src/components/settings/custom-providers/shared'
import { CustomProvidersSettingsTab } from '../../src/components/settings/tabs/CustomProvidersSettingsTab'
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

function click(node: TestNode) {
  ;(node.props.onClick as () => void)()
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let lifecycle = new HookLifecycle()

afterEach(() => {
  lifecycle.unmount()
  lifecycle = new HookLifecycle()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('preset deep-link codec', () => {
  it('encodes and decodes known presets while ignoring plain provider names', () => {
    expect(encodePresetProviderTarget('deepseek')).toBe('preset:deepseek')
    expect(decodePresetProviderTarget('preset:deepseek')).toBe('deepseek')
    expect(decodePresetProviderTarget('preset:litellm')).toBe('litellm')
    expect(decodePresetProviderTarget('preset:custom')).toBe('custom')
    expect(decodePresetProviderTarget('preset:unknown')).toBeNull()
    expect(decodePresetProviderTarget('DeepSeek')).toBeNull()
    expect(decodePresetProviderTarget(undefined)).toBeNull()
  })
})

describe('ModelSetupEmptyState', () => {
  it('renders quick provider preset buttons and triggers preset or manual model setup', () => {
    const onAddModel = vi.fn()
    const onSelectPreset = vi.fn()
    const tree = nodes(ModelSetupEmptyState({ onAddModel, onSelectPreset }))

    const presetButtons = tree.filter((node) => node.type === 'button' && typeof node.props['data-preset'] === 'string')
    expect(presetButtons.map((node) => node.props['data-preset'])).toEqual([
      'deepseek',
      'openai',
      'glm',
      'ollama',
      'litellm',
      'custom',
    ])

    click(presetButtons.find((node) => node.props['data-preset'] === 'deepseek')!)
    click(presetButtons.find((node) => node.props['data-preset'] === 'litellm')!)
    expect(onSelectPreset).toHaveBeenNthCalledWith(1, 'deepseek')
    expect(onSelectPreset).toHaveBeenNthCalledWith(2, 'litellm')

    const addButton = tree.find((node) => typeof node.props.onClick === 'function' && text(node).includes('modelSetupAddModel'))!
    click(addButton)
    expect(onAddModel).toHaveBeenCalledTimes(1)
  })
})

describe('CustomProvidersSettingsTab onboarding flow', () => {
  it('opens a prefilled preset draft when deep-linked with a preset target', async () => {
    storage.customProviders.getAll.mockResolvedValue([])
    storage.providerKeys.get.mockResolvedValue('')

    lifecycle.render(() => CustomProvidersSettingsTab({
      customProvider: encodePresetProviderTarget('deepseek'),
      needsModelSetup: true,
      onFinishModelSetup: vi.fn(),
    }))
    await flush()
    const tree = nodes(lifecycle.render(() => CustomProvidersSettingsTab({
      customProvider: encodePresetProviderTarget('deepseek'),
      needsModelSetup: true,
      onFinishModelSetup: vi.fn(),
    })))

    const list = tree.find((node) => node.type === ProviderListPane)!
    expect(list.props.selectedId).toBe('draft')
    expect(list.props.draftProvider).toMatchObject({
      id: 'draft',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
    })
    expect(text(tree)).not.toContain('modelSetupReadyTitle')
  })

  it('shows ready-to-chat banner during first-time setup once a selectable model is saved', async () => {
    const onFinishModelSetup = vi.fn()
    storage.customProviders.getAll.mockResolvedValue([
      {
        id: 'p1',
        name: 'DeepSeek',
        type: 'openai-completions',
        baseUrl: 'https://api.deepseek.com/v1',
        models: [{ id: 'deepseek-chat', name: 'deepseek-chat' }],
      },
    ])
    storage.providerKeys.get.mockResolvedValue('sk-live')

    const renderProps = { needsModelSetup: true, onFinishModelSetup }
    lifecycle.render(() => CustomProvidersSettingsTab(renderProps))
    await flush()
    const tree = nodes(lifecycle.render(() => CustomProvidersSettingsTab(renderProps)))

    expect(text(tree)).toContain('modelSetupReadyTitle')
    const startButton = tree.find((node) => node.type === 'button' && text(node).includes('modelSetupStartChat'))!
    click(startButton)
    expect(onFinishModelSetup).toHaveBeenCalledTimes(1)
  })

  it('hides ready-to-chat banner when not in model setup mode or all saved models are hidden', async () => {
    storage.customProviders.getAll.mockResolvedValue([
      {
        id: 'p1',
        name: 'DeepSeek',
        type: 'openai-completions',
        baseUrl: 'https://api.deepseek.com/v1',
        models: [{ id: 'deepseek-chat', name: 'deepseek-chat', quickforgeHidden: true }],
      },
    ])
    storage.providerKeys.get.mockResolvedValue('sk-live')

    const renderProps = { needsModelSetup: true, onFinishModelSetup: vi.fn() }
    lifecycle.render(() => CustomProvidersSettingsTab(renderProps))
    await flush()
    const tree = nodes(lifecycle.render(() => CustomProvidersSettingsTab(renderProps)))

    expect(text(tree)).not.toContain('modelSetupReadyTitle')
  })
})

describe('FirstUseGuideCard inline onboarding checklist', () => {
  it('renders 1/3 progress without project and wires model, project, autofill, and dismiss actions', () => {
    const onConfigureModel = vi.fn()
    const onAddProject = vi.fn()
    const onFillExamplePrompt = vi.fn()
    const onDismiss = vi.fn()

    const tree = nodes(lifecycle.render(() => FirstUseGuideCard({
      modelLabel: 'deepseek-chat',
      hasProject: false,
      onConfigureModel,
      onAddProject,
      onFillExamplePrompt,
      onDismiss,
    })))

    expect(text(tree)).toContain('firstUseGuideProgress:{"done":1,"total":3}')
    expect(text(tree)).toContain('deepseek-chat')
    expect(text(tree)).toContain('firstUseGuideStepProjectTitle')
    expect(text(tree)).toContain('firstUseGuideFillPrompt')

    const stepButton = (step: string) => {
      const li = tree.find((node) => node.type === 'li' && node.props['data-step'] === step)!
      return nodes(li).find((node) => node.type === 'button')!
    }

    click(stepButton('model'))
    click(stepButton('project'))
    click(stepButton('prompt'))
    click(tree.find((node) => node.type === 'button' && node.props['aria-label'] === 'firstUseGuideDismiss')!)

    expect(onConfigureModel).toHaveBeenCalledTimes(1)
    expect(onAddProject).toHaveBeenCalledTimes(1)
    expect(onFillExamplePrompt).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('updates progress to 2/3 and shows selected project name when a project is added', () => {
    const tree = nodes(lifecycle.render(() => FirstUseGuideCard({
      modelLabel: 'deepseek-chat',
      hasProject: true,
      projectName: 'quickforge',
      onConfigureModel: vi.fn(),
      onAddProject: vi.fn(),
      onFillExamplePrompt: vi.fn(),
      onDismiss: vi.fn(),
    })))

    expect(text(tree)).toContain('firstUseGuideProgress:{"done":2,"total":3}')
    expect(text(tree)).toContain('firstUseGuideStepProjectDoneTitle')
    expect(text(tree)).toContain('quickforge')
    expect(text(tree)).toContain('firstUseGuideSwitchProject')
  })

  it('dismisses on Escape key unless focus is inside a text input', () => {
    const listeners = new Map<string, (event: KeyboardEvent) => void>()
    const mockDocument = {
      activeElement: null as unknown,
      addEventListener: vi.fn((type: string, handler: (event: KeyboardEvent) => void) => {
        listeners.set(type, handler)
      }),
      removeEventListener: vi.fn((type: string) => {
        listeners.delete(type)
      }),
    }
    vi.stubGlobal('document', mockDocument)
    vi.stubGlobal('HTMLTextAreaElement', class MockTextarea {})
    vi.stubGlobal('HTMLInputElement', class MockInput {})

    const onDismiss = vi.fn()
    lifecycle.render(() => FirstUseGuideCard({
      hasProject: false,
      onConfigureModel: vi.fn(),
      onAddProject: vi.fn(),
      onFillExamplePrompt: vi.fn(),
      onDismiss,
    }))

    const keydown = listeners.get('keydown')!
    mockDocument.activeElement = new HTMLTextAreaElement()
    keydown({ key: 'Escape' } as KeyboardEvent)
    expect(onDismiss).not.toHaveBeenCalled()

    mockDocument.activeElement = null
    keydown({ key: 'Escape' } as KeyboardEvent)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
