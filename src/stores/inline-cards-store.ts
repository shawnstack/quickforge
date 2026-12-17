import { create } from 'zustand'
import type { CardActionRequest, CardState } from 'simple-intelligent-ui'
import type { CardActionOutcome, CardValuesOutcome } from 'simple-intelligent-ui/react'
import { randomId } from '@/lib/random-id'
import { t } from '@/lib/i18n'

const CLIENT_ID = `qf_card_${randomId()}`
const inFlightSaveByCard = new Map<string, Set<Promise<unknown>>>()

function trackInFlightCardSave<T>(cardKey: string, task: Promise<T>): Promise<T> {
  let bucket = inFlightSaveByCard.get(cardKey)
  if (!bucket) {
    bucket = new Set()
    inFlightSaveByCard.set(cardKey, bucket)
  }
  const activeBucket = bucket
  activeBucket.add(task)
  return task.finally(() => {
    activeBucket.delete(task)
    if (activeBucket.size === 0 && inFlightSaveByCard.get(cardKey) === activeBucket) {
      inFlightSaveByCard.delete(cardKey)
    }
  })
}

async function waitForInFlightCardSaves(cardKey: string): Promise<boolean> {
  let waited = false
  while (true) {
    const pending = inFlightSaveByCard.get(cardKey)
    if (!pending || pending.size === 0) return waited
    waited = true
    await Promise.allSettled(Array.from(pending))
  }
}

type InlineCardHttpOptions = {
  baseUrl?: string
  getWriteHeaders?: () => Record<string, string>
}

export type InlineCardDispatchStatus = 'prompt' | 'follow-up' | 'failed' | 'none'

export type InlineCardDispatchState = {
  status: 'queued' | 'failed'
  error?: string
  note?: string
  retrying?: boolean
}

type SubmitCardActionOptions = InlineCardHttpOptions & {
  note?: string
  onDispatched?: (mode: 'prompt' | 'follow-up') => void
}

type RetryCardDispatchOptions = InlineCardHttpOptions & {
  onDispatched?: (mode: 'prompt' | 'follow-up') => void
}

/** Returns true for client-only draft session IDs that do not exist on the server yet. */
export function isPendingSessionId(sessionId: string | null | undefined): boolean {
  return Boolean(sessionId && sessionId.startsWith('pending-'))
}

/** Builds a stable map key scoping dispatch state to a single `(sessionId, cardId)` pair. */
export function inlineCardDispatchKey(sessionId: string, cardId: string): string {
  return `${sessionId}:${cardId}`
}

type InlineCardsStoreState = {
  cardsBySession: Record<string, Record<string, CardState>>
  loadedBySession: Record<string, boolean>
  loadSeqBySession: Record<string, number>
  dispatchStateByCard: Record<string, InlineCardDispatchState>
  activeSessionId: string | null
  setActiveSession: (sessionId: string | null) => void
  loadSessionCards: (sessionId: string, options?: InlineCardHttpOptions) => Promise<void>
  mergeSessionCards: (sessionId: string, cards: ReadonlyArray<CardState>, options?: { sourceClientId?: string }) => void
  saveCardValues: (
    sessionId: string,
    cardId: string,
    delta: Record<string, unknown>,
    options?: InlineCardHttpOptions & { keepalive?: boolean },
  ) => Promise<CardValuesOutcome | void>
  submitCardAction: (
    sessionId: string,
    cardId: string,
    request: CardActionRequest,
    options?: SubmitCardActionOptions,
  ) => Promise<CardActionOutcome | void>
  retryCardDispatch: (
    sessionId: string,
    cardId: string,
    options?: RetryCardDispatchOptions,
  ) => Promise<boolean>
  clearSessionQueuedDispatches: (sessionId: string) => void
  clearSessionCards: (sessionId: string) => void
  reset: () => void
}

function cardVersion(record: CardState | undefined): number {
  return typeof record?.version === 'number' && Number.isFinite(record.version) ? record.version : 0
}

function shouldAcceptIncomingCard(current: CardState | undefined, incoming: CardState): boolean {
  if (!current) return true
  const currentVersion = cardVersion(current)
  const incomingVersion = cardVersion(incoming)
  if (incomingVersion > currentVersion) return true
  if (incomingVersion < currentVersion) return false
  if (current.status === 'open' && incoming.status === 'done') return true
  return (incoming.updatedAt ?? '') >= (current.updatedAt ?? '')
}

