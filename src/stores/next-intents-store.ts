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
  dismissedSignatureBySession: Record<string, string>
  setSessionIntents: (sessionId: string, signature: string, rawItems: unknown, rawPrediction?: unknown) => void
  clearSessionIntents: (sessionId: string) => void
  dismissSessionIntents: (sessionId: string, signature: string) => void
  reset: () => void
}

export const useNextIntentsStore = create<NextIntentsStoreState>((set) => ({
  bySession: {},
  dismissedSignatureBySession: {},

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
      const nextDismissed = { ...state.dismissedSignatureBySession }
      if (nextDismissed[sessionId] && nextDismissed[sessionId] !== signature) {
        delete nextDismissed[sessionId]
      }
      return {
        bySession: {
          ...state.bySession,
          [sessionId]: { signature, items, prediction },
        },
        dismissedSignatureBySession: nextDismissed,
      }
    })
  },

  clearSessionIntents(sessionId) {
    if (!sessionId) return
    set((state) => {
      if (!state.bySession[sessionId] && !state.dismissedSignatureBySession[sessionId]) return state
      const nextBySession = { ...state.bySession }
      delete nextBySession[sessionId]
      const nextDismissed = { ...state.dismissedSignatureBySession }
      delete nextDismissed[sessionId]
      return {
        bySession: nextBySession,
        dismissedSignatureBySession: nextDismissed,
      }
    })
  },

  dismissSessionIntents(sessionId, signature) {
    if (!sessionId || !signature) return
    set((state) => {
      if (state.dismissedSignatureBySession[sessionId] === signature) return state
      return {
        dismissedSignatureBySession: {
          ...state.dismissedSignatureBySession,
          [sessionId]: signature,
        },
      }
    })
  },

  reset() {
    set({ bySession: {}, dismissedSignatureBySession: {} })
  },
}))
