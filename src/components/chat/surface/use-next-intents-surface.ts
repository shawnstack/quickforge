import { useCallback, useMemo, type RefObject } from 'react'
import { useNextIntentsSettings } from '@/lib/next-intents-settings'
import {
  readPersistedNextIntents,
  resolveInlinePrediction,
  type NextIntentItem,
} from '@/lib/next-intents-parser'
import { useNextIntentsStore } from '@/stores/next-intents-store'
import type { ComposerStore } from './composer-store'
import { ComposerNextIntentsSlot, NextIntentsStrip } from './NextIntentsStrip'
import type { AgentSurfaceSnapshot } from './chat-surface-agent'
import type { Attachment } from './ChatTypes'

export { ComposerNextIntentsSlot, NextIntentsStrip }

export type InlineComposerPrediction = {
  signature: string
  text: string
}

type UseChatSurfaceNextIntentsParams = {
  sessionId?: string
  snapshot: AgentSurfaceSnapshot | null
  messageOffset?: number
  readOnly: boolean
  isReplyWaiting: boolean
  leaseObserver: boolean
  turnSummaryVisible: boolean
  composerStore?: ComposerStore
  composerDockRef: RefObject<HTMLDivElement | null>
  applyEditorText: (text: string) => void
  sendMessage: (text: string, attachments?: Attachment[]) => Promise<void> | void
}

/** Resolve candidate next-intent suggestions and inline ghost prediction without subscribing ChatSurface to composer typing. */
export function useChatSurfaceNextIntents({
  sessionId,
  snapshot,
  messageOffset,
  readOnly,
  isReplyWaiting,
  leaseObserver,
  turnSummaryVisible,
  composerDockRef,
  applyEditorText,
  sendMessage,
}: UseChatSurfaceNextIntentsParams) {
  const settings = useNextIntentsSettings()
  const liveRecord = useNextIntentsStore((state) => (sessionId ? state.bySession[sessionId] ?? null : null))
  const dismissedPillsSignature = useNextIntentsStore((state) => (sessionId ? state.dismissedPillsSignatureBySession[sessionId] ?? null : null))
  const dismissedInlineSignature = useNextIntentsStore((state) => (sessionId ? state.dismissedInlineSignatureBySession[sessionId] ?? null : null))
  const dismissPills = useNextIntentsStore((state) => state.dismissSessionPills)
  const dismissInlinePrediction = useNextIntentsStore((state) => state.dismissSessionInlinePrediction)
  const dismissIntents = useNextIntentsStore((state) => state.dismissSessionIntents)
  const effectiveMessageOffset = messageOffset ?? snapshot?.messageOffset ?? 0
  const hasVisibleCarrier = settings.enabled && (settings.inlineEnabled || settings.pillsEnabled)

  const activeTurnData = useMemo(() => {
    if (!hasVisibleCarrier || !snapshot || readOnly || !sessionId) return null
    if (snapshot.isStreaming || isReplyWaiting || leaseObserver || turnSummaryVisible) return null
    const persisted = readPersistedNextIntents(snapshot.messages, effectiveMessageOffset)
    if (!persisted) return null
    const signature = persisted.signature
    if (!signature) return null
    const useLive = Boolean(liveRecord && liveRecord.signature === signature)
    const items = useLive ? liveRecord!.items : persisted.items
    const prediction = useLive
      ? resolveInlinePrediction(liveRecord!.prediction, liveRecord!.items)
      : resolveInlinePrediction(persisted.prediction, persisted.items)
    return { signature, items, prediction }
  }, [
    effectiveMessageOffset,
    hasVisibleCarrier,
    isReplyWaiting,
    leaseObserver,
    liveRecord,
    readOnly,
    sessionId,
    snapshot,
    turnSummaryVisible,
  ])

  const activeSignature = activeTurnData?.signature ?? null
  const pillsDismissed = Boolean(activeSignature && dismissedPillsSignature === activeSignature)
  const inlineDismissed = Boolean(activeSignature && dismissedInlineSignature === activeSignature)
  const pillItems = settings.pillsEnabled && !pillsDismissed && activeTurnData && activeTurnData.items.length > 0
    ? activeTurnData.items
    : null
  const predictionText = settings.inlineEnabled && !inlineDismissed
    ? (activeTurnData?.prediction?.text ?? null)
    : null
  const inlinePrediction = useMemo<InlineComposerPrediction | null>(
    () => (activeSignature && predictionText ? { signature: activeSignature, text: predictionText } : null),
    [activeSignature, predictionText],
  )

  const handleFillNextIntent = useCallback((item: NextIntentItem) => {
    applyEditorText(item.prompt || item.label)
    const textarea = composerDockRef.current?.querySelector('textarea')
    if (textarea instanceof HTMLTextAreaElement) {
      textarea.focus()
      const end = textarea.value.length
      textarea.setSelectionRange(end, end)
    }
  }, [applyEditorText, composerDockRef])

  const handleSendNextIntent = useCallback((item: NextIntentItem) => {
    const text = (item.prompt || item.label).trim()
    if (!text) return
    if (sessionId && activeSignature) {
      dismissIntents(sessionId, activeSignature)
    }
    void sendMessage(text, [])
  }, [activeSignature, dismissIntents, sendMessage, sessionId])

  const handleDismissPills = useCallback((targetSignature?: string) => {
    const sig = targetSignature || activeSignature
    if (sessionId && sig) {
      dismissPills(sessionId, sig)
    }
  }, [activeSignature, dismissPills, sessionId])

  const handleDismissInlinePrediction = useCallback((targetSignature?: string) => {
    const sig = targetSignature || activeSignature
    if (sessionId && sig) {
      dismissInlinePrediction(sessionId, sig)
    }
  }, [activeSignature, dismissInlinePrediction, sessionId])

  return {
    items: pillItems,
    inlinePrediction,
    onFill: handleFillNextIntent,
    onSend: handleSendNextIntent,
    onDismiss: handleDismissPills,
    onAcceptInlinePrediction: handleDismissInlinePrediction,
    onDismissInlinePrediction: handleDismissInlinePrediction,
  }
}
