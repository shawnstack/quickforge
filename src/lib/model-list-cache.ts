import type { Api, Model } from '@earendil-works/pi-ai'
import { getActiveLanHost } from '@/lib/lan-host-context'

const STORAGE_KEY_BASE = 'quickforge:model-list-cache:v1'
const SCHEMA_VERSION = 1
const MODEL_LIST_CACHE_TTL_MS = 10 * 60 * 1000

type ModelListCacheEntry = {
  v: number
  cachedAt: number
  models: Model<Api>[]
}

const memoryCacheByHost = new Map<string, ModelListCacheEntry>()

function activeStorageKey(): string {
  const hostId = getActiveLanHost()?.id
  return hostId ? `${STORAGE_KEY_BASE}:lan:${hostId}` : STORAGE_KEY_BASE
}

function readEntry(): ModelListCacheEntry | null {
  const storageKey = activeStorageKey()
  const cached = memoryCacheByHost.get(storageKey)
  if (cached) return cached
  try {
    const raw = globalThis.localStorage?.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ModelListCacheEntry
    if (parsed.v !== SCHEMA_VERSION || !Array.isArray(parsed.models)) return null
    memoryCacheByHost.set(storageKey, parsed)
    return parsed
  } catch {
    return null
  }
}

/**
 * 读取未过期的模型列表缓存（缓存优先路径）。
 * TTL 内返回模型列表，无有效缓存返回 null。
 */
export function readCachedModelList(ttlMs = MODEL_LIST_CACHE_TTL_MS): Model<Api>[] | null {
  const entry = readEntry()
  if (!entry) return null
  if (Date.now() - entry.cachedAt > ttlMs) return null
  return entry.models
}

/**
 * 忽略 TTL 读取缓存，用于后端请求失败时的兜底。
 */
export function readCachedModelListStale(): Model<Api>[] | null {
  return readEntry()?.models ?? null
}

export function writeCachedModelList(models: Model<Api>[]) {
  const storageKey = activeStorageKey()
  const entry: ModelListCacheEntry = { v: SCHEMA_VERSION, cachedAt: Date.now(), models }
  memoryCacheByHost.set(storageKey, entry)
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(entry))
  } catch {
    // 存储不可用（隐私模式等）时仅保留内存副本
  }
}

/**
 * 模型 / Provider / 密钥变更成功后调用，使下次打开选择器重新拉取后端。
 */
export function clearModelListCache() {
  const storageKey = activeStorageKey()
  memoryCacheByHost.delete(storageKey)
  try {
    globalThis.localStorage?.removeItem(storageKey)
  } catch {
    // 忽略
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key && (event.key === STORAGE_KEY_BASE || event.key.startsWith(`${STORAGE_KEY_BASE}:`))) {
      memoryCacheByHost.delete(event.key)
    }
  })
}
