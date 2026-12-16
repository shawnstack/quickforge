import { getCrossTabSyncSourceId } from '@/lib/cross-tab-events'

const SYNC_CHANNEL_NAME = 'quickforge-sync'
const PROVIDER_KEYS_CHANGED_MESSAGE = 'provider-keys-changed'

type ProviderKeysSyncMessage = {
  type: typeof PROVIDER_KEYS_CHANGED_MESSAGE
  sourceTabId: string
  timestamp: number
}

type UnrefableBroadcastChannel = BroadcastChannel & { unref?: () => void }

const providerKeysCache = new Map<string, string | null>()
const providerKeysInFlight = new Map<string, Promise<string | null>>()
const providerKeyVersions = new Map<string, number>()
let cacheEpoch = 0
let syncChannel: UnrefableBroadcastChannel | null | undefined

function getProviderKeyVersion(provider: string): number {
  return providerKeyVersions.get(provider) ?? 0
}

function bumpProviderKeyVersion(provider: string): number {
  const next = getProviderKeyVersion(provider) + 1
  providerKeyVersions.set(provider, next)
  return next
}

function handleSyncMessage(event: MessageEvent<ProviderKeysSyncMessage>) {
  try {
    const message = event.data
    if (!message || message.sourceTabId === getCrossTabSyncSourceId()) return
    if (message.type === PROVIDER_KEYS_CHANGED_MESSAGE) clearProviderKeysCache()
  } catch {
    // 监听器异常静默，不影响通道
  }
}

/** 惰性建立 quickforge-sync 监听；BroadcastChannel 不可用返回 null 静默降级。 */
function getSyncChannel(): UnrefableBroadcastChannel | null {
  if (syncChannel !== undefined) return syncChannel
  try {
    if (typeof BroadcastChannel === 'undefined') {
      syncChannel = null
      return null
    }
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME) as UnrefableBroadcastChannel
    channel.addEventListener('message', handleSyncMessage)
    try {
      channel.unref?.()
    } catch {
      // unref 失败不影响广播语义
    }
    syncChannel = channel
  } catch {
    syncChannel = null
  }
  return syncChannel
}

/** 读取缓存值：undefined=未缓存，null=已确认无 key。 */
export function getCachedProviderKey(provider: string): string | null | undefined {
  return providerKeysCache.get(provider)
}

/** 写入缓存值（含 null=确认无 key）；同时确保跨标签监听已建立。 */
export function rememberCachedProviderKey(provider: string, value: string | null): void {
  bumpProviderKeyVersion(provider)
  providerKeysCache.set(provider, value)
  providerKeysInFlight.delete(provider)
  getSyncChannel()
}

/** delete 写穿：把 provider 标记为已确认无 key。 */
export function forgetCachedProviderKey(provider: string): void {
  bumpProviderKeyVersion(provider)
  providerKeysCache.set(provider, null)
  providerKeysInFlight.delete(provider)
  getSyncChannel()
}

/**
 * 查缓存→并发去重→load→回填。同 provider 并发 miss 只发一次 load；
 * load 抛错不缓存（in-flight 表在 finally 清理，允许重试）。
 */
export async function resolveProviderKeyThroughCache(
  provider: string,
  load: () => Promise<string | null>,
): Promise<string | null> {
  const cached = providerKeysCache.get(provider)
  if (cached !== undefined) return cached
  const inFlight = providerKeysInFlight.get(provider)
  if (inFlight) return inFlight
  const requestEpoch = cacheEpoch
  const requestVersion = getProviderKeyVersion(provider)
  let loadPromise: Promise<string | null>
  try {
    loadPromise = load()
  } catch (error) {
    return Promise.reject(error)
  }
  const pendingRef: { promise: Promise<string | null> | null } = { promise: null }
  const pending = (async () => {
    try {
      const value = await loadPromise
      if (
        cacheEpoch === requestEpoch
        && getProviderKeyVersion(provider) === requestVersion
        && providerKeysInFlight.get(provider) === pendingRef.promise
      ) {
        providerKeysCache.set(provider, value)
        getSyncChannel()
        return value
      }
      const latest = providerKeysCache.get(provider)
      return latest !== undefined ? latest : value
    } finally {
      if (providerKeysInFlight.get(provider) === pendingRef.promise) {
        providerKeysInFlight.delete(provider)
      }
    }
  })()
  pendingRef.promise = pending
  providerKeysInFlight.set(provider, pending)
  return pending
}

/** 清空缓存（含 in-flight 表与同步通道）；备份导入/跨标签失效/整表 clear 用。 */
export function clearProviderKeysCache(): void {
  cacheEpoch += 1
  providerKeysCache.clear()
  providerKeysInFlight.clear()
  providerKeyVersions.clear()
  if (syncChannel) {
    try {
      syncChannel.close()
    } catch {
      // 关闭失败静默
    }
  }
  syncChannel = undefined
}

/** 广播 provider keys 变更；通道不可用/发送失败静默降级。 */
export function broadcastProviderKeysChanged(): void {
  try {
    getSyncChannel()?.postMessage({
      type: PROVIDER_KEYS_CHANGED_MESSAGE,
      sourceTabId: getCrossTabSyncSourceId(),
      timestamp: Date.now(),
    } satisfies ProviderKeysSyncMessage)
  } catch {
    // 广播失败不影响调用方语义
  }
}
