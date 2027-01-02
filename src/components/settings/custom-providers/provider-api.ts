import { getAppStorage, type CustomProvider } from '@/storage'
import { t } from '@/lib/i18n'
import { randomId } from '@/lib/random-id'
import { clearModelListCache } from '@/lib/model-list-cache'
import {
  buildModelFromDrafts,
  connectionDraftOf,
  headersFromRows,
  modelDraftOf,
  protocolOfProvider,
  type AnyModel,
  type ConnectionDraft,
  type ModelDraft,
} from './shared'
import type { ModelTestOutcome } from './model-row'

const JSON_HEADERS = { 'content-type': 'application/json' }

/** 保存连接层（草稿首次落库或更新已有提供商并迁移改名后的密钥）。 */
export async function persistProviderConnection(
  current: CustomProvider,
  isDraft: boolean,
  draft: ConnectionDraft,
  apiKey: string,
): Promise<{ provider: CustomProvider; hasKey: boolean }> {
  const name = draft.name.trim()
  const baseUrl = draft.baseUrl.trim().replace(/\/$/, '')
  const headers = headersFromRows(draft.headerRows)
  const models = (current.models ?? []).map((model) => buildModelFromDrafts(
    { name, baseUrl, protocol: draft.protocol },
    modelDraftOf(model as AnyModel),
    headers,
  ))
  const storage = getAppStorage()

  if (isDraft) {
    const trimmedKey = apiKey.trim()
    const provider: CustomProvider = {
      id: randomId(),
      name,
      type: draft.protocol,
      baseUrl,
      apiKey: trimmedKey || undefined,
      models,
    }
    await storage.customProviders.set(provider)
    if (trimmedKey) await storage.providerKeys.set(name, trimmedKey)
    clearModelListCache()
    return { provider, hasKey: Boolean(trimmedKey) }
  }

  const renamed = current.name !== name
  const storedKey = (await storage.providerKeys.get(renamed ? current.name : name)) ?? ''
  const nextKey = apiKey.trim() || storedKey
  const provider: CustomProvider = { ...current, name, type: draft.protocol, baseUrl, apiKey: nextKey || undefined, models }
  await storage.customProviders.set(provider)
  clearModelListCache()
  if (renamed && storedKey) await storage.providerKeys.delete(current.name)
  if (nextKey) await storage.providerKeys.set(name, nextKey)
  return { provider, hasKey: Boolean(nextKey) }
}

/** 单独更新或清除已保存提供商的密钥。 */
export async function persistProviderKey(current: CustomProvider, value: string): Promise<{ provider: CustomProvider; hasKey: boolean }> {
  const trimmed = value.trim()
  const storage = getAppStorage()
  if (trimmed) {
    await storage.providerKeys.set(current.name, trimmed)
  } else {
    await storage.providerKeys.delete(current.name)
  }
  const provider: CustomProvider = { ...current, apiKey: trimmed || undefined }
  await storage.customProviders.set(provider)
  clearModelListCache()
  return { provider, hasKey: Boolean(trimmed) }
}

/** 读取全部提供商并探测各自密钥是否已配置。 */
export async function loadProvidersWithKeyStatus(): Promise<{
  providers: CustomProvider[]
  keyConfigured: Record<string, boolean>
}> {
  const storage = getAppStorage()
  const providers = await storage.customProviders.getAll()
  const keyConfigured: Record<string, boolean> = {}
  for (const provider of providers) {
    keyConfigured[provider.id] = Boolean(provider.apiKey || (await storage.providerKeys.get(provider.name)))
  }
  return { providers, keyConfigured }
}

/** 删除已保存的提供商及其关联密钥。 */
export async function removeStoredProvider(provider: CustomProvider): Promise<void> {
  const storage = getAppStorage()
  await storage.customProviders.delete(provider.id)
  await storage.providerKeys.delete(provider.name)
  clearModelListCache()
}

/** 向后端发起单模型连通性测试，返回成功耗时或失败原因。 */
export async function testProviderModelConnection(
  provider: CustomProvider,
  draft: ModelDraft,
  apiKey: string,
): Promise<ModelTestOutcome> {
  const modelId = draft.modelId.trim()
  if (!provider.baseUrl.trim() || !modelId) {
    return { ok: false, error: t('testRequiresFields') }
  }
  const model = buildModelFromDrafts(
    { name: provider.name, baseUrl: provider.baseUrl, protocol: protocolOfProvider(provider) },
    draft,
    headersFromRows(connectionDraftOf(provider).headerRows),
  )
  const startedAt = Date.now()
  try {
    const resp = await fetch('/api/models/test-connection', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ model, apiKey }),
    })
    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    const durationMs = Math.max(1, Date.now() - startedAt)
    return data?.ok ? { ok: true, durationMs } : { ok: false, error: data?.error || t('connectionFailed') }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message || t('connectionFailed') }
  }
}

/** 从远端提供商拉取可用模型 ID 列表。 */
export async function discoverProviderModelIds(
  provider: CustomProvider,
  apiKey: string,
): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  const connection = connectionDraftOf(provider)
  try {
    const resp = await fetch('/api/models/provider-discover', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        baseUrl: provider.baseUrl,
        protocol: protocolOfProvider(provider),
        apiKey: apiKey || undefined,
        headers: headersFromRows(connection.headerRows),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; models?: string[]; error?: string }
    if (!data?.ok || !Array.isArray(data.models)) {
      return { ok: false, error: data?.error || t('fetchModelsFailed') }
    }
    return { ok: true, models: data.models }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message || t('fetchModelsFailed') }
  }
}
