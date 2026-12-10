import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { logger } from '@/lib/logger'
import { clearComposerDraft } from '@/lib/composer-drafts'
import { extractSessionArtifacts } from '@/lib/tool-artifacts'
import type { RestoredDraft } from '@/lib/types'
import type { ComposerDraft, MessageWithUsage } from '../chat-utils'
import { createTurnNavigation } from '../turn-navigation'
import type { createScrollSync } from '../scroll-sync'
import type { WindowedChatSurfaceHandle } from '../surface/ChatSurface'
import type { AgentLike, PropsRef, SurfaceSendHooks } from './types'

type ComposerSendBridge = HTMLElement & {
  onSend?: (input: string, attachments: unknown[]) => void
}

function nextAnimationFrame(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve()
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/**
 * 等 composer 的发送桥就绪后返回一个发送函数，避免回滚重渲染后丢发送。
 */
export async function waitForComposerSend(
  panel: HTMLElement,
  maxFrames = 12,
): Promise<((text: string) => void) | null> {
  const read = () => {
    const editor = panel.querySelector<ComposerSendBridge>('.qf-message-editor')
    return typeof editor?.onSend === 'function' ? editor : null
  }

  const immediate = read()
  if (immediate) return (text: string) => immediate.onSend?.(text, [])

  for (let frame = 0; frame < maxFrames; frame += 1) {
    await nextAnimationFrame()
    const editor = read()
    if (editor) return (text: string) => editor.onSend?.(text, [])
  }
  return null
}

const artifactsKeyByMessages = new WeakMap<readonly unknown[], string>()

function computeArtifactsInputKey(messages: ReadonlyArray<{ role?: string; toolCallId?: string; toolName?: string }>): string {
  let key = String(messages.length)
  for (const message of messages) {
    if (message.role !== 'toolResult') continue
    key += `|${message.toolCallId ?? ''}:${message.toolName ?? ''}`
  }
  return key
}

export function artifactsInputKey(messages: ReadonlyArray<{ role?: string; toolCallId?: string; toolName?: string }>): string {
  const cached = artifactsKeyByMessages.get(messages)
  if (cached !== undefined) return cached
  const key = computeArtifactsInputKey(messages)
  artifactsKeyByMessages.set(messages, key)
  return key
}

export function isGoalActivelyRunning(agent: AgentLike): boolean {
  const status = (agent.state as { goal?: { status?: string } | null }).goal?.status
  return status === 'running'
    || status === 'planning'
    || status === 'executing'
    || status === 'pausing'
    || status === 'resuming'
}

export function isCompactionNoticeSummarizing(agent: AgentLike): boolean {
  return (agent.state as { compactionNotice?: { phase?: string } | null }).compactionNotice?.phase === 'summarizing'
}

/**
 * 页面重新可见或网络恢复时幂等触发全量历史收敛。
 */
export function bindVisibilityRehydration(
  agent: AgentLike,
  isDisposed: () => boolean,
  captureScrollAnchor: () => (() => void) | void,
): () => void {
  const rehydrateOnVisible = () => {
    if (isDisposed()) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    const ensure = (agent as { ensureFullHistory?: (beforeReplace?: () => (() => void) | void) => Promise<boolean> }).ensureFullHistory
    if (typeof ensure !== 'function') return
    void ensure.call(agent, captureScrollAnchor).catch(() => {})
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', rehydrateOnVisible)
    window.addEventListener('online', rehydrateOnVisible)
  }
  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', rehydrateOnVisible)
      window.removeEventListener('online', rehydrateOnVisible)
    }
  }
}

/**
 * 首屏绘制后在空闲期异步拉取完整历史，返回取消回调。
 */
export function scheduleBackgroundHydration(
  agent: AgentLike,
  isDisposed: () => boolean,
  captureScrollAnchor: () => (() => void) | void,
): (() => void) | undefined {
  const hydrate = (agent as { ensureFullHistory?: (beforeReplace?: () => (() => void) | void) => Promise<boolean> }).ensureFullHistory
  if (typeof hydrate !== 'function') return undefined
  const runHydration = () => {
    if (isDisposed()) return
    void hydrate.call(agent, captureScrollAnchor)
      .catch((error: unknown) => logger.debug('Background history hydration failed:', error))
  }
  if (typeof window.requestIdleCallback === 'function') {
    const idleHandle = window.requestIdleCallback(runHydration, { timeout: 2000 })
    return () => {
      window.cancelIdleCallback?.(idleHandle)
    }
  }
  const hydrationTimer = window.setTimeout(runHydration, 300)
  return () => {
    window.clearTimeout(hydrationTimer)
  }
}

