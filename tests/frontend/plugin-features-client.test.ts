import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyPluginFeaturesSnapshot,
  isPluginFeatureEnabledSync,
  loadPluginFeatures,
  resetPluginFeaturesForTest,
} from '../../src/lib/plugin-features-client'

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('plugin-features-client boot baseline reset and cold-start recovery', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    resetPluginFeaturesForTest()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    resetPluginFeaturesForTest()
    vi.restoreAllMocks()
  })

  it('resets revision baseline when serverBootId changes after restart while still rejecting stale revisions from the same boot', () => {
    applyPluginFeaturesSnapshot(['inline-cards'], 5, 'boot-a')
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(true)

    applyPluginFeaturesSnapshot(['stale-same-boot'], 2, 'boot-a')
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(true)
    expect(isPluginFeatureEnabledSync('stale-same-boot')).toBe(false)

    applyPluginFeaturesSnapshot(['stale-legacy-shape'], 3)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(true)
    expect(isPluginFeatureEnabledSync('stale-legacy-shape')).toBe(false)

    applyPluginFeaturesSnapshot(['restarted-feature'], 1, 'boot-b')
    expect(isPluginFeatureEnabledSync('restarted-feature')).toBe(true)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(false)

    applyPluginFeaturesSnapshot(['newer-on-boot-b'], 2, 'boot-b')
    expect(isPluginFeatureEnabledSync('newer-on-boot-b')).toBe(true)

    applyPluginFeaturesSnapshot(['stale-on-boot-b'], 1, 'boot-b')
    expect(isPluginFeatureEnabledSync('newer-on-boot-b')).toBe(true)
    expect(isPluginFeatureEnabledSync('stale-on-boot-b')).toBe(false)
  })

  it('accepts restarted server snapshots from /api/plugins/features and drops late responses from an older boot', async () => {
    applyPluginFeaturesSnapshot(['inline-cards'], 4, 'boot-1')

    globalThis.fetch = vi.fn(async () => jsonResponse({
      enabledFeatures: ['post-restart'],
      pluginsRevision: 1,
      serverBootId: 'boot-2',
    })) as unknown as typeof fetch

    await loadPluginFeatures(true)
    expect(isPluginFeatureEnabledSync('post-restart')).toBe(true)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(false)

    const slowOldBootFetch = deferred<Response>()
    globalThis.fetch = vi.fn(() => slowOldBootFetch.promise) as unknown as typeof fetch

    const inFlight = loadPluginFeatures(true)
    applyPluginFeaturesSnapshot(['boot-3-feature'], 1, 'boot-3')
    slowOldBootFetch.resolve(jsonResponse({
      enabledFeatures: ['stale-boot-2'],
      pluginsRevision: 9,
      serverBootId: 'boot-2',
    }))
    await inFlight

    expect(isPluginFeatureEnabledSync('boot-3-feature')).toBe(true)
    expect(isPluginFeatureEnabledSync('stale-boot-2')).toBe(false)
  })

  it('does not lock loaded state on cold-start network failure so subsequent loadPluginFeatures(false) recovers', async () => {
    let attempts = 0
    globalThis.fetch = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) {
        throw new TypeError('Failed to fetch')
      }
      return jsonResponse({
        enabledFeatures: ['inline-cards'],
        pluginsRevision: 1,
        serverBootId: 'boot-recover',
      })
    }) as unknown as typeof fetch

    await loadPluginFeatures(false)
    expect(attempts).toBe(1)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(false)

    await loadPluginFeatures(false)
    expect(attempts).toBe(2)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(true)

    await loadPluginFeatures(false)
    expect(attempts).toBe(2)
  })
})
