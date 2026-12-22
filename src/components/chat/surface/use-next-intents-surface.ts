import { useCallback, useMemo, type RefObject } from 'react'
import { useNextIntentsSettings } from '@/lib/next-intents-settings'
import {
  readPersistedNextIntents,
  resolveInlinePrediction,
  type NextIntentItem,
} from '@/lib/next-intents-parser'
import { useNextIntentsStore } from '@/stores/next-intents-store'
import { useComposerHasText, type ComposerStore } from './composer-store'
import { NextIntentsStrip } from './NextIntentsStrip'
import type { AgentSurfaceSnapshot } from './chat-surface-agent'
import type { Attachment } from './ChatTypes'

export { NextIntentsStrip }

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
  composerStore: ComposerStore
  composerDockRef: RefObject<HTMLDivElement | null>
  applyEditorText: (text: string) => void
  sendMessage: (text: string, attachments?: Attachment[]) => Promise<void> | void
}

/** Resolve visible next-intent suggestions and inline ghost prediction for the active ChatSurface. */
export function useChatSurfaceNextIntents({
  sessionId,
  snapshot,
  messageOffset,
  readOnly,
  isReplyWaiting,
  leaseObserver,
  turnSummaryVisible,
  composerStore,
  composerDockRef,
  applyEditorText,
  sendMessage,
}: UseChatSurfaceNextIntentsParams) {
  const settings = useNextIntentsSettings()
  const composerHasText = useComposerHasText(composerStore)
  const liveRecord = useNextIntentsStore((state) => (sessionId ? state.bySession[sessionId] ?? null : null))
  const dismissedSignature = useNextIntentsStore((state) => (sessionId ? state.dismissedSignatureBySession[sessionId] ?? null : null))
  const dismissIntents = useNextIntentsStore((state) => state.dismissSessionIntents)
  const effectiveMessageOffset = messageOffset ?? snapshot?.messageOffset ?? 0

  const activeTurnData = useMemo(() => {
    if (!settings.enabled || !snapshot || readOnly || !sessionId) return null
    if (snapshot.isStreaming || isReplyWaiting || leaseObserver || turnSummaryVisible) return null
    const persisted = readPersistedNextIntents(snapshot.messages, effectiveMessageOffset)
    if (!persisted) return null
    const signature = persisted.signature
    if (!signature || dismissedSignature === signature) return null
    const useLive = Boolean(liveRecord && liveRecord.signature === signature)
    const items = useLive ? liveRecord!.items : persisted.items
    const prediction = useLive
      ? (liveRecord!.prediction ?? resolveInlinePrediction(null, liveRecord!.items))
      : resolveInlinePrediction(persisted.prediction, persisted.items)
    return { signature, items, prediction }
  }, [
    dismissedSignature,
    effectiveMessageOffset,
    isReplyWaiting,
    leaseObserver,
    liveRecord,
    readOnly,
    sessionId,
    settings.enabled,
    snapshot,
    turnSummaryVisible,
  ])

  const activeSignature = activeTurnData?.signature ?? null
  const pillItems = settings.displayStyle === 'pills' && !composerHasText && activeTurnData && activeTurnData.items.length > 0
    ? activeTurnData.items
    : null
  const inlinePrediction: InlineComposerPrediction | null = settings.displayStyle === 'inline' && activeTurnData?.prediction?.text
    ? { signature: activeTurnData.signature, text: activeTurnData.prediction.text }
    : null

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

  const handleDismissNextIntents = useCallback((targetSignature?: string) => {
    const sig = targetSignature || activeSignature
    if (sessionId && sig) {
      dismissIntents(sessionId, sig)
    }
  }, [activeSignature, dismissIntents, sessionId])

  return {
    items: pillItems,
    inlinePrediction,
    onFill: handleFillNextIntent,
    onSend: handleSendNextIntent,
    onDismiss: handleDismissNextIntents,
    onAcceptInlinePrediction: handleDismissNextIntents,
    onDismissInlinePrediction: handleDismissNextIntents,
  }
}
