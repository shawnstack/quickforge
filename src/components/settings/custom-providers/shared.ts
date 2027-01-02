import type { Api, Model } from '@earendil-works/pi-ai'
import type { CustomProvider, CustomProviderType } from '@/storage'
import { DEFAULT_CONNECTION, normalizeModelForProvider } from '@/lib/pi-chat'
import { t } from '@/lib/i18n'

export type ProviderProtocol = Extract<CustomProviderType, 'openai-completions' | 'anthropic-messages'>
export type AnyModel = Model<Api> & { quickforgeHidden?: boolean }

export type HeaderRow = { key: string; value: string }

export type PresetKey = 'openai' | 'deepseek' | 'glm' | 'ollama' | 'litellm' | 'custom'
export type QuickPresetKey = Exclude<PresetKey, 'custom'>

export const PRESET_KEYS: QuickPresetKey[] = ['openai', 'deepseek', 'glm', 'ollama', 'litellm']

export function presetLabel(key: QuickPresetKey): string {
  const labels = {
    openai: 'presetOpenai',
    deepseek: 'presetDeepseek',
    glm: 'presetGlm',
    ollama: 'presetOllama',
    litellm: 'presetLitellm',
  } as const
  return t(labels[key])
}

export const PRESET_PROVIDER_PREFIX = 'preset:'

const PRESET_KEY_SET = new Set<PresetKey>(['openai', 'deepseek', 'glm', 'ollama', 'litellm', 'custom'])

/** 将预设标识编码为设置页深链目标，与已有提供商名称区分。 */
export function encodePresetProviderTarget(preset: PresetKey): string {
  return `${PRESET_PROVIDER_PREFIX}${preset}`
}

/** 解析设置页深链目标中的预设标识；非预设深链返回 null。 */
export function decodePresetProviderTarget(value?: string): PresetKey | null {
  if (!value || !value.startsWith(PRESET_PROVIDER_PREFIX)) return null
  const candidate = value.slice(PRESET_PROVIDER_PREFIX.length) as PresetKey
  return PRESET_KEY_SET.has(candidate) ? candidate : null
}

export const PROVIDER_PRESETS: Record<Exclude<PresetKey, 'custom'>, {
  name: string
  baseUrl: string
  protocol: ProviderProtocol
  modelId: string
  supportsImages?: boolean
}> = {
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', protocol: 'openai-completions', modelId: 'gpt-4o', supportsImages: true },
  deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', protocol: 'openai-completions', modelId: 'deepseek-chat' },
  glm: { name: 'Zhipu GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', protocol: 'openai-completions', modelId: 'glm-4-plus' },
  ollama: { name: 'Ollama', baseUrl: 'http://localhost:11434/v1', protocol: 'openai-completions', modelId: 'llama3.1' },
  litellm: { name: DEFAULT_CONNECTION.name, baseUrl: DEFAULT_CONNECTION.baseUrl, protocol: 'openai-completions', modelId: DEFAULT_CONNECTION.modelId, supportsImages: DEFAULT_CONNECTION.supportsImages },
}

export type ConnectionDraft = {
  name: string
  baseUrl: string
  protocol: ProviderProtocol
  headerRows: HeaderRow[]
}

export type ModelDraft = {
  modelId: string
  contextWindow: number
  maxTokens: number
  reasoning: boolean
  supportsImages: boolean
  visibleInSelectors: boolean
}

export const emptyModelDraft = (): ModelDraft => ({
  modelId: '',
  contextWindow: DEFAULT_CONNECTION.contextWindow,
  maxTokens: DEFAULT_CONNECTION.maxTokens,
  reasoning: true,
  supportsImages: false,
  visibleInSelectors: true,
})

export function protocolOfProvider(provider: CustomProvider): ProviderProtocol {
  return provider.type === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions'
}

/** 行内/徽标用的协议短标签，避免窄列里长文案换行。 */
export function protocolShortLabel(provider: CustomProvider): string {
  return protocolOfProvider(provider) === 'anthropic-messages' ? 'Anthropic' : 'OpenAI'
}

export function connectionDraftOf(provider: CustomProvider): ConnectionDraft {
  const headers = provider.models?.[0]?.headers ?? {}
  return {
    name: provider.name,
    baseUrl: provider.baseUrl,
    protocol: protocolOfProvider(provider),
    headerRows: Object.entries(headers).map(([key, value]) => ({ key, value: String(value) })),
  }
}

export function modelDraftOf(model: AnyModel): ModelDraft {
  return {
    modelId: model.id,
    contextWindow: model.contextWindow ?? DEFAULT_CONNECTION.contextWindow,
    maxTokens: model.maxTokens ?? DEFAULT_CONNECTION.maxTokens,
    reasoning: model.reasoning === true,
    supportsImages: model.input?.includes('image') === true,
    visibleInSelectors: model.quickforgeHidden !== true,
  }
}

