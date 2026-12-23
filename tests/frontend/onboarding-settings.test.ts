import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppStorage } from '@/storage'
import {
  applyOnboardingSettingsValue,
  DEFAULT_ONBOARDING_SETTINGS,
  getCachedOnboardingSettings,
  loadOnboardingSettings,
  normalizeOnboardingSettings,
  ONBOARDING_GUIDE_VERSION,
  ONBOARDING_SETTINGS_KEY,
  resetOnboardingBroadcastChannel,
  saveOnboardingSettings,
  shouldShowFirstUseGuide,
  subscribeOnboardingSettings,
} from '../../src/lib/onboarding-settings'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function createStorage(overrides: {
  get?: (key: string) => Promise<unknown>
  set?: (key: string, value: unknown) => Promise<void>
} = {}): AppStorage {
  return {
    settings: {
      get: overrides.get ?? (async () => undefined),
      set: overrides.set ?? (async () => undefined),
    },
  } as unknown as AppStorage
}

describe('onboarding-settings persistence & concurrency guards', () => {
  beforeEach(() => {
    applyOnboardingSettingsValue(DEFAULT_ONBOARDING_SETTINGS)
  })

  afterEach(() => {
    resetOnboardingBroadcastChannel()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('normalizes invalid, missing, and valid values safely', () => {
    expect(normalizeOnboardingSettings(null)).toEqual(DEFAULT_ONBOARDING_SETTINGS)
    expect(normalizeOnboardingSettings([])).toEqual(DEFAULT_ONBOARDING_SETTINGS)
    expect(normalizeOnboardingSettings({ version: 0, firstUseGuideDismissed: 'yes' })).toEqual({
      version: ONBOARDING_GUIDE_VERSION,
      firstUseGuideDismissed: false,
    })
    expect(normalizeOnboardingSettings({ version: 2.8, firstUseGuideDismissed: true })).toEqual({
      version: 2,
      firstUseGuideDismissed: true,
    })
  })

  it('persists dismissal, notifies subscribers immediately, and broadcasts across tabs', async () => {
    const posted: unknown[] = []
    class MockBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      postMessage(data: unknown) { posted.push(data) }
    }
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)

    const setSpy = vi.fn(async () => undefined)
    const storage = createStorage({ set: setSpy })
    const listener = vi.fn()
    const unsubscribe = subscribeOnboardingSettings(listener)

    const next = { version: ONBOARDING_GUIDE_VERSION, firstUseGuideDismissed: true }
    const promise = saveOnboardingSettings(storage, next)
    expect(getCachedOnboardingSettings()).toEqual(next)
    expect(listener).toHaveBeenCalledTimes(1)

    await promise
    expect(setSpy).toHaveBeenCalledWith(ONBOARDING_SETTINGS_KEY, next)
    expect(posted).toEqual([next])
    unsubscribe()
  })

  it('prevents a late-arriving load from overwriting a newer save', async () => {
    const slowLoad = deferred<unknown>()
    const storage = createStorage({
      get: () => slowLoad.promise,
      set: async () => undefined,
    })

    const loadPromise = loadOnboardingSettings(storage)
    await saveOnboardingSettings(storage, {
      version: ONBOARDING_GUIDE_VERSION,
      firstUseGuideDismissed: true,
    })

    slowLoad.resolve({ version: ONBOARDING_GUIDE_VERSION, firstUseGuideDismissed: false })
    const result = await loadPromise

    expect(result.firstUseGuideDismissed).toBe(true)
    expect(getCachedOnboardingSettings().firstUseGuideDismissed).toBe(true)
  })

  it('prevents an out-of-order older save from overwriting cache or broadcasting stale value', async () => {
    const posted: unknown[] = []
    class MockBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null
      postMessage(data: unknown) { posted.push(data) }
    }
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)

    const firstWrite = deferred<void>()
    const secondWrite = deferred<void>()
    let callCount = 0
    const storage = createStorage({
      set: () => {
        callCount += 1
        return callCount === 1 ? firstWrite.promise : secondWrite.promise
      },
    })

    const oldSave = saveOnboardingSettings(storage, {
      version: ONBOARDING_GUIDE_VERSION,
      firstUseGuideDismissed: false,
    })
    const newSave = saveOnboardingSettings(storage, {
      version: ONBOARDING_GUIDE_VERSION,
      firstUseGuideDismissed: true,
    })

    secondWrite.resolve()
    await newSave
    expect(getCachedOnboardingSettings().firstUseGuideDismissed).toBe(true)

    firstWrite.resolve()
    await oldSave
    expect(getCachedOnboardingSettings().firstUseGuideDismissed).toBe(true)
    expect(posted).toEqual([
      { version: ONBOARDING_GUIDE_VERSION, firstUseGuideDismissed: true },
    ])
  })

  it('gates first-use guide visibility across empty state, botMode, trace, sessions, and dismissal', () => {
    const base = {
      hasStorage: true,
      onboardingLatched: true,
      persistedDismissed: false,
      sessionDismissed: false,
      showNewChatEmptyState: true,
      botMode: false,
      conversationView: 'chat' as const,
      hasSessions: false,
    }

    expect(shouldShowFirstUseGuide(base)).toBe(true)
    expect(shouldShowFirstUseGuide({ ...base, onboardingLatched: false })).toBe(false)
    expect(shouldShowFirstUseGuide({ ...base, persistedDismissed: true })).toBe(false)
    expect(shouldShowFirstUseGuide({ ...base, sessionDismissed: true })).toBe(false)
    expect(shouldShowFirstUseGuide({ ...base, showNewChatEmptyState: false })).toBe(false)
    expect(shouldShowFirstUseGuide({ ...base, botMode: true })).toBe(false)
    expect(shouldShowFirstUseGuide({ ...base, conversationView: 'trace' })).toBe(false)
    expect(shouldShowFirstUseGuide({ ...base, hasSessions: true })).toBe(false)
  })
})
