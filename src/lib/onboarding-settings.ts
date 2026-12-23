import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'

export const ONBOARDING_SETTINGS_KEY = 'onboarding-settings'
export const ONBOARDING_GUIDE_VERSION = 1
const ONBOARDING_BROADCAST_CHANNEL = 'quickforge-onboarding-settings'

export type OnboardingSettings = {
  version: number
  firstUseGuideDismissed: boolean
}

export const DEFAULT_ONBOARDING_SETTINGS: OnboardingSettings = {
  version: ONBOARDING_GUIDE_VERSION,
  firstUseGuideDismissed: false,
}

export type FirstUseGuideVisibilityParams = {
  hasStorage: boolean
  onboardingLatched: boolean
  persistedDismissed: boolean
  sessionDismissed: boolean
  showNewChatEmptyState: boolean
  botMode: boolean
  conversationView: 'chat' | 'trace'
  hasSessions: boolean
}

let cachedOnboardingSettings: OnboardingSettings = { ...DEFAULT_ONBOARDING_SETTINGS }
let latestWriteSeq = 0
let latestLoadSeq = 0
let cacheVersion = 0

type OnboardingSettingsListener = () => void
const onboardingSettingsListeners = new Set<OnboardingSettingsListener>()

let broadcastChannel: BroadcastChannel | null = null

/** 将持久化或外部输入的新手引导设置归一化为合法结构。 */
export function normalizeOnboardingSettings(value: unknown): OnboardingSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_ONBOARDING_SETTINGS }
  }
  const source = value as Partial<OnboardingSettings>
  const version = typeof source.version === 'number' && Number.isFinite(source.version) && source.version >= 1
    ? Math.floor(source.version)
    : ONBOARDING_GUIDE_VERSION
  return {
    version,
    firstUseGuideDismissed: source.firstUseGuideDismissed === true,
  }
}

/** 判定当前是否应在新对话空态中展示首次使用轻引导清单。 */
export function shouldShowFirstUseGuide(params: FirstUseGuideVisibilityParams): boolean {
  return params.hasStorage
    && params.onboardingLatched
    && !params.persistedDismissed
    && !params.sessionDismissed
    && params.showNewChatEmptyState
    && !params.botMode
    && params.conversationView !== 'trace'
    && !params.hasSessions
}

function writeCache(settings: OnboardingSettings): OnboardingSettings {
  cacheVersion += 1
  cachedOnboardingSettings = settings
  for (const listener of [...onboardingSettingsListeners]) listener()
  return settings
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return broadcastChannel
  try {
    broadcastChannel = new BroadcastChannel(ONBOARDING_BROADCAST_CHANNEL)
    broadcastChannel.onmessage = (event: MessageEvent) => {
      latestWriteSeq += 1
      writeCache(normalizeOnboardingSettings(event.data))
    }
  } catch {
    broadcastChannel = null
  }
  return broadcastChannel
}

/** 读取当前内存缓存的新手引导设置。 */
export function getCachedOnboardingSettings(): OnboardingSettings {
  return cachedOnboardingSettings
}

/** 订阅新手引导设置变更，保证关闭状态即时生效且跨标签页同步。 */
export function subscribeOnboardingSettings(listener: OnboardingSettingsListener): () => void {
  ensureBroadcastChannel()
  onboardingSettingsListeners.add(listener)
  return () => {
    onboardingSettingsListeners.delete(listener)
  }
}

/** React 组件读取并订阅新手引导持久化状态。 */
export function useOnboardingSettings(): OnboardingSettings {
  return useSyncExternalStore(
    subscribeOnboardingSettings,
    getCachedOnboardingSettings,
    getCachedOnboardingSettings,
  )
}

/** 从本地存储加载新手引导状态，使用单调序号防止晚到旧响应覆盖新写入。 */
export async function loadOnboardingSettings(storage: AppStorage): Promise<OnboardingSettings> {
  const loadSeq = ++latestLoadSeq
  const writeSeqAtStart = latestWriteSeq
  const versionAtStart = cacheVersion
  if (!storage?.settings?.get) return writeCache({ ...DEFAULT_ONBOARDING_SETTINGS })
  const raw = await storage.settings.get<unknown>(ONBOARDING_SETTINGS_KEY)
  const normalized = normalizeOnboardingSettings(raw)
  if (loadSeq !== latestLoadSeq || writeSeqAtStart !== latestWriteSeq || versionAtStart !== cacheVersion) {
    return cachedOnboardingSettings
  }
  return writeCache(normalized)
}

/** 重置模块级跨标签页广播通道引用（供测试或环境切换后重建使用）。 */
export function resetOnboardingBroadcastChannel(): void {
  try {
    broadcastChannel?.close?.()
  } catch {
    void 0
  }
  broadcastChannel = null
}

/** 直接应用新的引导设置并推进写序号（用于外部同步或测试重置）。 */
export function applyOnboardingSettingsValue(value: unknown): OnboardingSettings {
  latestWriteSeq += 1
  return writeCache(normalizeOnboardingSettings(value))
}

/** 保存新手引导设置：先乐观更新缓存，落盘后仅在仍为最新写序号时广播。 */
export async function saveOnboardingSettings(
  storage: AppStorage,
  settings: OnboardingSettings,
): Promise<OnboardingSettings> {
  const writeSeq = ++latestWriteSeq
  const normalized = normalizeOnboardingSettings(settings)
  writeCache(normalized)
  if (storage?.settings?.set) {
    await storage.settings.set(ONBOARDING_SETTINGS_KEY, normalized)
  }
  if (writeSeq !== latestWriteSeq) {
    return cachedOnboardingSettings
  }
  try {
    ensureBroadcastChannel()?.postMessage(normalized)
  } catch {
    void 0
  }
  return normalized
}