/**
 * 空闲期增量提取会话产物并去重上报，避免每次 decorate 重复扫描消息。
 */
export function createSessionArtifactsSync(deps: {
  agent: AgentLike
  sideChatMode: boolean
  isDisposed: () => boolean
  artifactsSignatureRef: { current: string }
  artifactsInputKeyRef: { current: string }
  propsRef: { current: PropsRef }
}): () => void {
  let scheduled = false
  const scheduleExtraction = () => {
    if (deps.isDisposed() || scheduled) return
    scheduled = true
    const run = () => {
      scheduled = false
      if (deps.isDisposed()) return
      const artifacts = extractSessionArtifacts(deps.agent.state.messages as AgentMessage[])
      const signature = JSON.stringify(artifacts.map((artifact) => [
        artifact.source,
        artifact.path,
        artifact.command,
        artifact.outputFile,
        artifact.confidence,
        artifact.preview,
        artifact.defaultPreview,
        artifact.addedLines,
        artifact.removedLines,
      ]))
      if (signature !== deps.artifactsSignatureRef.current) {
        deps.artifactsSignatureRef.current = signature
        deps.propsRef.current.onArtifactsChange?.(artifacts)
      }
    }
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 500 })
    } else {
      run()
    }
  }

  return () => {
    if (deps.sideChatMode) return
    const inputKey = artifactsInputKey(deps.agent.state.messages as MessageWithUsage[])
    if (inputKey !== deps.artifactsInputKeyRef.current) {
      deps.artifactsInputKeyRef.current = inputKey
      scheduleExtraction()
    }
  }
}

export function createSurfaceSendHooks(deps: {
  sideChatMode: boolean
  sessionId: string
  currentDraftKey: string
  anchorSentUserMessage: boolean
  draftRestoreGuard: { invalidate: () => void }
  restoredDraftRef: { current: RestoredDraft | undefined }
  composerDraftsRef: { current: Map<string, ComposerDraft> }
  taskLauncherStateRef: { current: { dismiss?: () => void } }
  cancelRestoredDraftRestore: () => void
  cancelPendingDraftSave: () => void
  consumeRestoredDraft: (draftId: number) => void
  onResetSideChatDraft: () => void
  scrollSync: ReturnType<typeof createScrollSync>
  getControls: () => {
    dismissAllSuggestions: () => void
    hideTaskLauncher: () => void
    removeCommandSuggestions: () => void
    markComposerClearedForSend: () => void
  }
}): SurfaceSendHooks {
  return {
    dismissSuggestions: () => {
      deps.getControls().dismissAllSuggestions()
    },
    onBeforeSend: () => {
      const controls = deps.getControls()
      controls.hideTaskLauncher()
      deps.taskLauncherStateRef.current.dismiss?.()
      if (deps.sideChatMode) {
        deps.onResetSideChatDraft()
        deps.scrollSync.enable()
        return
      }
      deps.draftRestoreGuard.invalidate()
      deps.cancelRestoredDraftRestore()
      const draft = deps.restoredDraftRef.current
      if (draft && (!draft.sessionId || draft.sessionId === deps.sessionId)) {
        deps.consumeRestoredDraft(draft.id)
      }
      deps.cancelPendingDraftSave()
      controls.markComposerClearedForSend()
      controls.removeCommandSuggestions()
      deps.composerDraftsRef.current.delete(deps.currentDraftKey)
      void clearComposerDraft(deps.currentDraftKey).catch((err) => logger.error('Failed to clear composer draft:', err))
      if (deps.anchorSentUserMessage) deps.scrollSync.enableWithAnchor()
      else deps.scrollSync.enable()
    },
  }
}

export function setupHostTurnNavigation(deps: {
  enabled: boolean
  host: HTMLElement
  panel: HTMLElement
  agent: AgentLike
  scrollSync: ReturnType<typeof createScrollSync>
  surfaceRef: { current: WindowedChatSurfaceHandle | null }
  scheduleDecorateRef: { current: (() => void) | null }
}): ReturnType<typeof createTurnNavigation> | null {
  if (!deps.enabled) return null
  return createTurnNavigation({
    host: deps.host,
    panel: deps.panel,
    getMessages: () => deps.agent.state.messages as AgentMessage[],
    isStreaming: () => deps.agent.state.isStreaming,
    beginProgrammaticScroll: deps.scrollSync.beginProgrammaticScroll,
    showMessageIndex: (index) => deps.surfaceRef.current?.showMessageIndex(index) ?? Promise.resolve(),
    onWindowChanged: () => deps.scheduleDecorateRef.current?.(),
  })
}
