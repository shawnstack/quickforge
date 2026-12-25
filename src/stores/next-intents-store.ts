import { create } from 'zustand'
import {
  normalizeNextIntentItems,
  normalizeNextIntentPrediction,
  type NextIntentItem,
  type NextIntentPrediction,
} from '@/lib/next-intents-parser'

export type SessionNextIntentsRecord = {
  signature: string
  items: NextIntentItem[]
  prediction: NextIntentPrediction | null | undefined
}

type NextIntentsStoreState = {
  bySession: Record<string, SessionNextIntentsRecord>
  dismissedPillsSignatureBySession: Record<string, string>
  dismissedInlineSignatureBySession: Record<string, string>
  setSessionIntents: (sessionId: string, signature: string, rawItems: unknown, rawPrediction?: unknown) => void
  clearSessionIntents: (sessionId: string) => void
  dismissSessionPills: (sessionId: string, signature: string) => void
  dismissSessionInlinePrediction: (sessionId: string, signature: string) => void
  dismissSessionIntents: (sessionId: string, signature: string) => void
  reset: () => void
}

export const useNextIntentsStore = create<NextIntentsStoreState>((set) => ({
  bySession: {},
  dismissedPillsSignatureBySession: {},
  dismissedInlineSignatureBySession: {},

  setSessionIntents(sessionId, signature, rawItems, rawPrediction) {
    if (!sessionId || !signature) return
    const items = normalizeNextIntentItems(rawItems)
    const prediction = rawPrediction === undefined ? undefined : normalizeNextIntentPrediction(rawPrediction)
    set((state) => {
      const current = state.bySession[sessionId]
      const samePrediction = current
        && ((current.prediction === undefined && prediction === undefined)
          || (current.prediction === null && prediction === null)
          || (Boolean(current.prediction && prediction)
            && current.prediction?.text === prediction?.text
            && current.prediction?.source === prediction?.source))
      if (
        current
        && current.signature === signature
        && current.items.length === items.length
        && current.items.every((item, idx) => item.label === items[idx]?.label && item.prompt === items[idx]?.prompt)
        && samePrediction
      ) {
        return state
      }
      const nextDismissedPills = { ...state.dismissedPillsSignatureBySession }
      if (nextDismissedPills[sessionId] && nextDismissedPills[sessionId] !== signature) {
        delete nextDismissedPills[sessionId]
      }
      const nextDismissedInline = { ...state.dismissedInlineSignatureBySession }
      if (nextDismissedInline[sessionId] && nextDismissedInline[sessionId] !== signature) {
        delete nextDismissedInline[sessionId]
      }
      return {
        bySession: {
          ...state.bySession,
          [sessionId]: { signature, items, prediction },
        },
        dismissedPillsSignatureBySession: nextDismissedPills,
        dismissedInlineSignatureBySession: nextDismissedInline,
      }
    })
  },

  clearSessionIntents(sessionId) {
    if (!sessionId) return
    set((state) => {
      if (
        !state.bySession[sessionId]
        && !state.dismissedPillsSignatureBySession[sessionId]
        && !state.dismissedInlineSignatureBySession[sessionId]
      ) {
        return state
      }
      const nextBySession = { ...state.bySession }
      delete nextBySession[sessionId]
      const nextDismissedPills = { ...state.dismissedPillsSignatureBySession }
      delete nextDismissedPills[sessionId]
      const nextDismissedInline = { ...state.dismissedInlineSignatureBySession }
      delete nextDismissedInline[sessionId]
      return {
        bySession: nextBySession,
        dismissedPillsSignatureBySession: nextDismissedPills,
        dismissedInlineSignatureBySession: nextDismissedInline,
      }
    })
  },

  dismissSessionPills(sessionId, signature) {
    if (!sessionId || !signature) return
    set((state) => {
      if (state.dismissedPillsSignatureBySession[sessionId] === signature) return state
      return {
        dismissedPillsSignatureBySession: {
          ...state.dismissedPillsSignatureBySession,
          [sessionId]: signature,
        },
      }
    })
  },

  dismissSessionInlinePrediction(sessionId, signature) {
    if (!sessionId || !signature) return
    set((state) => {
      if (state.dismissedInlineSignatureBySession[sessionId] === signature) return state
      return {
        dismissedInlineSignatureBySession: {
          ...state.dismissedInlineSignatureBySession,
          [sessionId]: signature,
        },
      }
    })
  },

  dismissSessionIntents(sessionId, signature) {
    if (!sessionId || !signature) return
    set((state) => {
      const samePills = state.dismissedPillsSignatureBySession[sessionId] === signature
      const sameInline = state.dismissedInlineSignatureBySession[sessionId] === signature
      if (samePills && sameInline) return state
      return {
        dismissedPillsSignatureBySession: samePills
          ? state.dismissedPillsSignatureBySession
          : { ...state.dismissedPillsSignatureBySession, [sessionId]: signature },
        dismissedInlineSignatureBySession: sameInline
          ? state.dismissedInlineSignatureBySession
          : { ...state.dismissedInlineSignatureBySession, [sessionId]: signature },
      }
    })
  },

  reset() {
    set({
      bySession: {},
      dismissedPillsSignatureBySession: {},
      dismissedInlineSignatureBySession: {},
    })
  },
}))
