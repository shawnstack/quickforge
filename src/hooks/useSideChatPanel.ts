import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Api, Model } from '@earendil-works/pi-ai'
import { SideChatAgent } from '@/components/workspace/side-chat-agent'
import { clearSideChatHistory, fetchSideChatHistory } from '@/components/workspace/side-chat-client'
import { getActiveLanHost } from '@/lib/lan-host-context'
import { buildConnectionModel, DEFAULT_CONNECTION } from '@/lib/pi-chat'

export const MAX_SIDE_CHAT_POOLED_SESSIONS = 16
const MAX_PERSISTED_DRAFTS = 40
const SIDE_CHAT_DRAFTS_STORAGE_PREFIX = 'quickforge:side-chat-drafts:v1:'

type PersistedSideChatDrafts = Record<string, { text: string; updatedAt: number }>

export type SideChatSessionEntry = {
  sessionId: string
  agent: SideChatAgent
  draft: string
  hydrated: boolean
  hydrateInFlight: boolean
}

function activeHostScope(): string {
  const hostId = getActiveLanHost()?.id
  return hostId ? `lan:${hostId}` : 'local'
}

function draftsStorageKey(): string {
  return `${SIDE_CHAT_DRAFTS_STORAGE_PREFIX}${activeHostScope()}`
}

function readDraftsMap(storage?: Pick<Storage, 'getItem'>): PersistedSideChatDrafts {
  const target = storage ?? (() => {
    try {
      return globalThis.localStorage
    } catch {
      return undefined
    }
  })()
  if (!target) return {}
  try {
    const raw = target.getItem(draftsStorageKey())
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: PersistedSideChatDrafts = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const record = value as { text?: unknown; updatedAt?: unknown }
      if (typeof record.text !== 'string' || !record.text) continue
      result[key] = {
        text: record.text,
        updatedAt: typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : 0,
      }
    }
    return result
  } catch {
    return {}
  }
}

function writeDraft(sessionId: string, text: string, storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const target = storage ?? (() => {
    try {
      return globalThis.localStorage
    } catch {
      return undefined
    }
  })()
  if (!target || !sessionId) return
  try {
    const map = readDraftsMap(target)
    if (!text) {
      delete map[sessionId]
    } else {
      map[sessionId] = { text, updatedAt: Date.now() }
    }
    const entries = Object.entries(map)
      .sort(([, left], [, right]) => right.updatedAt - left.updatedAt)
      .slice(0, MAX_PERSISTED_DRAFTS)
    if (entries.length === 0) {
      target.removeItem?.(draftsStorageKey())
      return
    }
    target.setItem(draftsStorageKey(), JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // 忽略本地配额或隐私模式异常。
  }
}

/** 按 sessionId 隔离侧聊 Agent 与草稿的 LRU 实例池；流式运行中的会话不会被驱逐。 */
export function createSideChatSessionPool(options: {
  maxEntries?: number
  createAgent?: (sessionId: string | undefined, model: Model<Api>) => SideChatAgent
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
} = {}) {
  const maxEntries = Math.max(1, options.maxEntries ?? MAX_SIDE_CHAT_POOLED_SESSIONS)
  const createAgent = options.createAgent ?? ((sessionId, model) => new SideChatAgent({ model, sessionId }))
  const entries = new Map<string, SideChatSessionEntry>()
  const fallbackEntry: SideChatSessionEntry = {
    sessionId: '',
    agent: createAgent(undefined, buildConnectionModel(DEFAULT_CONNECTION)),
    draft: '',
    hydrated: true,
    hydrateInFlight: false,
  }

  function scopedKey(sessionId: string): string {
    return `${activeHostScope()}:${sessionId}`
  }

  function evictIfNeeded(activeKey: string) {
    if (entries.size <= maxEntries) return
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries) break
      if (key === activeKey || entry.agent.state.isStreaming) continue
      entries.delete(key)
    }
  }

  function getOrCreate(sessionId: string | undefined, model: Model<Api>): SideChatSessionEntry {
    const normalized = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : ''
    if (!normalized) return fallbackEntry
    const key = scopedKey(normalized)
    const existing = entries.get(key)
    if (existing) {
      entries.delete(key)
      entries.set(key, existing)
      return existing
    }
    const drafts = readDraftsMap(options.storage)
    const entry: SideChatSessionEntry = {
      sessionId: normalized,
      agent: createAgent(normalized, model),
      draft: drafts[normalized]?.text ?? '',
      hydrated: false,
      hydrateInFlight: false,
    }
    entries.set(key, entry)
    evictIfNeeded(key)
    return entry
  }

  function getDraft(sessionId: string | undefined): string {
    const normalized = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : ''
    if (!normalized) return fallbackEntry.draft
    const entry = entries.get(scopedKey(normalized))
    if (entry) return entry.draft
    return readDraftsMap(options.storage)[normalized]?.text ?? ''
  }

  function setDraft(sessionId: string | undefined, text: string): void {
    const normalized = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : ''
    if (!normalized) {
      fallbackEntry.draft = text
      return
    }
    const entry = entries.get(scopedKey(normalized))
    if (entry) entry.draft = text
    writeDraft(normalized, text, options.storage)
  }

  function clearSession(sessionId: string | undefined): void {
    const normalized = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : ''
    if (!normalized) {
      fallbackEntry.agent.reset()
      fallbackEntry.draft = ''
      return
    }
    const entry = entries.get(scopedKey(normalized))
    if (entry) {
      entry.agent.reset()
      entry.draft = ''
      entry.hydrated = true
      entry.hydrateInFlight = false
    }
    writeDraft(normalized, '', options.storage)
  }

  function abortAll(): void {
    fallbackEntry.agent.abort()
    for (const entry of entries.values()) {
      entry.agent.abort()
    }
  }

  function size(): number {
    return entries.size
  }

  return {
    getOrCreate,
    getDraft,
    setDraft,
    clearSession,
    abortAll,
    size,
  }
}

