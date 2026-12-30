import { getActiveLanHost } from '@/lib/lan-host-context'
import {
  normalizePersistedPanelTabs,
  readPersistedPanelTabs,
  serializePanelTabs,
  writePersistedInspectorOpen,
  writePersistedPanelTabs,
  type PersistedWorkspaceInspectorTabs,
  type WorkspacePanelTab,
} from './workspace-inspector-tabs'

const SAVE_DEBOUNCE_MS = 250
const MAX_KEEPALIVE_BYTES = 56 * 1024

export type SessionInspectorSnapshot = {
  open: boolean
  tabs: WorkspacePanelTab[]
  activePanelTabId?: string
  readerNavigationVisible: boolean
}

type SessionInspectorPatch = {
  open?: boolean
  tabs?: WorkspacePanelTab[]
  activePanelTabId?: string
  readerNavigationVisible?: boolean
}

type PendingSaveEntry = {
  sessionId: string
  projectId: string
  payload: PersistedWorkspaceInspectorTabs & { open: boolean }
  timer: ReturnType<typeof setTimeout> | null
}

type Listener = (sessionId: string, snapshot: SessionInspectorSnapshot) => void

function hostScopePrefix(): string {
  const hostId = getActiveLanHost()?.id
  return hostId ? `lan:${hostId}:` : 'local:'
}

function scopedKey(sessionId: string): string {
  return `${hostScopePrefix()}${sessionId}`
}

function byteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  return text.length * 2
}

/** 从服务端读取指定会话落盘的右侧工作区面板状态。 */
export async function fetchSessionInspectorState(
  sessionId: string,
  options: { signal?: AbortSignal; fetchFn?: typeof fetch } = {},
): Promise<SessionInspectorSnapshot | null> {
  const normalizedId = sessionId.trim()
  if (!normalizedId) return null
  const fetchImpl = options.fetchFn ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') return null
  try {
    const response = await fetchImpl(`/api/inspector-state?sessionId=${encodeURIComponent(normalizedId)}`, {
      cache: 'no-store',
      signal: options.signal,
    })
    if (!response.ok) return null
    const payload = await response.json().catch(() => null) as {
      state?: Partial<PersistedWorkspaceInspectorTabs> | null
    } | null
    const state = payload?.state
    if (!state || typeof state !== 'object') return null
    const tabs = normalizePersistedPanelTabs(state.tabs, normalizedId)
    const activePanelTabId = typeof state.activePanelTabId === 'string' && tabs.some((tab) => tab.id === state.activePanelTabId)
      ? state.activePanelTabId
      : tabs[0]?.id
    return {
      open: state.open === true,
      tabs,
      ...(activePanelTabId ? { activePanelTabId } : {}),
      readerNavigationVisible: state.readerNavigationVisible !== false,
    }
  } catch {
    return null
  }
}

/** 将右侧工作区面板完整状态保存到服务端 SQLite。 */
export async function saveSessionInspectorState(
  sessionId: string,
  state: PersistedWorkspaceInspectorTabs & { open: boolean },
  options: { keepalive?: boolean; fetchFn?: typeof fetch } = {},
): Promise<boolean> {
  const normalizedId = sessionId.trim()
  if (!normalizedId) return false
  const fetchImpl = options.fetchFn ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') return false
  const body = JSON.stringify({
    sessionId: normalizedId,
    open: state.open === true,
    tabs: state.tabs,
    ...(state.activePanelTabId ? { activePanelTabId: state.activePanelTabId } : {}),
    readerNavigationVisible: state.readerNavigationVisible !== false,
  })
  const useKeepalive = options.keepalive === true && byteLength(body) <= MAX_KEEPALIVE_BYTES
  try {
    const response = await fetchImpl('/api/inspector-state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body,
      ...(useKeepalive ? { keepalive: true } : {}),
    })
    return response.ok
  } catch {
    return false
  }
}

/**
 * 跨组件共享的右侧面板服务端同步协调器：
 * - 合并 App（open）与 WorkspaceInspector（tabs）的局部写入，避免整表互相覆盖；
 * - 同会话 GET 去重，并按 localWriteVersion 防止旧 GET 响应覆盖本地新改动；
 * - 250ms 防抖写入，卸载 / 切会话 / pagehide 时立即同步 flush。
 */
