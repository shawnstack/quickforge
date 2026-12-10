import { useCallback, useEffect, useMemo, useRef } from 'react'
import { logger } from '@/lib/logger'
import {
  buildComposerDraftKey,
  clearComposerDraft,
  createComposerDraftRestoreGuard,
  rememberConsumedRestoredDraftId,
  saveComposerDraft,
  type ComposerDraftContext,
} from '@/lib/composer-drafts'
import type { ServerAgent } from '@/lib/server-agent'
import type { SharedServerAgent } from '@/lib/shared-server-agent'
import type { ChatScope, RestoredDraft } from '@/lib/types'
import { emptyDraft, hasDraft, type ComposerDraft, type MessageEditorElement } from '../chat-utils'
import {
  readComposerDraft,
  scheduleComposerDraftRestore,
  type ComposerDraftRestoreHandle,
} from '../panel-decoration'
import type { AgentLike } from './types'

/**
 * 管理作曲区草稿缓存、防抖落盘、卸载取消与恢复消费状态。
 */
export function useComposerDrafts(params: {
  hostRef: { current: HTMLDivElement | null }
  sessionId?: string
  chatScope: ChatScope
  projectId?: string
  onRestoredDraftConsumed?: (id: number) => void
}) {
  const { hostRef, sessionId, chatScope, projectId, onRestoredDraftConsumed } = params
  const restoredDraftIdRef = useRef<number | undefined>(undefined)
  const restoredDraftRef = useRef<RestoredDraft | undefined>(undefined)
  const composerDraftsRef = useRef<Map<string, ComposerDraft>>(new Map())
  const lastAppliedRestoredDraftRef = useRef<{ id: number; text: string } | undefined>(undefined)
  const consumedRestoredDraftIdsRef = useRef<Set<number>>(new Set())
  const saveDraftTimerRef = useRef<number | undefined>(undefined)
  const restoredDraftRestoreRef = useRef<ComposerDraftRestoreHandle | null>(null)
  const applyingRestoredDraftRef = useRef(false)
  const readyComposerPanelsRef = useRef<WeakSet<HTMLElement>>(new WeakSet())
  const draftRestoreGuardRef = useRef(createComposerDraftRestoreGuard())

  const cancelPendingDraftSave = useCallback(() => {
    if (!saveDraftTimerRef.current) return
    window.clearTimeout(saveDraftTimerRef.current)
    saveDraftTimerRef.current = undefined
  }, [])

  const cancelRestoredDraftRestore = useCallback(() => {
    restoredDraftRestoreRef.current?.cancel()
    restoredDraftRestoreRef.current = null
    applyingRestoredDraftRef.current = false
  }, [])

  const consumeRestoredDraft = useCallback((draftId: number) => {
    rememberConsumedRestoredDraftId(consumedRestoredDraftIdsRef.current, draftId)
    onRestoredDraftConsumed?.(draftId)
  }, [onRestoredDraftConsumed])

  const draftContext: ComposerDraftContext = useMemo(() => ({
    sessionId,
    scope: chatScope,
    projectId,
  }), [sessionId, chatScope, projectId])
  const draftKey = buildComposerDraftKey(draftContext)
  const draftContextRef = useRef(draftContext)
  const draftKeyRef = useRef(draftKey)

  useEffect(() => {
    draftContextRef.current = draftContext
    draftKeyRef.current = draftKey
  }, [draftContext, draftKey])

  useEffect(() => {
    return () => {
      cancelPendingDraftSave()
      cancelRestoredDraftRestore()
    }
  }, [cancelPendingDraftSave, cancelRestoredDraftRestore])

  const persistDraft = useCallback((key: string, draft: ComposerDraft, context: ComposerDraftContext) => {
    if (!hasDraft({ ...draft, attachments: [] })) {
      void clearComposerDraft(key).catch((err) => logger.error('Failed to clear composer draft:', err))
      return
    }
    void saveComposerDraft(key, draft, context).catch((err) => logger.error('Failed to save composer draft:', err))
  }, [])

  const schedulePersistDraft = useCallback((key: string, draft: ComposerDraft, context: ComposerDraftContext) => {
    if (saveDraftTimerRef.current) window.clearTimeout(saveDraftTimerRef.current)
    saveDraftTimerRef.current = window.setTimeout(() => {
      saveDraftTimerRef.current = undefined
      persistDraft(key, draft, context)
    }, 400)
  }, [persistDraft])

  const persistCurrentComposerDraft = useCallback((panel: HTMLElement, key = draftKeyRef.current, context = draftContextRef.current) => {
    const draft = readComposerDraft(panel)
    if (hasDraft(draft)) {
      composerDraftsRef.current.set(key, draft)
    } else {
      composerDraftsRef.current.delete(key)
    }
    persistDraft(key, draft, context)
  }, [persistDraft])

  const restoreDraftForSession = useCallback((panel: HTMLElement, draft: RestoredDraft, targetSessionId: string, key: string) => {
    if (draft.sessionId && draft.sessionId !== targetSessionId) return
    if (!hasDraft(draft)) return
    if (consumedRestoredDraftIdsRef.current.has(draft.id)) return

    const editor = panel.querySelector<MessageEditorElement>('.qf-message-editor')
    const currentDraft = editor
      ? {
          text: editor.value ?? editor.querySelector<HTMLTextAreaElement>('textarea')?.value ?? '',
          attachments: editor.attachments ? [...editor.attachments] : [],
          contextReferences: editor.contextReferences ? [...editor.contextReferences] : [],
          selectedCapabilities: editor.selectedCapabilities ? [...editor.selectedCapabilities] : [],
        }
      : composerDraftsRef.current.get(key)
    const lastApplied = lastAppliedRestoredDraftRef.current
    const isFirstApplyForDraft = lastApplied?.id !== draft.id
    const canApply = isFirstApplyForDraft || !hasDraft(currentDraft ?? emptyDraft()) || currentDraft?.text === lastApplied.text
    if (!canApply) return

    draftRestoreGuardRef.current.invalidate()
    cancelRestoredDraftRestore()
    restoredDraftRestoreRef.current = scheduleComposerDraftRestore(panel, draft, composerDraftsRef.current, key, {
      shouldApply: () => (
        !consumedRestoredDraftIdsRef.current.has(draft.id)
        && panel.isConnected
        && Boolean(hostRef.current?.contains(panel))
      ),
      onApplyStart: () => { applyingRestoredDraftRef.current = true },
      onApplyEnd: () => { applyingRestoredDraftRef.current = false },
      onApplied: () => {
        readyComposerPanelsRef.current.add(panel)
        restoredDraftIdRef.current = draft.id
        lastAppliedRestoredDraftRef.current = { id: draft.id, text: draft.text }
        consumeRestoredDraft(draft.id)
      },
    })
  }, [cancelRestoredDraftRestore, consumeRestoredDraft, hostRef])

  const syncRestoredDraft = useCallback((nextDraft: RestoredDraft | undefined) => {
    restoredDraftRef.current = nextDraft
  }, [])

  const tryRestorePendingDraft = useCallback((host: HTMLDivElement | null, agent: AgentLike | null) => {
    const draft = restoredDraftRef.current
    if (!draft || !host) return
    const targetSessionId = (agent as ServerAgent | SharedServerAgent | null)?.sessionId ?? ''
    if (draft.sessionId && draft.sessionId !== targetSessionId) return
    if (consumedRestoredDraftIdsRef.current.has(draft.id)) return
    const panel = host.querySelector('.qf-chat-panel')
    if (!panel) return
    restoreDraftForSession(panel as HTMLElement, draft, targetSessionId, draftKeyRef.current)
  }, [restoreDraftForSession])

  const snapshotRuntimeRefs = useCallback(() => ({
    currentDraftKey: draftKeyRef.current,
    currentDraftContext: draftContextRef.current,
    draftRestoreGuard: draftRestoreGuardRef.current,
    readyComposerPanels: readyComposerPanelsRef.current,
    composerDraftsRef,
    restoredDraftRef,
    restoredDraftIdRef,
    restoredDraftRestoreRef,
    applyingRestoredDraftRef,
  }), [])

  return useMemo(() => ({
    cancelPendingDraftSave,
    cancelRestoredDraftRestore,
    consumeRestoredDraft,
    schedulePersistDraft,
    persistCurrentComposerDraft,
    restoreDraftForSession,
    syncRestoredDraft,
    tryRestorePendingDraft,
    snapshotRuntimeRefs,
  }), [
    cancelPendingDraftSave,
    cancelRestoredDraftRestore,
    consumeRestoredDraft,
    schedulePersistDraft,
    persistCurrentComposerDraft,
    restoreDraftForSession,
    syncRestoredDraft,
    tryRestorePendingDraft,
    snapshotRuntimeRefs,
  ])
}

export type ComposerDraftsController = ReturnType<typeof useComposerDrafts>