function mergeCardsMap(
  currentMap: Record<string, CardState> | undefined,
  incomingCards: ReadonlyArray<CardState>,
): { nextMap: Record<string, CardState>; changed: boolean } {
  const base = currentMap ? { ...currentMap } : {}
  let changed = false
  for (const card of incomingCards) {
    const id = card?.id
    if (!id) continue
    if (shouldAcceptIncomingCard(base[id], card)) {
      base[id] = card
      changed = true
    }
  }
  return { nextMap: base, changed }
}

/** Finds a persisted CardState matching a rendered card's `(itemId, cardIndex, digest)`. */
export function findMatchingInlineCardRecord(
  sessionCards: Record<string, CardState> | undefined,
  itemId: string,
  cardIndex: number,
  digest: string,
  messageTimestamp?: number,
): CardState | undefined {
  if (!sessionCards) return undefined
  const records = Object.values(sessionCards)
  const exact = records.find((record) => (
    record?.source?.itemId === itemId
    && record.source.cardIndex === cardIndex
    && record.source.digest === digest
  ))
  if (exact) return exact
  if (typeof messageTimestamp === 'number' && Number.isFinite(messageTimestamp) && Math.trunc(messageTimestamp) > 0) {
    const suffix = `:${Math.trunc(messageTimestamp)}`
    const byTimestamp = records.find((record) => (
      typeof record?.source?.itemId === 'string'
      && record.source.itemId.endsWith(suffix)
      && record.source.cardIndex === cardIndex
      && record.source.digest === digest
    ))
    if (byTimestamp) return byTimestamp
  }
  return undefined
}

