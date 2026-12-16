import { create } from 'zustand'
import { normalizeNextIntentItems, type NextIntentItem } from '@/lib/next-intents-parser'

export type SessionNextIntentsRecord = {
  signature: string
  items: NextIntentItem[]
}

type NextIntentsStoreState = {
  bySession: Record<string, SessionNextIntentsRecord>
  dismissedSignatureBySession: Record<string, string>
  setSessionIntents: (sessionId: string, signature: string, rawItems: unknown) => void
  clearSessionIntents: (sessionId: string) => void
  dismissSessionIntents: (sessionId: string, signature: string) => void
  reset: () => void
}

export const useNextIntentsStore = create<NextIntentsStoreState>((set) => ({
  bySession: {},
  dismissedSignatureBySession: {},

  setSessionIntents(sessionId, signature, rawItems) {
    if (!sessionId || !signature) return
    const items = normalizeNextIntentItems(rawItems)
    set((state) => {
      const current = state.bySession[sessionId]
      if (
        current
        && current.signature === signature
        && current.items.length === items.length
        && current.items.every((item, idx) => item.label === items[idx]?.label && item.prompt === items[idx]?.prompt)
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
          [sessionId]: { signature, items },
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