export function headersFromRows(rows: HeaderRow[]): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const row of rows) {
    const key = row.key.trim()
    const value = row.value.trim()
    if (key && value) {
      headers[key] = value
    }
  }
  return headers
}

export function buildModelFromDrafts(
  connection: { name: string; baseUrl: string; protocol: ProviderProtocol },
  modelForm: ModelDraft,
  headers: Record<string, string>,
): AnyModel {
  const name = connection.name.trim()
  const baseUrl = connection.baseUrl.trim()
  const isReasoningModel = modelForm.reasoning === true
  const supportsImages = modelForm.supportsImages === true
  const input: ('text' | 'image')[] = supportsImages ? ['text', 'image'] : ['text']
  const isDeepSeek = baseUrl.includes('api.deepseek.com')

  const model = {
    id: modelForm.modelId,
    name: `${modelForm.modelId} (${name})`,
    api: connection.protocol,
    provider: name,
    baseUrl: baseUrl.replace(/\/$/, ''),
    reasoning: isReasoningModel,
    input,
    quickforgeHidden: modelForm.visibleInSelectors ? undefined : true,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: Number(modelForm.contextWindow) || DEFAULT_CONNECTION.contextWindow,
    maxTokens: Number(modelForm.maxTokens) || DEFAULT_CONNECTION.maxTokens,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    thinkingLevelMap:
      isDeepSeek && isReasoningModel
        ? {
            low: 'high',
            medium: 'high',
            high: 'high',
            xhigh: 'max',
          }
        : undefined,
    compat:
      connection.protocol === 'openai-completions'
        ? {
            supportsStore: false,
            supportsDeveloperRole: false,
            supportsReasoningEffort: isReasoningModel,
            supportsUsageInStreaming: false,
            supportsStrictMode: false,
            maxTokensField: 'max_tokens',
            ...(isDeepSeek && isReasoningModel
              ? {
                  requiresReasoningContentOnAssistantMessages: true,
                  thinkingFormat: 'deepseek' as const,
                }
              : {}),
          }
        : undefined,
  } satisfies AnyModel

  return normalizeModelForProvider(model)
}

const LAST_SELECTED_KEY = 'quickforge:custom-providers:last-selected:v1'

export type LastSelectedProviderRef = { id: string; name: string }

/** 上次最后访问的提供商（id 优先，改名后按名称兜底）；存储不可用时静默降级。 */
export function readLastSelectedProvider(): LastSelectedProviderRef | null {
  try {
    const raw = globalThis.localStorage?.getItem(LAST_SELECTED_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LastSelectedProviderRef>
    if (typeof parsed?.id === 'string' && typeof parsed?.name === 'string') {
      return { id: parsed.id, name: parsed.name }
    }
  } catch {
    return null
  }
  return null
}

/** 记录最近选中的提供商标识，供再次打开设置页时恢复。 */
export function writeLastSelectedProvider(ref: LastSelectedProviderRef): void {
  try {
    globalThis.localStorage?.setItem(LAST_SELECTED_KEY, JSON.stringify(ref))
  } catch {
    void 0
  }
}

/** 根据预设标识构造待保存的提供商草稿对象。 */
export function buildPresetProviderDraft(presetKey: PresetKey, draftId: string): CustomProvider {
  if (presetKey === 'custom') {
    return { id: draftId, name: '', baseUrl: '', type: 'openai-completions', models: [] }
  }
  const preset = PROVIDER_PRESETS[presetKey]
  return {
    id: draftId,
    name: preset.name,
    baseUrl: preset.baseUrl,
    type: preset.protocol,
    models: [buildModelFromDrafts(
      { name: preset.name, baseUrl: preset.baseUrl, protocol: preset.protocol },
      { ...emptyModelDraft(), modelId: preset.modelId, supportsImages: preset.supportsImages === true },
      {},
    )],
  }
}

/** 判断已保存提供商列表中是否存在至少一个对选择器可见的模型。 */
export function hasSelectableSavedModels(providers: readonly CustomProvider[]): boolean {
  return providers.some(
    (provider) => (provider.models ?? []).some((model) => (model as AnyModel).quickforgeHidden !== true),
  )
}

/** 格式化上下文/输出 token 数量，避免长数字挤压模型 ID 宽度。 */
export function formatTokenCount(value?: number): string {
  const num = Number(value) || 0
  if (num >= 1_000_000) {
    const millions = num / 1_000_000
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
  }
  if (num >= 1_000) {
    return `${Math.round(num / 1_000)}K`
  }
  return String(num)
}

/** 剥离 URL 协议头与尾斜杠，用于左侧窄列表高信噪比展示。 */
export function stripUrlProtocol(url?: string): string {
  return (url ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}