export const useInlineCardsStore = create<InlineCardsStoreState>((set, get) => ({
  cardsBySession: {},
  loadedBySession: {},
  loadSeqBySession: {},
  dispatchStateByCard: {},
  activeSessionId: null,

  setActiveSession(sessionId) {
    set({ activeSessionId: sessionId })
  },

  async loadSessionCards(sessionId, options = {}) {
    if (!sessionId || isPendingSessionId(sessionId)) return
    const nextSeq = (get().loadSeqBySession[sessionId] ?? 0) + 1
    set((state) => ({
      loadSeqBySession: { ...state.loadSeqBySession, [sessionId]: nextSeq },
    }))
    const baseUrl = options.baseUrl ?? ''
    const url = `${baseUrl}/api/agents/${encodeURIComponent(sessionId)}/inline-cards`
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' } })
      if (!response.ok) return
      const payload = await response.json() as { enabled?: boolean; cards?: CardState[] }
      const stateAfter = get()
      if (stateAfter.loadSeqBySession[sessionId] !== nextSeq) return
      if (stateAfter.activeSessionId && stateAfter.activeSessionId !== sessionId) return
      const incoming = Array.isArray(payload?.cards) ? payload.cards : []
      set((state) => {
        const { nextMap } = mergeCardsMap(state.cardsBySession[sessionId], incoming)
        return {
          cardsBySession: { ...state.cardsBySession, [sessionId]: nextMap },
          loadedBySession: { ...state.loadedBySession, [sessionId]: true },
        }
      })
    } catch {
      return
    }
  },

  mergeSessionCards(sessionId, cards) {
    if (!sessionId || !Array.isArray(cards) || cards.length === 0) return
    set((state) => {
      const { nextMap, changed } = mergeCardsMap(state.cardsBySession[sessionId], cards)
      if (!changed) return state
      return {
        cardsBySession: { ...state.cardsBySession, [sessionId]: nextMap },
      }
    })
  },

  async saveCardValues(sessionId, cardId, delta, options = {}) {
    if (!sessionId || !cardId || isPendingSessionId(sessionId)) return
    const cardKey = inlineCardDispatchKey(sessionId, cardId)
    const baseUrl = options.baseUrl ?? ''
    const writeHeaders = options.getWriteHeaders?.() ?? {}
    const url = `${baseUrl}/api/agents/${encodeURIComponent(sessionId)}/inline-cards/${encodeURIComponent(cardId)}/values`
    const run = async (): Promise<CardValuesOutcome> => {
      try {
        const response = await fetch(url, {
          method: 'PATCH',
          keepalive: options.keepalive === true,
          headers: {
            ...writeHeaders,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            values: delta,
            clientId: CLIENT_ID,
          }),
        })
        const data = await response.json().catch(() => ({})) as {
          ok?: boolean
          code?: string
          error?: string
          card?: CardState
        }
        if (data.card) {
          get().mergeSessionCards(sessionId, [data.card])
        }
        if (!response.ok || data.ok === false) {
          if (data.code === 'PLUGIN_DISABLED') {
            return {
              ok: false,
              message: t('inlineCardPluginDisabledToast'),
              final: true,
            }
          }
          return {
            ok: false,
            message: data.error || `Failed to save (${response.status})`,
            final: data.code === 'ALREADY_SUBMITTED',
          }
        }
        return { ok: true }
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? error.message : 'Failed to save card values',
        }
      }
    }
    return trackInFlightCardSave(cardKey, run())
  },

  async submitCardAction(sessionId, cardId, request, options = {}) {
    if (!sessionId || !cardId || isPendingSessionId(sessionId)) return
    const baseUrl = options.baseUrl ?? ''
    const writeHeaders = options.getWriteHeaders?.() ?? {}
    const url = `${baseUrl}/api/agents/${encodeURIComponent(sessionId)}/inline-cards/${encodeURIComponent(cardId)}/action`
    const note = typeof options.note === 'string' && options.note.trim() ? options.note.trim() : undefined
    const dispatchKey = inlineCardDispatchKey(sessionId, cardId)
    const versionBeforeWait = get().cardsBySession[sessionId]?.[cardId]?.version
    const waitedForInFlightSave = await waitForInFlightCardSaves(dispatchKey)
    const currentRecord = get().cardsBySession[sessionId]?.[cardId]
    const shouldRefreshVersion = waitedForInFlightSave
      && (request.version === undefined || versionBeforeWait === undefined || request.version === versionBeforeWait)
    const resolvedVersion = shouldRefreshVersion
      ? (currentRecord?.version ?? request.version)
      : (request.version ?? currentRecord?.version)
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...writeHeaders,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          ...request,
          version: resolvedVersion,
          clientId: CLIENT_ID,
          ...(note ? { note } : {}),
        }),
      })
      const data = await response.json().catch(() => ({})) as {
        ok?: boolean
        code?: string
        error?: string
        card?: CardState
        feedback?: CardState['feedback']
        dispatched?: InlineCardDispatchStatus
        dispatchError?: string
      }
      if (data.card) {
        const mergedCard = data.feedback ? { ...data.card, feedback: data.feedback } : data.card
        get().mergeSessionCards(sessionId, [mergedCard])
      } else if (data.feedback && currentRecord) {
        set((state) => ({
          cardsBySession: {
            ...state.cardsBySession,
            [sessionId]: {
              ...(state.cardsBySession[sessionId] || {}),
              [cardId]: { ...currentRecord, feedback: data.feedback },
            },
          },
        }))
      }
      if (!response.ok || data.ok === false) {
        if (data.code === 'PLUGIN_DISABLED') {
          return {
            ok: false,
            message: t('inlineCardPluginDisabledToast'),
            final: true,
          }
        }
        if (data.code === 'VERSION_CONFLICT' || data.code === 'ALREADY_SUBMITTED') {
          return {
            ok: false,
            message: t('inlineCardVersionConflictToast'),
            final: true,
            conflictRecord: data.card,
          }
        }
        return {
          ok: false,
          message: data.feedback?.toast?.content || data.error || `Action failed (${response.status})`,
          final: false,
        }
      }

      if (data.dispatched === 'failed') {
        set((state) => ({
          dispatchStateByCard: {
            ...state.dispatchStateByCard,
            [dispatchKey]: {
              status: 'failed',
              error: data.dispatchError,
              ...(note ? { note } : {}),
            },
          },
        }))
      } else if (data.dispatched === 'follow-up') {
        set((state) => ({
          dispatchStateByCard: {
            ...state.dispatchStateByCard,
            [dispatchKey]: { status: 'queued' },
          },
        }))
        options.onDispatched?.('follow-up')
      } else {
        set((state) => {
          if (!state.dispatchStateByCard[dispatchKey]) return state
          const nextDispatch = { ...state.dispatchStateByCard }
          delete nextDispatch[dispatchKey]
          return { dispatchStateByCard: nextDispatch }
        })
        if (data.dispatched === 'prompt') {
          options.onDispatched?.('prompt')
        }
      }
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Failed to submit card action',
      }
    }
  },

  async retryCardDispatch(sessionId, cardId, options = {}) {
    if (!sessionId || !cardId || isPendingSessionId(sessionId)) return false
    const dispatchKey = inlineCardDispatchKey(sessionId, cardId)
    const current = get().dispatchStateByCard[dispatchKey]
    if (current?.retrying) return false
    const note = current?.note

    set((state) => ({
      dispatchStateByCard: {
        ...state.dispatchStateByCard,
        [dispatchKey]: {
          status: 'failed',
          ...(current?.error ? { error: current.error } : {}),
          ...(note ? { note } : {}),
          retrying: true,
        },
      },
    }))

    const baseUrl = options.baseUrl ?? ''
    const writeHeaders = options.getWriteHeaders?.() ?? {}
    const url = `${baseUrl}/api/agents/${encodeURIComponent(sessionId)}/inline-cards/${encodeURIComponent(cardId)}/retry-dispatch`
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...writeHeaders,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          ...(note ? { note } : {}),
        }),
      })
      const data = await response.json().catch(() => ({})) as {
        ok?: boolean
        error?: string
        card?: CardState
        dispatched?: InlineCardDispatchStatus
      }
      if (data.card) {
        get().mergeSessionCards(sessionId, [data.card])
      }
      if (!response.ok || data.ok === false || data.dispatched === 'failed') {
        set((state) => ({
          dispatchStateByCard: {
            ...state.dispatchStateByCard,
            [dispatchKey]: {
              status: 'failed',
              error: data.error || `Retry failed (${response.status})`,
              ...(note ? { note } : {}),
              retrying: false,
            },
          },
        }))
        return false
      }
      if (data.dispatched === 'follow-up') {
        set((state) => ({
          dispatchStateByCard: {
            ...state.dispatchStateByCard,
            [dispatchKey]: { status: 'queued' },
          },
        }))
        options.onDispatched?.('follow-up')
      } else {
        set((state) => {
          if (!state.dispatchStateByCard[dispatchKey]) return state
          const nextDispatch = { ...state.dispatchStateByCard }
          delete nextDispatch[dispatchKey]
          return { dispatchStateByCard: nextDispatch }
        })
        if (data.dispatched === 'prompt') {
          options.onDispatched?.('prompt')
        }
      }
      return true
    } catch (error) {
      set((state) => ({
        dispatchStateByCard: {
          ...state.dispatchStateByCard,
          [dispatchKey]: {
            status: 'failed',
            error: error instanceof Error ? error.message : 'Failed to retry card reply',
            ...(note ? { note } : {}),
            retrying: false,
          },
        },
      }))
      return false
    }
  },

  clearSessionQueuedDispatches(sessionId) {
    if (!sessionId) return
    const prefix = `${sessionId}:`
    set((state) => {
      let changed = false
      const nextDispatch = { ...state.dispatchStateByCard }
      for (const [key, entry] of Object.entries(nextDispatch)) {
        if (key.startsWith(prefix) && entry.status === 'queued') {
          delete nextDispatch[key]
          changed = true
        }
      }
      return changed ? { dispatchStateByCard: nextDispatch } : state
    })
  },

  clearSessionCards(sessionId) {
    const prefix = `${sessionId}:`
    set((state) => {
      const nextCards = { ...state.cardsBySession }
      const nextLoaded = { ...state.loadedBySession }
      const nextLoadSeq = {
        ...state.loadSeqBySession,
        [sessionId]: (state.loadSeqBySession[sessionId] ?? 0) + 1,
      }
      const nextDispatch = { ...state.dispatchStateByCard }
      delete nextCards[sessionId]
      delete nextLoaded[sessionId]
      for (const key of Object.keys(nextDispatch)) {
        if (key.startsWith(prefix)) delete nextDispatch[key]
      }
      return {
        cardsBySession: nextCards,
        loadedBySession: nextLoaded,
        loadSeqBySession: nextLoadSeq,
        dispatchStateByCard: nextDispatch,
      }
    })
  },

  reset() {
    inFlightSaveByCard.clear()
    set({
      cardsBySession: {},
      loadedBySession: {},
      loadSeqBySession: {},
      dispatchStateByCard: {},
      activeSessionId: null,
    })
  },
}))