/** Workspace Inspector 内侧聊（side chat）的宿主状态。
 *
 *  侧聊按 sessionId 隔离（LRU 实例池）并自动同步服务端 SQLite 落盘记录：
 *  切换主会话时保留历史、草稿及后台流式运行态；只有显式点击清空才重置并删除落盘记录。
 */
export function useSideChatPanel(context: {
  agent: { state: { model?: Model<Api> } } | null | undefined
  chatPanelRevision: number
  currentSessionId: string | undefined
  runtimeScopeId: string
  activeModelRef: RefObject<Model<Api>>
}) {
  const { agent, chatPanelRevision, currentSessionId, activeModelRef } = context

  const [pool] = useState(() => createSideChatSessionPool())
  const [sideChatRevision, setSideChatRevision] = useState(0)
  const bumpSideChatRevision = useCallback(() => setSideChatRevision((value) => value + 1), [])
  const currentSessionIdRef = useRef(currentSessionId)
  const hydrateGenerationRef = useRef(0)

  // 从状态池同步取当前会话对应的 SideChatAgent；切会话不再销毁旧实例。
  const [defaultModel] = useState(() => buildConnectionModel(DEFAULT_CONNECTION))
  const resolvedModel = agent?.state.model ?? defaultModel
  const currentEntry = pool.getOrCreate(currentSessionId, resolvedModel)
  const sideChatAgent = currentEntry.agent

  const sideChatInputMemory = useMemo(() => ({
    get: () => pool.getDraft(currentSessionId),
    set: (text: string) => {
      pool.setDraft(currentSessionId, text)
    },
  }), [currentSessionId, pool])

  const clearSideChat = useCallback(() => {
    const targetSessionId = currentSessionIdRef.current
    pool.clearSession(targetSessionId)
    bumpSideChatRevision()
    if (targetSessionId) {
      void clearSideChatHistory(targetSessionId)
    }
  }, [bumpSideChatRevision, pool])

  useEffect(() => {
    currentSessionIdRef.current = currentSessionId
  }, [currentSessionId])

  useEffect(() => () => pool.abortAll(), [pool])

  useEffect(() => {
    const model = agent?.state.model ?? activeModelRef.current
    sideChatAgent.setContext({ sessionId: currentSessionId, model })
  }, [activeModelRef, agent, chatPanelRevision, currentSessionId, sideChatAgent])

  // 首次切入某会话时异步从服务端 SQLite 水合侧聊历史，使用代次与 mutationVersion 防止旧响应覆盖。
  useEffect(() => {
    if (!currentSessionId) return undefined
    const entry = pool.getOrCreate(currentSessionId, activeModelRef.current)
    if (entry.hydrated || entry.hydrateInFlight) return undefined
    entry.hydrateInFlight = true
    const generation = ++hydrateGenerationRef.current
    const mutationBefore = entry.agent.getMutationVersion()
    const controller = new AbortController()

    void fetchSideChatHistory(currentSessionId, { signal: controller.signal }).then((messages) => {
      entry.hydrateInFlight = false
      if (messages === null) return
      entry.hydrated = true
      const applied = entry.agent.hydrate(messages, mutationBefore)
      if (
        applied
        && messages.length > 0
        && hydrateGenerationRef.current === generation
        && currentSessionIdRef.current === currentSessionId
      ) {
        bumpSideChatRevision()
      }
    })

    return () => {
      controller.abort()
      entry.hydrateInFlight = false
    }
  }, [activeModelRef, bumpSideChatRevision, currentSessionId, pool])

  return {
    sideChatAgent,
    sideChatInputMemory,
    sideChatRevision,
    clearSideChat,
  }
}
