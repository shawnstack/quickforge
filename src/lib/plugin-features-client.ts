import { useEffect, useSyncExternalStore } from 'react'
import { globalAgentSseClient } from './global-agent-sse-client'

type PluginFeaturesSnapshot = {
  loaded: boolean
  enabledFeatures: ReadonlyArray<string>
  pluginsRevision: number
  serverBootId: string | null
}

const INITIAL_SNAPSHOT: PluginFeaturesSnapshot = {
  loaded: false,
  enabledFeatures: [],
  pluginsRevision: 0,
  serverBootId: null,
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

function normalizeBootId(bootId: unknown): string | null {
  return typeof bootId === 'string' && bootId.trim().length > 0 ? bootId.trim() : null
}

function ensureSseSubscription() {
  if (sseUnsubscribe || typeof window === 'undefined' || typeof EventSource === 'undefined') return
  sseUnsubscribe = globalAgentSseClient.subscribeAll('', (event) => {
    if (event?.type !== 'plugins_changed') return
    const nextRevision = Number(event.pluginsRevision)
    const nextBootId = normalizeBootId(event.serverBootId)
    const bootChanged = Boolean(nextBootId && snapshot.serverBootId && nextBootId !== snapshot.serverBootId)
    applyPluginFeaturesSnapshot(
      Array.isArray(event.enabledFeatures) ? event.enabledFeatures : [],
      Number.isFinite(nextRevision) ? nextRevision : (bootChanged ? 1 : snapshot.pluginsRevision + 1),
      nextBootId ?? undefined,
    )
  })
}

/** Applies a fresh plugin feature snapshot while resetting revision baseline on server restart. */
export function applyPluginFeaturesSnapshot(
  enabledFeatures: unknown,
  pluginsRevision?: number,
  serverBootId?: unknown,
): void {
  const normalized = normalizeFeatures(enabledFeatures)
  const incomingBootId = normalizeBootId(serverBootId)
  const bootChanged = Boolean(incomingBootId && snapshot.serverBootId && incomingBootId !== snapshot.serverBootId)
  const hasExplicitRevision = Number.isFinite(pluginsRevision)
  const incomingRevision = hasExplicitRevision ? Number(pluginsRevision) : (bootChanged ? 0 : snapshot.pluginsRevision)
  if (!bootChanged && snapshot.loaded && incomingRevision > 0 && incomingRevision < snapshot.pluginsRevision) {
    return
  }
  const nextBootId = bootChanged ? incomingBootId : (incomingBootId ?? snapshot.serverBootId)
  const nextRevision = bootChanged
    ? Math.max(0, incomingRevision)
    : Math.max(snapshot.pluginsRevision, incomingRevision)
  const changed = !snapshot.loaded
    || bootChanged
    || nextBootId !== snapshot.serverBootId
    || nextRevision !== snapshot.pluginsRevision
    || !sameFeatures(snapshot.enabledFeatures, normalized)
  snapshot = {
    loaded: true,
    enabledFeatures: normalized,
    pluginsRevision: nextRevision,
    serverBootId: nextBootId,
  }
  if (changed) emit()
}

/** Fetches the active enabled plugin features from the backend. */
export async function loadPluginFeatures(force = false): Promise<void> {
  if (snapshot.loaded && !force) return
  if (loadPromise) return loadPromise
  const requestRevision = snapshot.pluginsRevision
  const requestBootId = snapshot.serverBootId
  loadPromise = (async () => {
    try {
      const response = await fetch('/api/plugins/features', { headers: { accept: 'application/json' } })
      if (!response.ok) return
      const data = await response.json() as {
        enabledFeatures?: unknown
        pluginsRevision?: unknown
        serverBootId?: unknown
      }
      const revision = Number(data?.pluginsRevision)
      const incomingBootId = normalizeBootId(data?.serverBootId)
      const bootAdvancedDuringFetch = Boolean(
        snapshot.serverBootId
        && snapshot.serverBootId !== requestBootId
        && (!incomingBootId || incomingBootId === requestBootId),
      )
      if (bootAdvancedDuringFetch) return
      const isNewBoot = Boolean(
        incomingBootId
        && snapshot.serverBootId
        && incomingBootId !== snapshot.serverBootId,
      )
      if (
        !isNewBoot
        && snapshot.pluginsRevision > requestRevision
        && (!Number.isFinite(revision) || revision < snapshot.pluginsRevision)
      ) {
        return
      }
      applyPluginFeaturesSnapshot(
        data?.enabledFeatures,
        Number.isFinite(revision) ? revision : undefined,
        incomingBootId ?? undefined,
      )
    } catch {
      return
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
