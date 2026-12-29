import { getActiveLanHost } from '@/lib/lan-host-context'

const STORAGE_KEY_PREFIX = 'quickforge:api-cache:v1:'
const SCHEMA_VERSION = 1
const MAX_PERSISTED_BYTES = 256 * 1024

type ApiCacheEntry<T> = {
  v: number
  cachedAt: number
  value: T
}

const memoryCache = new Map<string, ApiCacheEntry<unknown>>()

function activeHostScope(): string {
  const hostId = getActiveLanHost()?.id
  return hostId ? `lan:${hostId}:` : ''
}

function scopedCacheKey(key: string): string {
  return `${activeHostScope()}${key}`
}

function storageKeyFor(scopedKey: string) {
  return `${STORAGE_KEY_PREFIX}${scopedKey}`
}

function isFresh(entry: ApiCacheEntry<unknown> | null | undefined, ttlMs: number): entry is ApiCacheEntry<unknown> {
  return entry !== null && entry !== undefined && Date.now() - entry.cachedAt <= ttlMs
}

function readPersisted<T>(scopedKey: string): ApiCacheEntry<T> | null {
  try {
    const raw = globalThis.localStorage?.getItem(storageKeyFor(scopedKey))
    if (!raw) return null
    const parsed = JSON.parse(raw) as ApiCacheEntry<T>
    if (parsed.v !== SCHEMA_VERSION) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * 读取未过期的缓存条目；无有效缓存返回 null。按当前局域网主机隔离命名空间。
 */
export function readApiCache<T>(key: string, ttlMs: number): T | null {
  const scopedKey = scopedCacheKey(key)
  const memoryEntry = memoryCache.get(scopedKey) as ApiCacheEntry<T> | undefined
  if (isFresh(memoryEntry, ttlMs)) return memoryEntry.value
  if (memoryEntry) memoryCache.delete(scopedKey)

  const persisted = readPersisted<T>(scopedKey)
  if (!isFresh(persisted, ttlMs)) {
    if (persisted) {
      try {
        globalThis.localStorage?.removeItem(storageKeyFor(scopedKey))
      } catch {
        // 忽略
      }
    }
    return null
  }
  memoryCache.set(scopedKey, persisted as ApiCacheEntry<unknown>)
  return persisted.value
}

/**
 * 写入缓存（内存 + localStorage）。localStorage 仅在数据量可接受时写入。
 */
export function writeApiCache(key: string, value: unknown): void {
  const scopedKey = scopedCacheKey(key)
  const entry: ApiCacheEntry<unknown> = { v: SCHEMA_VERSION, cachedAt: Date.now(), value }
  memoryCache.set(scopedKey, entry)
  try {
    const serialized = JSON.stringify(entry)
    if (serialized.length <= MAX_PERSISTED_BYTES) {
      globalThis.localStorage?.setItem(storageKeyFor(scopedKey), serialized)
    }
  } catch {
    // 存储不可用（隐私模式等）时仅保留内存副本
  }
}

/**
 * 按精确 key 或正则匹配失效当前主机作用域内的缓存（内存 + localStorage）。
 */
export function invalidateApiCache(pattern: string | RegExp): void {
  const scope = activeHostScope()
  const matches = (scopedKey: string) => {
    if (scope) {
      if (!scopedKey.startsWith(scope)) return false
      const logicalKey = scopedKey.slice(scope.length)
      return typeof pattern === 'string' ? logicalKey === pattern : pattern.test(logicalKey)
    }
    if (scopedKey.startsWith('lan:')) return false
    return typeof pattern === 'string' ? scopedKey === pattern : pattern.test(scopedKey)
  }
  for (const scopedKey of [...memoryCache.keys()]) {
    if (!matches(scopedKey)) continue
    memoryCache.delete(scopedKey)
    try {
      globalThis.localStorage?.removeItem(storageKeyFor(scopedKey))
    } catch {
      // 忽略
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key && event.key.startsWith(STORAGE_KEY_PREFIX)) {
      memoryCache.delete(event.key.slice(STORAGE_KEY_PREFIX.length))
    }
  })
}
