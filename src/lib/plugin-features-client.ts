import { useEffect, useSyncExternalStore } from 'react'
import { globalAgentSseClient } from './global-agent-sse-client'

type PluginFeaturesSnapshot = {
  loaded: boolean
  enabledFeatures: ReadonlyArray<string>
  pluginsRevision: number
}

const INITIAL_SNAPSHOT: PluginFeaturesSnapshot = {
  loaded: false,
  enabledFeatures: [],
  pluginsRevision: 0,
}

let snapshot: PluginFeaturesSnapshot = INITIAL_SNAPSHOT
let storeVersion = 0
let loadPromise: Promise<void> | null = null
let sseUnsubscribe: (() => void) | null = null
const listeners = new Set<() => void>()

function emit() {
  storeVersion += 1
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // Ignore failing subscriber so others continue receiving updates.
    }
  }
}

function normalizeFeatures(features: unknown): string[] {
  if (!Array.isArray(features)) return []
  const unique = new Set<string>()
  for (const item of features) {
    if (typeof item === 'string' && item.trim()) unique.add(item.trim())
  }
  return Array.from(unique).sort()
}

function sameFeatures(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index])
}

function ensureSseSubscription() {
  if (sseUnsubscribe || typeof window === 'undefined' || typeof EventSource === 'undefined') return
  sseUnsubscribe = globalAgentSseClient.subscribeAll('', (event) => {
    if (event?.type !== 'plugins_changed') return
    const nextRevision = Number(event.pluginsRevision)
    applyPluginFeaturesSnapshot(
      Array.isArray(event.enabledFeatures) ? event.enabledFeatures : [],
      Number.isFinite(nextRevision) ? nextRevision : snapshot.pluginsRevision + 1,
    )
  })
}

/** Applies a fresh plugin feature snapshot while ignoring stale out-of-order revisions. */
export function applyPluginFeaturesSnapshot(enabledFeatures: unknown, pluginsRevision?: number): void {
  const normalized = normalizeFeatures(enabledFeatures)
  const incomingRevision = Number.isFinite(pluginsRevision) ? Number(pluginsRevision) : snapshot.pluginsRevision
  if (snapshot.loaded && incomingRevision > 0 && incomingRevision < snapshot.pluginsRevision) {
    return
  }
  const changed = !snapshot.loaded
    || incomingRevision !== snapshot.pluginsRevision
    || !sameFeatures(snapshot.enabledFeatures, normalized)
  snapshot = {
    loaded: true,
    enabledFeatures: normalized,
    pluginsRevision: Math.max(snapshot.pluginsRevision, incomingRevision),
  }
  if (changed) emit()
}

/** Fetches the active enabled plugin features from the backend. */
export async function loadPluginFeatures(force = false): Promise<void> {
  if (snapshot.loaded && !force) return
  if (loadPromise) return loadPromise
  const requestRevision = snapshot.pluginsRevision
  loadPromise = (async () => {
    try {
      const response = await fetch('/api/plugins/features', { headers: { accept: 'application/json' } })
      if (!response.ok) return
      const data = await response.json() as { enabledFeatures?: unknown; pluginsRevision?: unknown }
      const revision = Number(data?.pluginsRevision)
      if (snapshot.pluginsRevision > requestRevision && (!Number.isFinite(revision) || revision < snapshot.pluginsRevision)) {
        return
      }
      applyPluginFeaturesSnapshot(data?.enabledFeatures, Number.isFinite(revision) ? revision : undefined)
    } catch {
      if (!snapshot.loaded) {
        snapshot = { ...snapshot, loaded: true }
        emit()
      }
    } finally {
      loadPromise = null
    }
  })()
  return loadPromise
}

/** Forces a reload of enabled plugin features. */
export async function refreshPluginFeatures(): Promise<void> {
  await loadPluginFeatures(true)
}

/** Subscribes a listener to plugin feature state changes. */
export function subscribePluginFeatures(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Returns whether a plugin feature is currently enabled in the cached snapshot. */
export function isPluginFeatureEnabledSync(featureName: string): boolean {
  return snapshot.enabledFeatures.includes(featureName)
}

/** Resets cached plugin feature state for tests. */
export function resetPluginFeaturesForTest(): void {
  snapshot = INITIAL_SNAPSHOT
  loadPromise = null
  if (sseUnsubscribe) {
    sseUnsubscribe()
    sseUnsubscribe = null
  }
  emit()
}

function getVersion(): number {
  return storeVersion
}

/** React hook that subscribes to whether a plugin feature is currently enabled. */
export function usePluginFeatureEnabled(featureName: string): boolean {
  useSyncExternalStore(subscribePluginFeatures, getVersion, () => 0)
  useEffect(() => {
    ensureSseSubscription()
    void loadPluginFeatures(false)
  }, [])
  return snapshot.enabledFeatures.includes(featureName)
}
