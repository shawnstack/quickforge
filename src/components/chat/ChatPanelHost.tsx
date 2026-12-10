import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChatSurface, promptApiKey } from './surface'
import type { ChatSurfaceProps } from './surface'
import type { WindowedChatSurfaceHandle } from './surface/ChatSurface'
import type { ServerAgent, ServerAgentAskAnswer, ServerAgentContextCompaction, ServerAgentContextUsage, ServerAgentPendingToolApproval, FileContextReference } from '@/lib/server-agent'
import type { SessionLeaseSnapshot } from '@/lib/session-lease-client'
import type { GoalAction, GoalActionOptions, GoalState } from '@/lib/goal'
import type { SharedServerAgent } from '@/lib/shared-server-agent'
import type { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type { SideChatAgent } from '@/components/workspace/side-chat-agent'
import { getLocalWorkspaceTools } from '@/lib/local-tools'
import type { ComposerDraft, CustomCommandSummary, MessageWithUsage } from './chat-utils'
import { emptyDraft, hasDraft } from './chat-utils'
import { createScrollSync } from './scroll-sync'
import { type CapabilitySuggestion } from './capability-suggestions'
import { createContextUsageIndicator, type ContextUsageDisplayInfo } from './context-usage'
import { createTurnNavigation } from './turn-navigation'
import {
  decorateMessages,
  decorateStreamingMessages,
  decorateEditor,
  readComposerDraft,
  scheduleComposerDraftRestore,
  createScrollToBottomButton,
  createTurnErrorTracker,
  removeSubagentRunningIndicator,
  submitAskTextToPendingAsk,
  type ComposerDraftRestoreHandle,
} from './panel-decoration'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import { scheduleAfterPaint } from '@/lib/schedule-after-paint'
import { markSessionOpen } from '@/lib/session-open-timing'
import { subscribeSessionViewActivity, isSessionViewActive } from '@/lib/session-view-activity'
import { createMessageRowSnapshot } from './panel-decoration/message-rows'
import type { ChatDecorateMode } from './panel-decoration/decorate-scheduler'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import { extractSessionArtifacts, extractToolExecutionArtifacts, type AiTurnArtifact } from '@/lib/tool-artifacts'
import type { ToolExecutionEvent } from '@/lib/tool-execution-events'
import { getGitStatus } from '../workspace/workspace-api'
import type { WorkspaceExternalOpenTarget } from '../workspace/workspace-api'

/**
 * 等一帧再读 composer 绑定：就地编辑提交时，回滚会让消息区重渲染，读取
 * `.qf-message-editor` bridge 时 React 可能还没提交完。正常情况下不重建会话
 * （见 useChatActions.performRollback），首帧即可读到。非 DOM 环境（单测）直接放行。
 */
function nextAnimationFrame(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve()
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

type ComposerSendBridge = HTMLElement & {
  onSend?: (input: string, attachments: unknown[]) => void
}

/**
 * 等 composer 的发送桥就绪后返回一个发送函数。
 *
 * 就地编辑提交前会先回滚（截断历史），消息区随之重渲染；`.qf-message-editor`
 * 上的 onSend 要等 React 提交后才稳定，这里轮询几帧而不是死等一帧，避免偶发
 * 「回滚成功但没发出去」。
 */
async function waitForComposerSend(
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
import { requestAndroidRemoteSystemNotificationPermissionOnce } from '@/lib/system-notifications'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import { applyChatPagePolicy, QUICKFORGE_CHAT_CAPABILITIES, SIDE_CHAT_UI_CAPABILITIES } from '@/lib/chat-capabilities'
import type { ChatScope, ProjectInfo, RestoredDraft, AgentAccessMode } from '@/lib/types'
import {
  buildComposerDraftKey,
  clearComposerDraft,
  saveComposerDraft,
  createComposerDraftRestoreGuard,
  rememberConsumedRestoredDraftId,
  type ComposerDraftContext,
} from '@/lib/composer-drafts'
import { createComposerInputWiring } from './panel-wiring/composer-input'
import { setupComposerSuggestions } from './panel-wiring/composer-suggestions'
import { setupMessageQueueWiring } from './panel-wiring/message-queue'
import { setupDecoratePipeline } from './panel-wiring/decorate-pipeline'
import { setupManualCompaction, type ManualCompactionEvent } from './panel-wiring/manual-compaction'
import {
  setupTurnSummaryHandoff,
  type TurnSummaryHandoffController,
  type TurnSummaryHandoffEvent,
  type TurnSummaryHandoffSnapshot,
} from './panel-wiring/turn-summary-handoff'
import { syncPendingApprovalCards, type ApprovalCardsAgent } from './panel-wiring/approval-cards'
import { isBotProject } from '@/lib/bot-project'
import { isBotSession } from '@/lib/session-sidebar-mode'
import { getCachedTurnSummarySettings, subscribeTurnSummarySettings } from '@/lib/turn-summary-settings'
import { loadStoredMessageQueueState } from '@/lib/message-queue'

type AgentLike = ServerAgent | SharedServerAgent | DeferredSessionAgent | SideChatAgent

type AgentWithContextCompaction = AgentLike & {
  state: AgentLike['state'] & {
    contextCompaction?: ServerAgentContextCompaction | null
    contextUsage?: ServerAgentContextUsage | null
    pendingToolApproval?: ServerAgentPendingToolApproval | null
  }
}

type AgentWithCapabilityPrompt = AgentLike & {
  setNextPromptCapabilities?: (capabilities: unknown[]) => void
  setNextPromptContextReferences?: (references: FileContextReference[], onConsumed?: () => void) => void
  setPlanMode?: (mode: boolean, onConsumed?: () => void) => void
}

type AgentWithGoal = AgentLike & {
  state: AgentLike['state'] & { goal?: GoalState | null }
  updateGoal?: (action: GoalAction, objective?: string, options?: GoalActionOptions) => Promise<GoalState | null>
  sessionSource?: string
}

type AgentWithCompaction = AgentLike & {
  sessionSource?: string
}

const CHAT_COMPACT_WIDTH_THRESHOLD = 640
const CHAT_COMPACT_WIDTH_RELEASE = 672

const artifactsKeyByMessages = new WeakMap<readonly unknown[], string>()

function computeArtifactsInputKey(messages: ReadonlyArray<{ role?: string; toolCallId?: string; toolName?: string }>): string {
  let key = String(messages.length)
  for (const message of messages) {
    if (message.role !== 'toolResult') continue
    key += `|${message.toolCallId ?? ''}:${message.toolName ?? ''}`
  }
  return key
}

function artifactsInputKey(messages: ReadonlyArray<{ role?: string; toolCallId?: string; toolName?: string }>): string {
  const cached = artifactsKeyByMessages.get(messages)
  if (cached !== undefined) return cached
  const key = computeArtifactsInputKey(messages)
  artifactsKeyByMessages.set(messages, key)
  return key
}

export type SideChatComposerDraftMemory = {
  get: () => string
  set: (text: string) => void
}

type ChatPanelHostSessionProps = {
  mode?: 'main' | 'side-chat'
  agent: AgentLike | null
  sideChatInputMemory?: SideChatComposerDraftMemory
  revision: number
  agentAccessMode: AgentAccessMode
  agentRuntimeScopeId?: string
  workspaceToolsEnabled: boolean
  project?: ProjectInfo
  projectId?: string
  chatScope?: ChatScope
  capabilities?: ChatCapabilities
}

type ChatPanelHostMessageActionProps = {
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onRollbackForResend?: (messageIndex: number) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => void
  onCopyAnswer: (text: string) => Promise<void> | void
  onForkFromMessage: (messageIndex: number) => void
  disableFork?: boolean
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
}

type ChatPanelHostApprovalProps = {
  onApproveToolCall: (toolCallId: string) => Promise<void> | void
  onRejectToolCall: (toolCallId: string) => Promise<void> | void
  onAnswerAsk?: (askId: string, answers: ServerAgentAskAnswer[], skipped: boolean, remark?: string) => Promise<void> | void
}

type ChatPanelHostArtifactProps = {
  onOpenWorkspaceGitChanges?: () => void
  onOpenLocalFilePath?: (path: string) => void
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  rolledBackTurns?: ReadonlySet<string>
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
  onArtifactsChange?: (artifacts: AiTurnArtifact[]) => void
  onLivePresentArtifacts?: (sessionId: string, artifacts: AiTurnArtifact[]) => void
}

type ChatPanelHostViewProps = {
  composerMascot?: React.ReactNode
  onComposerSend?: (text: string) => void
  onModelSelect?: (anchor?: HTMLElement) => void
  onAccessModeChange: (mode: AgentAccessMode) => void
  onContextUsageDisplayChange?: (sessionId: string, info: ContextUsageDisplayInfo) => void
  onInitialRenderReady?: (sessionId: string) => void
  onInitialRenderError?: (sessionId: string, error: unknown) => void
  restoredDraft?: RestoredDraft
  onRestoredDraftConsumed?: (id: number) => void
  readOnly?: boolean
  approvalReadOnly?: boolean
  approvalReadOnlyMessage?: string
  bypassClientApiKeyCheck?: boolean
  allowModelControls?: boolean
  newChatEmptyState?: boolean
  taskLauncherEnabled?: boolean
  anchorSentUserMessage?: boolean
  taskLauncherVisible?: boolean
  onTaskLauncherDismiss?: () => void
  showTurnNavigation?: boolean
  hideTurnNavigation?: boolean
}

type ChatPanelHostProps = ChatPanelHostSessionProps &
  ChatPanelHostMessageActionProps &
  ChatPanelHostApprovalProps &
  ChatPanelHostArtifactProps &
  ChatPanelHostViewProps

type PropsRef = {
  onCopyAnswer: (text: string) => Promise<void> | void
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onRollbackForResend?: (messageIndex: number) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => void
  onForkFromMessage: (messageIndex: number) => void
  onAccessModeChange: (mode: AgentAccessMode) => void
  onTogglePlanMode: () => void
  onApproveToolCall: (toolCallId: string) => Promise<void> | void
  onRejectToolCall: (toolCallId: string) => Promise<void> | void
  onAnswerAsk?: (askId: string, answers: ServerAgentAskAnswer[], skipped: boolean, remark?: string) => Promise<void> | void
  onOpenWorkspaceGitChanges?: () => void
  onOpenLocalFilePath?: (path: string) => void
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  rolledBackTurns?: ReadonlySet<string>
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
  onArtifactsChange?: (artifacts: AiTurnArtifact[]) => void
  onLivePresentArtifacts?: (sessionId: string, artifacts: AiTurnArtifact[]) => void
  onContextUsageDisplayChange?: (sessionId: string, info: ContextUsageDisplayInfo) => void
  onInitialRenderReady?: (sessionId: string) => void
  onInitialRenderError?: (sessionId: string, error: unknown) => void
  onModelSelect?: (anchor?: HTMLElement) => void
  agentAccessMode: AgentAccessMode
  planMode: boolean
  workspaceToolsEnabled: boolean
  disableFork: boolean
  readOnly: boolean
  approvalReadOnly: boolean
  approvalReadOnlyMessage?: string
  allowModelControls: boolean
  newChatEmptyState: boolean
  bypassClientApiKeyCheck: boolean
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
  capabilities: ChatCapabilities
  gitBranch?: string
  project?: ProjectInfo
}

export function ChatPanelHost({
  mode = 'main',
  agent,
  sideChatInputMemory,
  onModelSelect,
  revision,
  agentAccessMode,
  agentRuntimeScopeId,
  workspaceToolsEnabled,
  project,
  projectId,
  chatScope = 'global',
  onAccessModeChange,
  onRollbackFromMessage,
  onRollbackForResend,
  onRetryFromMessage,
  onCopyAnswer,
  onForkFromMessage,
  onApproveToolCall,
  onRejectToolCall,
  onAnswerAsk,
  onOpenWorkspaceGitChanges,
  onOpenLocalFilePath,
  onOpenFilePreview,
  onRollbackTurn,
  rolledBackTurns,
  onReviewFileChanges,
  onRevealFile,
  onArtifactsChange,
  onLivePresentArtifacts,
  onContextUsageDisplayChange,
  onInitialRenderReady,
  onInitialRenderError,
  restoredDraft,
  onRestoredDraftConsumed,
  disableFork = false,
  readOnly = false,
  approvalReadOnly = false,
  approvalReadOnlyMessage,
  bypassClientApiKeyCheck = false,
  allowModelControls = true,
  newChatEmptyState = false,
  taskLauncherEnabled = false,
  anchorSentUserMessage = false,
  taskLauncherVisible = false,
  onTaskLauncherDismiss,
  showTurnNavigation = true,
  hideTurnNavigation = false,
  rollbackConfirmTitle,
  rollbackConfirmDescription,
  capabilities = QUICKFORGE_CHAT_CAPABILITIES,
  composerMascot,
  onComposerSend,
}: ChatPanelHostProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<WindowedChatSurfaceHandle | null>(null)
  const surfaceSendHooksRef = useRef<{
    onBeforeSend?: () => void | Promise<void>
    dismissSuggestions?: () => void
    availablePluginRows?: () => CapabilitySuggestion[]
    selectPluginCapability?: (pluginName: string) => void
  } | null>(null)
  const restoredDraftIdRef = useRef<number | undefined>(undefined)
  const restoredDraftRef = useRef<RestoredDraft | undefined>(undefined)
  const composerDraftsRef = useRef<Map<string, ComposerDraft>>(new Map())
  const customCommandsRef = useRef<CustomCommandSummary[]>([])
  const lastAppliedRestoredDraftRef = useRef<{ id: number; text: string } | undefined>(undefined)
  const consumedRestoredDraftIdsRef = useRef<Set<number>>(new Set())
  const saveDraftTimerRef = useRef<number | undefined>(undefined)
  const restoredDraftRestoreRef = useRef<ComposerDraftRestoreHandle | null>(null)
  const applyingRestoredDraftRef = useRef(false)
  const readyComposerPanelsRef = useRef<WeakSet<HTMLElement>>(new WeakSet())
  const artifactsSignatureRef = useRef('')
  const artifactsInputKeyRef = useRef('')
  const draftRestoreGuardRef = useRef(createComposerDraftRestoreGuard())
  const [gitBranch, setGitBranch] = useState<string>()
  const [planMode, setPlanMode] = useState(false)
  const [replyWaiting, setReplyWaiting] = useState(false)
  const [modelRetryInfo, setModelRetryInfo] = useState<{ attempt: number; maxAttempts: number } | null>(null)
  const [turnSummaryHandoff, setTurnSummaryHandoff] = useState<TurnSummaryHandoffSnapshot | null>(null)
  const turnSummaryControllerRef = useRef<TurnSummaryHandoffController | null>(null)
  const leaseSupported = typeof (agent as { enableSessionLease?: unknown } | null)?.enableSessionLease === 'function'
  const agentWithLease = agent as unknown as { subscribeSessionLease?: (listener: () => void) => () => void } | null
  const sessionLease = useSyncExternalStore(
    useCallback((listener: () => void) => agentWithLease?.subscribeSessionLease?.(listener) ?? (() => {}), [agentWithLease]),
    () => (agent?.state as { sessionLease?: SessionLeaseSnapshot } | undefined)?.sessionLease,
    () => undefined,
  )
  const leaseObserver = leaseSupported && sessionLease !== undefined && sessionLease.isOwner === false
  const leaseDegraded = leaseSupported && sessionLease?.degraded === true

  const sideChatMode = mode === 'side-chat'
  const effectiveCapabilities = useMemo(
    () => applyChatPagePolicy(sideChatMode ? SIDE_CHAT_UI_CAPABILITIES : capabilities, {
      readOnly,
      disableFork: sideChatMode ? false : disableFork,
    }),
    [sideChatMode, capabilities, readOnly, disableFork],
  )

  useEffect(() => {
    if (!leaseSupported || readOnly || sideChatMode) return
    ;(agent as unknown as { enableSessionLease: () => void }).enableSessionLease()
  }, [agent, leaseSupported, readOnly, sideChatMode])

  const takeOverLease = useCallback(async (): Promise<boolean> => {
    const withLease = agent as unknown as { takeOverSessionLease?: () => Promise<boolean> }
    if (typeof withLease.takeOverSessionLease !== 'function') return false
    return withLease.takeOverSessionLease()
  }, [agent])

  const togglePlanMode = useCallback(() => setPlanMode((mode) => !mode), [])
  const clearPlanMode = useCallback(() => setPlanMode(false), [])

  useEffect(() => {
    const promptAgent = agent as AgentWithCapabilityPrompt | null
    const enabled = effectiveCapabilities.planMode && planMode
    promptAgent?.setPlanMode?.(enabled, enabled ? clearPlanMode : undefined)
    if (!effectiveCapabilities.planMode && planMode) queueMicrotask(clearPlanMode)
  }, [agent, planMode, clearPlanMode, effectiveCapabilities.planMode])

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
    sessionId: agent?.sessionId,
    scope: chatScope,
    projectId,
  }), [agent?.sessionId, chatScope, projectId])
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

  const propsRef = useRef<PropsRef>({
    onCopyAnswer,
    onRollbackFromMessage,
    onRollbackForResend,
    onRetryFromMessage,
    onForkFromMessage,
    onAccessModeChange,
    onTogglePlanMode: togglePlanMode,
    onApproveToolCall,
    onRejectToolCall,
    onAnswerAsk,
    onOpenWorkspaceGitChanges,
    onOpenLocalFilePath,
    onOpenFilePreview,
    onArtifactsChange,
    onLivePresentArtifacts,
    onContextUsageDisplayChange,
    onInitialRenderReady,
    onInitialRenderError,
    onModelSelect,
    agentAccessMode,
    planMode,
    workspaceToolsEnabled,
    disableFork,
    readOnly,
    approvalReadOnly,
    approvalReadOnlyMessage,
    allowModelControls,
    newChatEmptyState,
    bypassClientApiKeyCheck,
    rollbackConfirmTitle,
    rollbackConfirmDescription,
    capabilities: effectiveCapabilities,
    gitBranch,
    project,
  })
  useEffect(() => {
    propsRef.current = {
      onCopyAnswer,
      onRollbackFromMessage,
      onRollbackForResend,
      onRetryFromMessage,
      onForkFromMessage,
      onAccessModeChange,
      onTogglePlanMode: togglePlanMode,
      onApproveToolCall,
      onRejectToolCall,
      onAnswerAsk,
      onOpenWorkspaceGitChanges,
      onOpenLocalFilePath,
      onOpenFilePreview,
      onRollbackTurn,
      rolledBackTurns,
      onReviewFileChanges,
      onRevealFile,
      onArtifactsChange,
      onLivePresentArtifacts,
      onContextUsageDisplayChange,
      onInitialRenderReady,
      onInitialRenderError,
      onModelSelect,
      agentAccessMode,
      planMode,
      workspaceToolsEnabled,
      disableFork,
      readOnly,
      approvalReadOnly,
      approvalReadOnlyMessage,
      allowModelControls,
      newChatEmptyState,
      bypassClientApiKeyCheck,
      rollbackConfirmTitle,
      rollbackConfirmDescription,
      capabilities: effectiveCapabilities,
      gitBranch,
      project,
    }
    restoredDraftRef.current = restoredDraft
  })

  const gitProjectId = project?.id ?? projectId

  useEffect(() => {
    let disposed = false

    if (sideChatMode) {
      return () => { disposed = true }
    }

    const controller = new AbortController()

    queueMicrotask(() => {
      if (disposed) return
      if (!gitProjectId) {
        setGitBranch(undefined)
        return
      }

      getGitStatus(gitProjectId, controller.signal, { light: true })
        .then((status) => {
          if (disposed) return
          setGitBranch(status.isGitRepository ? status.branch : undefined)
        })
        .catch((err: unknown) => {
          if (disposed || controller.signal.aborted) return
          logger.warn('Failed to load git branch:', err)
          setGitBranch(undefined)
        })
    })

    return () => {
      disposed = true
      controller.abort()
    }
  }, [sideChatMode, gitProjectId, revision])

  const decorateFnRef = useRef<(() => void) | null>(null)
  const restoreSideChatDraftRef = useRef<(() => void) | null>(null)
  const scrollSyncRef = useRef<ReturnType<typeof createScrollSync> | null>(null)
  const scheduleDecorateRef = useRef<((mode?: ChatDecorateMode) => void) | null>(null)
  const decorateInFlightRef = useRef(false)
  const requestSurfaceDecorate = useCallback(() => scheduleDecorateRef.current?.(), [])
  const requestSurfaceDecorateNow = useCallback(() => {
    const decorateNow = decorateFnRef.current
    if (!decorateNow || decorateInFlightRef.current) {
      scheduleDecorateRef.current?.()
      return
    }
    decorateNow()
  }, [])
  const taskLauncherStateRef = useRef({ visible: taskLauncherVisible, dismiss: onTaskLauncherDismiss })
  useLayoutEffect(() => {
    taskLauncherStateRef.current = { visible: taskLauncherVisible, dismiss: onTaskLauncherDismiss }
    scheduleDecorateRef.current?.()
  }, [taskLauncherVisible, onTaskLauncherDismiss])
  const slashCatalogProjectIdRef = useRef<string | undefined>(project?.id)

  useEffect(() => {
    slashCatalogProjectIdRef.current = project?.id
  }, [project?.id])

  useEffect(() => {
    let disposed = false

    if (!effectiveCapabilities.commands || !project?.id) {
      customCommandsRef.current = []
      return () => { disposed = true }
    }

    fetch(`/api/project/commands?projectId=${encodeURIComponent(project.id)}`, { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : { commands: [] })
      .then((payload: { commands?: CustomCommandSummary[] }) => {
        if (disposed) return
        customCommandsRef.current = Array.isArray(payload.commands) ? payload.commands : []
        scheduleDecorateRef.current?.()
      })
      .catch(() => {
        if (!disposed) {
          customCommandsRef.current = []
          scheduleDecorateRef.current?.()
        }
      })

    return () => { disposed = true }
  }, [project?.id, revision, effectiveCapabilities.commands])

  const restoreDraftForSession = useCallback((panel: HTMLElement, draft: RestoredDraft, sessionId: string, key: string) => {
    if (draft.sessionId && draft.sessionId !== sessionId) return
    if (!hasDraft(draft)) return
    if (consumedRestoredDraftIdsRef.current.has(draft.id)) return

    const editor = panel.querySelector<import('./chat-utils').MessageEditorElement>('.qf-message-editor')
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
  }, [cancelRestoredDraftRestore, consumeRestoredDraft])

  useEffect(() => {
    const host = hostRef.current
    if (!host || !agent) return
    const panel = host.querySelector<HTMLElement>('.qf-chat-panel')
    if (!panel) return
    const draftRestoreGuard = draftRestoreGuardRef.current
    const readyComposerPanels = readyComposerPanelsRef.current
    setPlanMode(false)
    const sessionId = agent.sessionId
    const turnErrorTracker = createTurnErrorTracker()
    const currentDraftKey = draftKeyRef.current
    const currentDraftContext = draftContextRef.current
    let disposed = false
    let observer: MutationObserver | undefined
    setReplyWaiting(agent.state.isStreaming)
    let cancelInitialRenderReady: (() => void) | undefined
    let cancelHydration: (() => void) | undefined
    let idleHandle: number | undefined
    let hydrationTimer: number | undefined

    let pendingHistoryHydration = false
    let historyHydrated = false
    /**
     * 页面重新可见 / 网络恢复时再收敛一次。
     *
     * 手机被系统挂起后，退避重试的定时器可能已经跑完并放弃，也可能根本没跑；
     * 但窗口仍然是尾部 200 条。`ensureFullHistory` 是幂等的（`baseSeq === 0`
     * 直接返回），所以这里可以无脑触发，不会重复拉取。
     */
    const rehydrateOnVisible = () => {
      if (disposed) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const ensure = (agent as { ensureFullHistory?: (beforeReplace?: () => (() => void) | void) => Promise<boolean> }).ensureFullHistory
      if (typeof ensure !== 'function') return
      void ensure.call(agent, () => surfaceRef.current?.captureScrollAnchor()).catch(() => {})
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', rehydrateOnVisible)
      window.addEventListener('online', rehydrateOnVisible)
    }
    const publishViewReady = () => {
      if (disposed) return
      cancelInitialRenderReady?.()
      cancelInitialRenderReady = scheduleAfterPaint(() => {
        cancelInitialRenderReady = undefined
        if (disposed) return
        markSessionOpen(sessionId, 'first-paint')
        propsRef.current.onInitialRenderReady?.(sessionId)
        if (!pendingHistoryHydration || historyHydrated) return
        historyHydrated = true
        pendingHistoryHydration = false

        const hydrate = (agent as { ensureFullHistory?: (beforeReplace?: () => (() => void) | void) => Promise<boolean> }).ensureFullHistory
        if (typeof hydrate !== 'function') return
        const runHydration = () => {
          if (disposed) return
          void hydrate.call(agent, () => surfaceRef.current?.captureScrollAnchor())
            .catch((error: unknown) => logger.debug('Background history hydration failed:', error))
        }
        if (typeof window.requestIdleCallback === 'function') {
          cancelHydration = () => {
            if (idleHandle !== undefined) window.cancelIdleCallback?.(idleHandle)
          }
          idleHandle = window.requestIdleCallback(runHydration, { timeout: 2000 })
        } else {
          hydrationTimer = window.setTimeout(runHydration, 300)
          cancelHydration = () => {
            if (hydrationTimer !== undefined) window.clearTimeout(hydrationTimer)
          }
        }
      })
    }

    const activityKey = agentRuntimeScopeId ?? agent.sessionId
    const unsubscribeActivity = subscribeSessionViewActivity(
      activityKey,
      (active) => {
        if (disposed) return
        if (!active) {
          composerInput.flushComposerDraft()
          return
        }
        surfaceRef.current?.setAutoScroll(true)
        decorateFnRef.current?.()
        publishViewReady()
      },
    )

    surfaceSendHooksRef.current = {
      dismissSuggestions: () => {
        cmdSuggestions.remove()
        capabilitySuggestions.remove()
        fileReferenceSuggestions.remove()
      },
      onBeforeSend: () => {
        taskLauncher?.hide()
        taskLauncherStateRef.current.dismiss?.()
        if (sideChatMode) {
          sideChatInputMemory?.set('')
          scrollSync.enable()
          return
        }
        draftRestoreGuard.invalidate()
        cancelRestoredDraftRestore()
        const draft = restoredDraftRef.current
        if (draft && (!draft.sessionId || draft.sessionId === sessionId)) {
          consumeRestoredDraft(draft.id)
        }
        cancelPendingDraftSave()
        composerInput.markComposerClearedForSend()
        cmdSuggestions.remove()
        composerDraftsRef.current.delete(currentDraftKey)
        void clearComposerDraft(currentDraftKey).catch((err) => logger.error('Failed to clear composer draft:', err))
        if (anchorSentUserMessage) scrollSync.enableWithAnchor()
        else scrollSync.enable()
      },
    }

    const scrollSync = createScrollSync({
      panel,
      setAutoScroll: (enabled) => surfaceRef.current?.setAutoScroll(enabled),
      // The surface owns the follow flag and the window's right edge; scroll-sync
      // only detects intent. Two copies of either fact drifted apart before and
      // produced both reported symptoms (up-paging bouncing to the bottom, and
      // down-paging running straight to the newest message).
      getFollowing: () => surfaceRef.current?.isFollowing() ?? true,
      canFollowTail: () => surfaceRef.current?.coversTail() ?? true,
      onReachTop: () => {
        const endProgrammaticScroll = scrollSync.beginProgrammaticScroll()
        void Promise.resolve(surfaceRef.current?.loadMoreMessages()).finally(endProgrammaticScroll)
      },
      onReachBottom: () => {
        void surfaceRef.current?.loadNewerMessages()
      },
    })
    scrollSyncRef.current = scrollSync

    const scrollBottomButton = createScrollToBottomButton({
      panel,
      // 窗口不再覆盖尾部时（读者往回翻过页），点击不是滚 scrollHeight，而是
      // 让 surface 重新钉回尾部窗口——滚动到渲染行的末尾会停在半截会话上。
      returnToTail: () => surfaceRef.current?.returnToTail(),
      onJumpSettled: () => {
        const container = panel.querySelector<HTMLElement>('.qf-chat-panel .qf-scroll-container')
        if (!container) return
        const distance = container.scrollHeight - container.scrollTop - container.clientHeight
        if (distance <= 120) scrollSync.enable()
      },
    })
    let turnNavigation: ReturnType<typeof createTurnNavigation> | null = null

    const composerInput = createComposerInputWiring({
      panel,
      hostRef,
      sideChatMode,
      sideChatInputMemory,
      sessionId,
      currentDraftKey,
      currentDraftContext,
      composerDraftsRef,
      readyComposerPanels,
      draftRestoreGuard,
      restoredDraftRef,
      restoredDraftIdRef,
      restoredDraftRestoreRef,
      applyingRestoredDraftRef,
      isDisposed: () => disposed,
      cancelRestoredDraftRestore,
      cancelPendingDraftSave,
      schedulePersistDraft,
      persistCurrentComposerDraft,
      consumeRestoredDraft,
      restoreDraftForSession,
      getSelectedCapabilities: () => capabilitySuggestions.snapshotSelectedCapabilities(),
      restoreSelectedCapabilities: (capabilities) => capabilitySuggestions.restoreSelectedCapabilities(capabilities),
      syncTaskLauncher: () => taskLauncher?.sync(),
      scheduleDecorate: () => scheduleDecorateRef.current?.(),
    })

    const {
      cmdSuggestions,
      capabilitySuggestions,
      taskLauncher,
      fileReferenceSuggestions,
      cleanup: cleanupSuggestions,
    } = setupComposerSuggestions({
      panel,
      currentDraftKey,
      currentDraftContext,
      composerDraftsRef,
      customCommandsRef,
      slashCatalogProjectIdRef,
      schedulePersistDraft,
      surfaceSendHooksRef,
      taskLauncherStateRef,
      handleComposerInteraction: composerInput.handleComposerInteraction,
      isComposerReady: composerInput.isReady,
      isDisposed: () => disposed,
      taskLauncherEnabled,
      sideChatMode,
      readOnly,
      capabilitiesEnabled: effectiveCapabilities.capabilitySuggestions,
      agent,
      projectId: project?.id ?? projectId,
    })

    const messageQueueWiring = setupMessageQueueWiring({
      panel,
      sessionId,
      agent,
      sideChatMode,
      readOnly,
      isDisposed: () => disposed,
      getCapabilities: () => propsRef.current.capabilities,
      // A pending ask_user owns the composer while it waits: its text is the
      // answer to the card, not a steer message (steering is drained at the
      // next turn boundary, which the blocked tool call never reaches).
      isAskPending: () => Boolean((agent as unknown as { state: { pendingAsk?: unknown } }).state.pendingAsk),
      submitAskText: (text) => submitAskTextToPendingAsk(panel, text),
      onComposerCleared: () => {
        taskLauncher?.cancel()
        cmdSuggestions.remove()
        capabilitySuggestions.remove()
        fileReferenceSuggestions.remove()
        composerInput.handleEditorInput('')
      },
    })
    const messageQueue = messageQueueWiring.controller

    restoreSideChatDraftRef.current = sideChatMode ? composerInput.restoreSideChatDraft : null

    const compactionAvailable = !sideChatMode && !readOnly
      && !('shareId' in agent)
      && (agent as AgentWithCompaction).sessionSource !== 'acp'
      && effectiveCapabilities.compaction
    const leaseObservedNow = () => {
      if (typeof (agent as { enableSessionLease?: unknown }).enableSessionLease !== 'function') return false
      const lease = (agent.state as { sessionLease?: SessionLeaseSnapshot }).sessionLease
      return lease !== undefined && lease.isOwner === false
    }
    const agentCanWrite = () => {
      const canWrite = (agent as { canWrite?: () => boolean }).canWrite
      return typeof canWrite !== 'function' || canWrite.call(agent)
    }

    let turnSummaryController: TurnSummaryHandoffController | null = null
    const manualCompaction = setupManualCompaction({
      sessionId,
      isStreaming: () => agent.state.isStreaming,
      canWrite: agentCanWrite,
      send: async (text) => {
        const send = await waitForComposerSend(panel)
        if (!send) return false
        send(text)
        return true
      },
      addToast: (toast) => useTaskToastsStore.getState().addToast(toast),
      onChange: () => {
        if (!disposed) window.requestAnimationFrame(() => contextUsage.update())
        turnSummaryController?.refresh()
      },
    })

    const isGoalActivelyRunning = () => {
      const status = (agent.state as { goal?: { status?: string } | null }).goal?.status
      return status === 'running'
        || status === 'planning'
        || status === 'executing'
        || status === 'pausing'
        || status === 'resuming'
    }
    const isCompactionNoticeSummarizing = () => (
      (agent.state as { compactionNotice?: { phase?: string } | null }).compactionNotice?.phase === 'summarizing'
    )
    const turnSummaryHandoffAvailable = compactionAvailable
      && !isBotSession(sessionId, [])
      && !isBotProject(propsRef.current.project)
    turnSummaryController = turnSummaryHandoffAvailable
      ? setupTurnSummaryHandoff({
          sessionId,
          getMessages: () => agent.state.messages,
          getSettings: getCachedTurnSummarySettings,
          isEligible: () => (
            !disposed
            && !isBotProject(propsRef.current.project)
            && !agent.state.isStreaming
            && !leaseObservedNow()
            && agentCanWrite()
            && !manualCompaction.isCompacting()
            && !isCompactionNoticeSummarizing()
            && !isGoalActivelyRunning()
            && loadStoredMessageQueueState(sessionId).items.length === 0
          ),
          isStreaming: () => agent.state.isStreaming,
          canWrite: agentCanWrite,
          send: async (text) => {
            const send = await waitForComposerSend(panel)
            if (!send) return false
            send(text)
            return true
          },
          addToast: (toast) => useTaskToastsStore.getState().addToast(toast),
          onChange: (nextSnapshot) => {
            if (!disposed) setTurnSummaryHandoff(nextSnapshot)
          },
        })
      : null
    turnSummaryControllerRef.current = turnSummaryController
    setTurnSummaryHandoff(turnSummaryController ? turnSummaryController.getSnapshot() : null)
    const unsubscribeTurnSummarySettings = turnSummaryController
      ? subscribeTurnSummarySettings(() => turnSummaryController?.refresh())
      : () => {}

    const contextUsage = createContextUsageIndicator({
      panel,
      getContextWindow: () => agent.state.model?.contextWindow ?? 0,
      getServerContextUsage: () => (agent as AgentWithContextCompaction).state.contextUsage ?? null,
      getIsCompacted: () => Boolean((agent as AgentWithContextCompaction).state.contextCompaction?.summaryMessage),
      getGitBranch: () => propsRef.current.gitBranch,
      onGitBranchClick: () => {
        if (!sideChatMode) propsRef.current.onOpenWorkspaceGitChanges?.()
      },
      renderInline: false,
      renderModelRing: !sideChatMode && getCachedToolDisplaySettings().showContextUsage,
      onDisplayChange: (info) => {
        if (!sideChatMode) propsRef.current.onContextUsageDisplayChange?.(agent.sessionId, info)
      },
      getCompactionState: compactionAvailable ? () => ({
        compacting: manualCompaction.isCompacting(),
        disabled: agent.state.isStreaming || leaseObservedNow() || !agentCanWrite(),
      }) : undefined,
      onCompact: compactionAvailable ? manualCompaction.trigger : undefined,
    })

    // Composer input / file-change handlers and the draft write rules live in
    // `panel-wiring/composer-input.ts` (`composerInput` above).

    const syncProcessStreamingState = () => {
      if (agent.state.isStreaming) {
        panel.dataset.quickforgeAgentStreaming = 'true'
      } else {
        delete panel.dataset.quickforgeAgentStreaming
      }
    }

    let artifactsExtractionScheduled = false
    const scheduleArtifactsExtraction = () => {
      if (disposed || artifactsExtractionScheduled) return
      artifactsExtractionScheduled = true
      const run = () => {
        artifactsExtractionScheduled = false
        if (disposed) return
        const artifacts = extractSessionArtifacts(agent.state.messages as import('@earendil-works/pi-agent-core').AgentMessage[])
        const artifactsSignature = JSON.stringify(artifacts.map((artifact) => [artifact.source, artifact.path, artifact.command, artifact.outputFile, artifact.confidence, artifact.preview, artifact.defaultPreview, artifact.addedLines, artifact.removedLines]))
        if (artifactsSignature !== artifactsSignatureRef.current) {
          artifactsSignatureRef.current = artifactsSignature
          propsRef.current.onArtifactsChange?.(artifacts)
        }
      }
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 500 })
      } else {
        run()
      }
    }

    const messageRowSnapshot = createMessageRowSnapshot(panel)

    // --- The core decoration function (called on DOM changes & prop changes) ---
    const decorate = () => {
      if (disposed) return
      if (!panel.isConnected) return

      syncProcessStreamingState()

      // Read the committed React window, not a newer SSE snapshot whose DOM
      // has not committed yet. Extras are lookup-only toolResults.
      const displayMessages = (): MessageWithUsage[] => (surfaceRef.current?.getWindowMessages() ?? []) as MessageWithUsage[]
      const messageIndexOffset = surfaceRef.current?.getWindowStart() ?? 0

      const props = propsRef.current
      messageRowSnapshot.invalidate()
      const messageRows = messageRowSnapshot.rows()
      if (!sideChatMode) {
        const inputKey = artifactsInputKey(agent.state.messages as MessageWithUsage[])
        if (inputKey !== artifactsInputKeyRef.current) {
          artifactsInputKeyRef.current = inputKey
          scheduleArtifactsExtraction()
        }
      }

      try {
        decorateMessages({
          panel,
          getMessages: displayMessages,
          messageIndexOffset,
          getMessageAtFullIndex: (fullIndex) => surfaceRef.current?.getMessageAt(fullIndex) as MessageWithUsage | undefined,
          messageRows,
          isStreaming: () => agent.state.isStreaming,
          onCopyAnswer: props.onCopyAnswer,
          onRollbackFromMessage: props.onRollbackFromMessage,
          onEditMessageAndResend: propsRef.current.onRollbackForResend
            ? async (messageIndex, text) => {
                const rolledBack = await propsRef.current.onRollbackForResend!(messageIndex)
                if (!rolledBack) return false
                const send = await waitForComposerSend(panel)
                if (!send) return false
                send(text)
                return true
              }
            : undefined,
          onRetryFromMessage: props.onRetryFromMessage,
          onForkFromMessage: props.onForkFromMessage,
          onRetryAfterError: (errorMessage, fallbackRetry) => {
            const serverAgent = agent as ServerAgent
            if (typeof serverAgent.retryFailedPrompt === 'function') {
              void serverAgent.retryFailedPrompt(errorMessage as import('@earendil-works/pi-agent-core').AgentMessage).then((retried) => {
                if (retried) return
                fallbackRetry()
              })
              return
            }
            fallbackRetry()
          },
          onSwitchModel: sideChatMode ? undefined : (anchor) => {
            propsRef.current.onModelSelect?.(anchor)
          },
          turnErrorTracker,
          onOpenLocalFilePath: props.onOpenLocalFilePath,
          onOpenFilePreview: props.onOpenFilePreview,
          onRollbackTurn: props.readOnly ? undefined : props.onRollbackTurn,
          rolledBackTurns: props.rolledBackTurns,
          getArtifactMessages: () => agent.state.messages as MessageWithUsage[],
          onReviewFileChanges: props.onReviewFileChanges,
          onRevealFile: props.readOnly ? undefined : props.onRevealFile,
          disableFork: !props.capabilities.forkFromMessage,
          allowRollback: props.capabilities.rollback,
          allowRetry: props.capabilities.retry,
          historyActionsDisabled: sideChatMode,
          readOnly: props.readOnly,
          rollbackConfirmTitle: props.rollbackConfirmTitle,
          rollbackConfirmDescription: props.rollbackConfirmDescription,
        })
      } catch (error) {
        logger.warn('Failed to decorate chat messages:', error)
      }

      try {
        decorateEditor({
          panel,
          planMode: props.planMode,
          onTogglePlanMode: props.onTogglePlanMode,
          workspaceToolsEnabled: props.workspaceToolsEnabled,
          readOnly: props.readOnly,
          allowModelControls: sideChatMode || (props.allowModelControls && props.capabilities.modelSelection),
          planModeEnabled: props.capabilities.planMode,
          accessModeEnabled: props.capabilities.accessMode,
          commandSuggestionsEnabled: props.capabilities.commands,
          capabilitySuggestionsEnabled: props.capabilities.capabilitySuggestions,
          attachmentsEnabled: props.capabilities.attachments,
          fileReferenceSuggestionsEnabled: !sideChatMode,
          subagentRunningIndicatorEnabled: !sideChatMode && !props.readOnly,
          getPendingToolCalls: () => agent.state.pendingToolCalls,
          getBackgroundCommands: () => (agent as ServerAgent).state.backgroundCommands ?? [],
          disabledControls: sideChatMode,
          onInput: composerInput.handleEditorInput,
          onFilesChange: composerInput.handleEditorFilesChange,
          sessionId,
          onOpenLocalFilePath: props.onOpenLocalFilePath,
          removeCommandSuggestions: cmdSuggestions.remove,
          updateCommandSuggestions: cmdSuggestions.update,
          setupCommandTextareaHandler: cmdSuggestions.setupTextareaHandler,
          removeCapabilitySuggestions: capabilitySuggestions.remove,
          updateCapabilitySuggestions: capabilitySuggestions.update,
          setupCapabilityTextareaHandler: capabilitySuggestions.setupTextareaHandler,
          removeFileReferenceSuggestions: fileReferenceSuggestions.remove,
          updateFileReferenceSuggestions: fileReferenceSuggestions.update,
          setupFileReferenceTextareaHandler: fileReferenceSuggestions.setupTextareaHandler,
          syncContextChips: () => {
            capabilitySuggestions.syncChips()
            fileReferenceSuggestions.syncChips()
          },
          onBeforeSend: (input = '') => {
            taskLauncher?.hide()
            taskLauncherStateRef.current.dismiss?.()
            if (sideChatMode) return
            onComposerSend?.(input)
            requestAndroidRemoteSystemNotificationPermissionOnce()
            const capabilities = props.capabilities.capabilitySuggestions
              ? capabilitySuggestions.consumeSelectedCapabilities()
              : []
            const editor = panel.querySelector<import('./chat-utils').MessageEditorElement>('.qf-message-editor')
            const contextReferences = editor?.contextReferences ? [...editor.contextReferences] : []
            const promptAgent = agent as AgentWithCapabilityPrompt
            promptAgent.setNextPromptCapabilities?.(capabilities)
            promptAgent.setNextPromptContextReferences?.(contextReferences, () => {
              const currentEditor = panel.querySelector<import('./chat-utils').MessageEditorElement>('.qf-message-editor')
              if (!currentEditor) return
              currentEditor.contextReferences = (currentEditor.contextReferences ?? []).filter((reference) => !contextReferences.some(
                (sent) => sent.projectId === reference.projectId && sent.path === reference.path,
              ))
              currentEditor.requestUpdate?.()
              fileReferenceSuggestions.syncChips()
              composerInput.updateSideChatInputMemory()
            })
          },
        })
        // The native thinking selector stays hidden in the React surface
        // (enableThinkingSelector=false); the QuickForge thinking control is
        // injected by the decoration layer (thinking-level-controls), exactly
        // like the previous patch-thinking-selector({hideSelector:true}) setup.
      } catch { /* continue to todo summary */ }

      try {
        taskLauncher?.sync()
      } catch (error) {
        logger.warn('Failed to sync task launcher:', error)
      }

      try {
        messageQueue.update()
      } catch (error) {
        logger.warn('Failed to update queued messages panel:', error)
      }

      syncPendingApprovalCards({
        panel,
        agent: agent as unknown as ApprovalCardsAgent,
        sideChatMode,
        props,
        propsRef,
      })

      if (props.capabilities.contextUsage) contextUsage.update()
      else contextUsage.cleanup()
      turnNavigation?.update()
      scrollSync.setup()
      scrollBottomButton.setup()
      if (scrollSync.isEnabled) {
        scrollSync.scheduleScrollToBottom()
      }
    }

    const decoratePipeline = setupDecoratePipeline({
      panel,
      host,
      sessionId,
      decorate,
      decorateStreaming: () => {
        decorateStreamingMessages(panel, messageRowSnapshot.rows(), agent.state.isStreaming)
        scrollBottomButton.setup()
      },
      decorateFnRef,
      decorateInFlightRef,
      isDisposed: () => disposed,
      syncProcessStreamingState,
      isScrollFollowing: () => scrollSync.isEnabled,
      scheduleScrollToBottom: () => scrollSync.scheduleScrollToBottom(),
    })
    scheduleDecorateRef.current = decoratePipeline.schedule

    getLocalWorkspaceTools(agent.state.tools)
    const initializePanel = new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve())
      })
    })

    void initializePanel.then(() => {
      if (disposed) return

      messageQueueWiring.hydrate()

      composerInput.restoreInitialDraft()

      observer = decoratePipeline.startObserver()

      window.requestAnimationFrame(() => {
        if (disposed) return
        decoratePipeline.runDecorate()
      })

      const notifyInitialRenderReady = () => {
        if (disposed) return
        pendingHistoryHydration = true
        publishViewReady()
      }
      notifyInitialRenderReady()
    }, (error: unknown) => {
      if (disposed) return
      logger.error('Failed to initialize chat panel:', error)
      propsRef.current.onInitialRenderError?.(sessionId, error)
    })

    if (showTurnNavigation) {
      turnNavigation = createTurnNavigation({
        host,
        panel,
        getMessages: () => agent.state.messages as import('@earendil-works/pi-agent-core').AgentMessage[],
        isStreaming: () => agent.state.isStreaming,
        beginProgrammaticScroll: scrollSync.beginProgrammaticScroll,
        showMessageIndex: (index) => surfaceRef.current?.showMessageIndex(index) ?? Promise.resolve(),
        onWindowChanged: () => scheduleDecorateRef.current?.(),
      })
    }

    const unsubscribeScrollEvents = agent.subscribe((event) => {
      if (event.type === 'agent_start') {
        decoratePipeline.resetProcessHandoff()
        setReplyWaiting(true)
        syncProcessStreamingState()
        scheduleDecorateRef.current?.()
        scrollSync.enable()
        // A new run started — ServerAgent clears any pending approval/ask in
        // its state machine; the decorate above re-renders without the card.
      }
      if (event.type === 'message_start' || event.type === 'message_update' || event.type === 'message_end' || event.type === 'turn_end' || event.type === 'agent_end') {
        syncProcessStreamingState()
        const eventMessage = (event as { message?: { role?: string } }).message
        if (event.type === 'message_start' && eventMessage?.role === 'assistant') {
          decoratePipeline.resetProcessHandoff()
          scrollBottomButton.notifyNewAssistantMessage()
        }
        if (event.type === 'message_update' || eventMessage?.role === 'assistant') {
          setReplyWaiting(false)
          setModelRetryInfo(null)
        }
        scheduleDecorateRef.current?.(event.type === 'message_update' && agent.state.isStreaming ? 'streaming' : 'full')
        if (event.type === 'message_end' && eventMessage?.role === 'assistant') {
          decoratePipeline.scheduleProcessHandoff()
        }
        if (scrollSync.isEnabled) scrollSync.scheduleScrollToBottom()
      }
      if ((event as { type: string }).type === 'messages_replaced') {
        const draft = restoredDraftRef.current
        if (draft && restoredDraftIdRef.current === draft.id) {
          restoreDraftForSession(panel, draft, sessionId, currentDraftKey)
        }
      }
      const eventType = (event as { type: string }).type
      if (eventType === 'tool_execution_update') {
        decoratePipeline.scheduleToolInterfaceUpdate('streaming')
      } else if (eventType === 'background_commands' || eventType === 'tool_execution_start' || eventType === 'tool_execution_end') {
        decoratePipeline.scheduleToolInterfaceUpdate()
      }
      if (eventType === 'tool_execution_end' && !sideChatMode) {
        const liveArtifacts = extractToolExecutionArtifacts(event as ToolExecutionEvent)
        if (liveArtifacts.length > 0 && isSessionViewActive(activityKey)) {
          propsRef.current.onLivePresentArtifacts?.(sessionId, liveArtifacts)
        }
      }
      if (eventType === 'error') {
        setModelRetryInfo(null)
      }
      if (eventType === 'persist_degraded') {
        scheduleDecorateRef.current?.()
      }
      if (eventType === 'goal_updated') {
        scheduleDecorateRef.current?.()
      }
      if (eventType === 'session_lease') {
        // 租约易主（另一个窗口接管/释放，或本页心跳拿到/丢掉）：只影响作曲区
        // 可用性与提示条，不改消息结构。重渲染由 `subscribeSessionLease` 的
        // `useSyncExternalStore` 订阅承担，这里不做任何事。
      }
      if (eventType === 'model_stream_retry') {
        const retryEvent = event as { attempt?: number; maxAttempts?: number; recovered?: boolean }
        if (retryEvent.recovered === true) setModelRetryInfo(null)
        else if (typeof retryEvent.attempt === 'number' && typeof retryEvent.maxAttempts === 'number') {
          setModelRetryInfo({ attempt: retryEvent.attempt, maxAttempts: retryEvent.maxAttempts })
        }
      }
      if (event.type === 'agent_end') {
        setReplyWaiting(false)
        setModelRetryInfo(null)
        syncProcessStreamingState()
        decoratePipeline.scheduleProcessHandoff()
        messageQueueWiring.onAgentEnd((event as { status?: string }).status)
      }
      if (eventType === 'auto_compact_completed' || eventType === 'messages_replaced' || eventType === 'message_metadata_updated') {
        scheduleDecorateRef.current?.()
        window.requestAnimationFrame(() => scheduleDecorateRef.current?.())
      }
      manualCompaction.handleEvent(event as ManualCompactionEvent)
      turnSummaryController?.handleEvent(event as TurnSummaryHandoffEvent)
      if (eventType === 'auto_compact_failed') {
        logger.warn(t('autoCompactFailed'))
      }
      if (!sideChatMode && (event as Record<string, unknown>).type === 'tool_approval_required') {
        scheduleDecorateRef.current?.()
      }
      if (!sideChatMode && (event as Record<string, unknown>).type === 'ask_user_required') {
        scheduleDecorateRef.current?.()
      }
      if ((event as Record<string, unknown>).type === 'ask_user_answered') {
        scheduleDecorateRef.current?.()
      }
    })

    return () => {
      disposed = true
      unsubscribeTurnSummarySettings()
      turnSummaryController?.cleanup()
      if (turnSummaryControllerRef.current === turnSummaryController) {
        turnSummaryControllerRef.current = null
      }
      setTurnSummaryHandoff(null)
      manualCompaction.cleanup()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', rehydrateOnVisible)
        window.removeEventListener('online', rehydrateOnVisible)
      }
      draftRestoreGuard.invalidate()
      cancelRestoredDraftRestore()
      cancelPendingDraftSave()
      cancelInitialRenderReady?.()
      cancelHydration?.()
      unsubscribeActivity()
      composerInput.flushComposerDraft()
      cleanupSuggestions()
      contextUsage.cleanup()
      turnNavigation?.cleanup()
      scrollSync.cleanup()
      scrollSyncRef.current = null
      scrollBottomButton.cleanup()
      taskLauncher?.dispose()
      removeSubagentRunningIndicator(panel)
      messageQueueWiring.cleanup()
      unsubscribeScrollEvents()
      observer?.disconnect()
      decoratePipeline.cleanup()
      restoreSideChatDraftRef.current = null
      surfaceSendHooksRef.current = null
      // The ChatSurface DOM itself is owned by React (keyed by runtime scope /
      // session id) and unmounts on its own; decorations injected into it are
      // dropped with the subtree.
    }
  }, [agent, agentRuntimeScopeId, sideChatMode, project?.id, projectId, readOnly, showTurnNavigation, taskLauncherEnabled, anchorSentUserMessage, onComposerSend, effectiveCapabilities.capabilitySuggestions, effectiveCapabilities.goal, effectiveCapabilities.compaction, cancelPendingDraftSave, cancelRestoredDraftRestore, consumeRestoredDraft, persistCurrentComposerDraft, restoreDraftForSession, schedulePersistDraft, sideChatInputMemory]) // Recreate only when the agent, the scope id (the activity channel is keyed by it), explicit host mode, project reference scope, or host-level navigation mode changes; callback deps are stable

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    host.classList.toggle('quickforge-chat-panel-empty-host', newChatEmptyState)
    host.dataset.quickforgeEmptyChat = newChatEmptyState ? 'true' : 'false'
  }, [newChatEmptyState])

  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? host.getBoundingClientRect().width
      if (width > 0 && width < CHAT_COMPACT_WIDTH_THRESHOLD) host.classList.add('quickforge-chat-compact')
      else if (width >= CHAT_COMPACT_WIDTH_RELEASE) host.classList.remove('quickforge-chat-compact')
      // 介于两者之间时保持现状（滞回，避免拖动侧栏时抖动）
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    decorateFnRef.current?.()
    if (sideChatMode) restoreSideChatDraftRef.current?.()
  }, [sideChatMode, agentAccessMode, planMode, workspaceToolsEnabled, gitBranch, disableFork, readOnly, approvalReadOnly, approvalReadOnlyMessage, allowModelControls, capabilities, revision, rolledBackTurns])

  useEffect(() => {
    if (sideChatMode) return
    const draft = restoredDraftRef.current
    if (!draft || !hostRef.current) return
    const sessionId = (agent as ServerAgent | SharedServerAgent | null)?.sessionId ?? ''
    if (draft.sessionId && draft.sessionId !== sessionId) return
    if (consumedRestoredDraftIdsRef.current.has(draft.id)) return
    const panel = hostRef.current.querySelector('.qf-chat-panel')
    if (!panel) return
    restoreDraftForSession(panel as HTMLElement, draft, sessionId, draftKeyRef.current)
  }, [sideChatMode, restoredDraft, agent, restoreDraftForSession])

  useEffect(() => {
    turnSummaryControllerRef.current?.refresh()
  }, [leaseObserver, leaseDegraded, replyWaiting, readOnly, revision, rolledBackTurns])

  return (
    <div
      ref={hostRef}
      className="quickforge-chat-panel-host min-h-0 flex-1 overflow-hidden"
      data-turn-navigation={hideTurnNavigation ? 'hidden' : undefined}
    >
      {agent ? (
        <ChatSurface
          key={agentRuntimeScopeId ?? agent.sessionId}
          ref={surfaceRef}
          onWindowChanged={requestSurfaceDecorate}
          onProcessGroupsReleased={requestSurfaceDecorateNow}
          agent={agent as unknown as ChatSurfaceProps['agent']}
          enableAttachments={effectiveCapabilities.attachments}
          enableModelSelector={sideChatMode || (allowModelControls && effectiveCapabilities.modelSelection)}
          enableCompactionDivider={!sideChatMode && effectiveCapabilities.compaction}
          readOnly={readOnly}
          chatPanelRevision={revision}
          commandActionsEnabled={!sideChatMode && !readOnly}
          onApiKeyRequired={
            sideChatMode || !effectiveCapabilities.clientApiKeyCheck || bypassClientApiKeyCheck
              ? undefined
              : (provider: string) => promptApiKey(provider)
          }
          onBeforeSend={() => surfaceSendHooksRef.current?.onBeforeSend?.()}
          isReplyWaiting={replyWaiting}
          onBeforeAbort={() => surfaceSendHooksRef.current?.dismissSuggestions?.()}
          enableConnectionNotices={!sideChatMode}
          onOpenLocalFilePath={readOnly ? undefined : onOpenLocalFilePath}
          enableComposerPlusMenu={Boolean(
            !readOnly
            && (effectiveCapabilities.attachments || effectiveCapabilities.capabilitySuggestions || sideChatMode),
          )}
          availablePluginRows={() => surfaceSendHooksRef.current?.availablePluginRows?.() ?? []}
          selectPluginCapability={(pluginName) => surfaceSendHooksRef.current?.selectPluginCapability?.(pluginName)}
          onDismissComposerSuggestions={() => surfaceSendHooksRef.current?.dismissSuggestions?.()}
          planMode={planMode}
          onTogglePlanMode={() => propsRef.current.onTogglePlanMode()}
          showPlanModeControl={effectiveCapabilities.planMode}
          agentAccessMode={agentAccessMode}
          onAccessModeChange={(mode) => propsRef.current.onAccessModeChange(mode)}
          showAgentAccessControl={sideChatMode || (effectiveCapabilities.accessMode && workspaceToolsEnabled)}
          composerControlsDisabled={sideChatMode}
          composerMascot={composerMascot}
          leaseObserver={leaseObserver}
          leaseDegraded={leaseDegraded}
          onTakeOverLease={takeOverLease}
          enableGoalStrip={!sideChatMode
            && effectiveCapabilities.goal
            && !('shareId' in agent)
            && (agent as AgentWithGoal).sessionSource !== 'acp'}
          sessionId={agent.sessionId}
          onGoalAction={async (action, objective) => {
            const target = agent as AgentWithGoal
            if (typeof target.updateGoal !== 'function') throw new Error(t('goalUnavailable'))
            await target.updateGoal(action, objective)
          }}
          modelRetryInfo={modelRetryInfo}
          turnSummaryHandoff={turnSummaryHandoff}
          onConfirmTurnSummaryHandoff={() => {
            void turnSummaryControllerRef.current?.confirm()
          }}
          onSnoozeTurnSummaryHandoff={() => {
            turnSummaryControllerRef.current?.snooze()
          }}
          onModelSelect={sideChatMode ? undefined : () => {
            const anchor = hostRef.current?.querySelector<HTMLElement>('.quickforge-model-trigger') ?? undefined
            propsRef.current.onModelSelect?.(anchor)
          }}
        />
      ) : null}
    </div>
  )
}
