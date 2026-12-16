import { useCallback, useMemo, type RefObject } from 'react'
import { useNextIntentsSettings } from '@/lib/next-intents-settings'
import { readPersistedNextIntents, type NextIntentItem } from '@/lib/next-intents-parser'
import { useNextIntentsStore } from '@/stores/next-intents-store'
import { useComposerHasText, type ComposerStore } from './composer-store'
import { NextIntentsStrip } from './NextIntentsStrip'
import type { AgentSurfaceSnapshot } from './chat-surface-agent'
import type { Attachment } from './ChatTypes'

export { NextIntentsStrip }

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

/** Resolve visible next-intent suggestions and click handlers for the active ChatSurface. */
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

  const activeNextIntents = useMemo(() => {
    if (!settings.enabled || !snapshot || readOnly || !sessionId) return null
    if (snapshot.isStreaming || isReplyWaiting || composerHasText || leaseObserver || turnSummaryVisible) return null
    const persisted = readPersistedNextIntents(snapshot.messages, effectiveMessageOffset)
    if (!persisted) return null
    const signature = persisted.signature
    if (!signature || dismissedSignature === signature) return null
    const items = liveRecord && liveRecord.signature === signature
      ? liveRecord.items
      : persisted.items
    if (items.length === 0) return null
    return { signature, items }
  }, [
    composerHasText,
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

  const activeSignature = activeNextIntents?.signature ?? null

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

  const handleDismissNextIntents = useCallback(() => {
    if (sessionId && activeSignature) {
      dismissIntents(sessionId, activeSignature)
    }
  }, [activeSignature, dismissIntents, sessionId])

  return {
    items: activeNextIntents?.items ?? null,
    onFill: handleFillNextIntent,
    onSend: handleSendNextIntent,
    onDismiss: handleDismissNextIntents,
  }
}