export function createSessionInspectorStateStore(options: {
  debounceMs?: number
  fetchState?: typeof fetchSessionInspectorState
  saveState?: typeof saveSessionInspectorState
} = {}) {
  const debounceMs = options.debounceMs ?? SAVE_DEBOUNCE_MS
  const fetchState = options.fetchState ?? fetchSessionInspectorState
  const saveState = options.saveState ?? saveSessionInspectorState

  const snapshots = new Map<string, SessionInspectorSnapshot>()
  const inFlightHydrates = new Map<string, Promise<SessionInspectorSnapshot | null>>()
  const hydratedKeys = new Set<string>()
  const localWriteVersions = new Map<string, number>()
  const pendingSaves = new Map<string, PendingSaveEntry>()
  const listeners = new Set<Listener>()

  function notify(sessionId: string, snapshot: SessionInspectorSnapshot) {
    for (const listener of listeners) {
      try {
        listener(sessionId, snapshot)
      } catch {
        // 单个订阅异常不影响其余消费方。
      }
    }
  }

  function getCachedSnapshot(projectId: string, sessionId: string): SessionInspectorSnapshot | null {
    const key = scopedKey(sessionId)
    const cached = snapshots.get(key)
    if (cached) return cached
    const local = readPersistedPanelTabs(projectId, sessionId)
    if (local.tabs.length === 0 && local.open === undefined && local.readerNavigationVisible === true) {
      return null
    }
    const snapshot: SessionInspectorSnapshot = {
      open: local.open === true,
      tabs: local.tabs,
      ...(local.activePanelTabId ? { activePanelTabId: local.activePanelTabId } : {}),
      readerNavigationVisible: local.readerNavigationVisible !== false,
    }
    snapshots.set(key, snapshot)
    return snapshot
  }

  function flushSession(sessionId: string, keepalive = true): Promise<boolean> {
    const key = scopedKey(sessionId)
    const pending = pendingSaves.get(key)
    if (!pending) return Promise.resolve(false)
    if (pending.timer !== null) {
      clearTimeout(pending.timer)
      pending.timer = null
    }
    pendingSaves.delete(key)
    return saveState(pending.sessionId, pending.payload, { keepalive })
  }

  function flushAll(keepalive = true): Promise<boolean[]> {
    const entries = Array.from(pendingSaves.values())
    pendingSaves.clear()
    return Promise.all(entries.map((entry) => {
      if (entry.timer !== null) clearTimeout(entry.timer)
      return saveState(entry.sessionId, entry.payload, { keepalive })
    }))
  }

  function patchState(projectId: string, sessionId: string, patch: SessionInspectorPatch): SessionInspectorSnapshot {
    const key = scopedKey(sessionId)
    const base = getCachedSnapshot(projectId, sessionId) ?? {
      open: false,
      tabs: [],
      readerNavigationVisible: true,
    }
    const nextTabs = patch.tabs !== undefined ? patch.tabs : base.tabs
    const nextReaderNav = patch.readerNavigationVisible !== undefined
      ? patch.readerNavigationVisible
      : base.readerNavigationVisible
    const candidateActive = patch.tabs !== undefined || patch.activePanelTabId !== undefined
      ? patch.activePanelTabId
      : base.activePanelTabId
    const nextActive = candidateActive && nextTabs.some((tab) => tab.id === candidateActive)
      ? candidateActive
      : nextTabs[0]?.id
    const nextOpen = patch.open !== undefined ? patch.open : base.open
    const nextSnapshot: SessionInspectorSnapshot = {
      open: nextOpen,
      tabs: nextTabs,
      ...(nextActive ? { activePanelTabId: nextActive } : {}),
      readerNavigationVisible: nextReaderNav,
    }
    snapshots.set(key, nextSnapshot)
    hydratedKeys.add(key)
    localWriteVersions.set(key, (localWriteVersions.get(key) ?? 0) + 1)

    if (patch.tabs !== undefined || patch.activePanelTabId !== undefined || patch.readerNavigationVisible !== undefined) {
      writePersistedPanelTabs(projectId, sessionId, nextTabs, nextActive, nextReaderNav, undefined, nextOpen)
    } else if (patch.open !== undefined) {
      writePersistedInspectorOpen(projectId, sessionId, nextOpen)
    }

    const serialized = serializePanelTabs(nextTabs, nextActive, nextReaderNav, nextOpen)
    const payload: PersistedWorkspaceInspectorTabs & { open: boolean } = {
      ...serialized,
      open: nextOpen,
    }
    const existingPending = pendingSaves.get(key)
    if (existingPending?.timer !== null && existingPending?.timer !== undefined) {
      clearTimeout(existingPending.timer)
    }
    const entry: PendingSaveEntry = {
      sessionId,
      projectId,
      payload,
      timer: setTimeout(() => {
        if (pendingSaves.get(key) !== entry) return
        pendingSaves.delete(key)
        void saveState(sessionId, payload, { keepalive: false })
      }, debounceMs),
    }
    pendingSaves.set(key, entry)
    return nextSnapshot
  }

  function hydrateSession(
    projectId: string,
    sessionId: string,
    options: { force?: boolean } = {},
  ): Promise<SessionInspectorSnapshot | null> {
    const key = scopedKey(sessionId)
    if (!options.force && hydratedKeys.has(key)) {
      return Promise.resolve(snapshots.get(key) ?? null)
    }
    const existingInFlight = inFlightHydrates.get(key)
    if (existingInFlight) return existingInFlight

    const versionBeforeFetch = localWriteVersions.get(key) ?? 0
    const promise = fetchState(sessionId).then((remote) => {
      inFlightHydrates.delete(key)
      // 若请求期间本地已经发生了更新，丢弃迟到的服务端快照，避免覆盖用户最新操作。
      if ((localWriteVersions.get(key) ?? 0) !== versionBeforeFetch) {
        return snapshots.get(key) ?? null
      }
      hydratedKeys.add(key)
      if (!remote) return snapshots.get(key) ?? null
      snapshots.set(key, remote)
      writePersistedPanelTabs(
        projectId,
        sessionId,
        remote.tabs,
        remote.activePanelTabId,
        remote.readerNavigationVisible,
        undefined,
        remote.open,
      )
      notify(sessionId, remote)
      return remote
    }).catch(() => {
      inFlightHydrates.delete(key)
      return null
    })
    inFlightHydrates.set(key, promise)
    return promise
  }

  function subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  function clearMemoryCache() {
    for (const entry of pendingSaves.values()) {
      if (entry.timer !== null) clearTimeout(entry.timer)
    }
    pendingSaves.clear()
    snapshots.clear()
    inFlightHydrates.clear()
    hydratedKeys.clear()
    localWriteVersions.clear()
  }

  return {
    getCachedSnapshot,
    patchState,
    hydrateSession,
    flushSession,
    flushAll,
    subscribe,
    clearMemoryCache,
  }
}

export const sessionInspectorStateStore = createSessionInspectorStateStore()

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const flushOnLeave = () => {
    void sessionInspectorStateStore.flushAll(true)
  }
  window.addEventListener('pagehide', flushOnLeave)
  window.addEventListener('beforeunload', flushOnLeave)
}
