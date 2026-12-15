import { useCallback, useEffect, useMemo, useRef } from 'react'
import { usePluginFeatureEnabled } from '@/lib/plugin-features-client'
import { isPendingSessionId, useInlineCardsStore } from '@/stores/inline-cards-store'
import type { ComposerStore } from '../surface/composer-store'
import type { InlineCardsSurfaceConfig } from '../surface/surface-context'

type InlineCardCapableAgent = {
  getBaseUrl?: () => string
  getWriteHeaders?: () => Record<string, string>
}

/**
 * Binds the active chat surface to the inline-cards plugin state and loads
 * persisted cards for the current session whenever the plugin is enabled.
 */
export function useInlineCardsSurfaceState({
  agent,
  sessionId,
  readOnly,
  isStreaming = false,
  composerStore,
  applyEditorText,
  onReturnToTail,
}: {
  agent: unknown
  sessionId?: string
  readOnly: boolean
  isStreaming?: boolean
  composerStore?: ComposerStore
  applyEditorText?: (text: string) => void
  onReturnToTail?: () => void
}): InlineCardsSurfaceConfig {
  const inlineCardsEnabled = usePluginFeatureEnabled('inline-cards')
  const cardAgent = agent as InlineCardCapableAgent | undefined
  const baseUrl = cardAgent?.getBaseUrl?.() ?? ''
  const wasStreamingRef = useRef(isStreaming)

  useEffect(() => {
    if (!inlineCardsEnabled || !sessionId) return
    const store = useInlineCardsStore.getState()
    store.setActiveSession(sessionId)
    if (isPendingSessionId(sessionId)) return
    void store.loadSessionCards(sessionId, { baseUrl })
  }, [baseUrl, inlineCardsEnabled, sessionId])

  useEffect(() => {
    const wasStreaming = wasStreamingRef.current
    wasStreamingRef.current = isStreaming
    if (wasStreaming && !isStreaming && sessionId) {
      useInlineCardsStore.getState().clearSessionQueuedDispatches(sessionId)
    }
  }, [isStreaming, sessionId])

  const onCardDispatched = useCallback((mode: 'prompt' | 'follow-up') => {
    if (mode === 'prompt') {
      onReturnToTail?.()
    }
  }, [onReturnToTail])

  const peekComposerDraft = useCallback(() => {
    if (!composerStore) return null
    if (composerStore.getAttachments().length > 0 || composerStore.getPastedFilePaths().length > 0) {
      return null
    }
    const raw = composerStore.getText()
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('/')) return null
    return raw
  }, [composerStore])

  const clearComposerDraftIfUnchanged = useCallback((expectedText: string) => {
    if (!composerStore || !applyEditorText) return
    if (composerStore.getAttachments().length > 0 || composerStore.getPastedFilePaths().length > 0) {
      return
    }
    if (composerStore.getText() === expectedText) {
      applyEditorText('')
    }
  }, [applyEditorText, composerStore])

  return useMemo(() => ({
    sessionId: sessionId ?? null,
    baseUrl,
    readOnly,
    getWriteHeaders: cardAgent?.getWriteHeaders
      ? () => cardAgent.getWriteHeaders!()
      : undefined,
    onCardDispatched,
    peekComposerDraft,
    clearComposerDraftIfUnchanged,
  }), [
    baseUrl,
    cardAgent,
    clearComposerDraftIfUnchanged,
    onCardDispatched,
    peekComposerDraft,
    readOnly,
    sessionId,
  ])
}
