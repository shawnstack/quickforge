/* eslint-disable react-refresh/only-export-components -- exports the ChatSurface component plus the pure send flow, agent snapshot and release-gate helpers covered by tests. */
import { Component, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createMessageWindow, type MessageWindowController } from '../windowed-messages'
import { createScrollOwner, type ScrollOwner } from '../scroll-owner'
import { isInsideHiddenView } from '@/lib/session-view-activity'
import { releaseProcessGroups } from '../panel-decoration/process-folding'
import { getAppStorage } from '@/storage'
import type {
  Agent,
  AgentEvent,
  AgentMessage,
  AgentTool,
  Api,
  Attachment,
  ChatSurfaceHandle,
  ChatSurfaceProps,
  Model,
  ThinkingLevel,
  UserMessageWithAttachments,
  AssistantMessage as AssistantMessageType,
} from './ChatTypes'
import type { SurfaceEditorBridgeElement } from './ChatTypes'
import type { SseConnectionStatus, ServerAgentCompactionNotice } from '@/lib/server-agent'
import type { SessionLeaseFailure, SessionLeaseSnapshot } from '@/lib/session-lease-client'
import type { GoalAction, GoalState } from '@/lib/goal'
import type { CapabilitySuggestion } from '../capability-suggestions'
import type { AgentAccessMode } from '@/lib/types'
import { t } from '@/lib/i18n'
import { showAlert } from '@/components/ui/confirm-dialog'
import { MessageList } from './MessageList'
import { MessageEditor } from './MessageEditor'
import { TodoWriteSummary } from './TodoWriteSummary'
import { GoalControlStrip } from './GoalControlStrip'
import { TurnSummaryHandoffStrip } from './TurnSummaryHandoffStrip'
import type { TurnSummaryHandoffSnapshot } from '../panel-wiring/turn-summary-handoff'
import { ComposerPlusPopover, ComposerPlusTrigger, useComposerPlusMenu } from './ComposerPlusMenu'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { AgentAccessMenu, AgentAccessTrigger, PlanModeTrigger, positionAgentAccessMenu } from './ComposerAccessControls'
import { registerAgentAccessMenuCloser } from '../panel-decoration/agent-access-menu'
import { ModelRetryNotice, ReconnectNotice, SessionLeaseStrip, UnreachableStrip, useSseConnectionStatus, type ModelRetryInfo } from './ConnectionNotices'
import type { ContextCompactionState } from './ContextCompactionNotice'
import { resolveAssistantWaitingRow } from './AssistantWaitingBubble'
import { isRenderableMessage, messageRenderKeys } from './content-parts'
import { CommandActionsEnabledContext, LocalFilePathHandlerContext } from './surface-context'
import { createComposerStore } from './composer-store'
import {
  readLatestTodoWriteSnapshot,
  type TodoWriteMessage,
  type TodoWriteSnapshot,
} from '../panel-decoration/todo-write-summary'
import { buildGoalControlStripView } from '../panel-decoration/goal-control-strip'

export interface SendMessageContext {
  pastedFilePaths?: import('@/lib/pasted-path-ranges').PastedPathRange[]
  getApiKey: (provider: string) => Promise<string | null>
  onApiKeyRequired?: (provider: string) => Promise<boolean>
  onBeforeSend?: () => void | Promise<void>
  isStreaming: () => boolean
  getProvider: () => string | undefined
  clearEditor: () => void
  restoreEditor?: (input: string, attachments: Attachment[] | undefined) => void
  enableAutoScroll: () => void
  prompt: (message: string | UserMessageWithAttachments | { role: 'user'; content: string; timestamp: number; details: { pastedFilePaths: NonNullable<SendMessageContext['pastedFilePaths']> } }) => Promise<boolean | void>
  onError?: (message: string) => void
}

/**
 * Send-message flow (one send = one user message):
 * - Abort on empty input (no attachments) or while streaming.
 * - Read the provider key from local storage; when missing, ask
 *   `onApiKeyRequired` and abort when it resolves false.
 * - Re-check streaming after the awaits above (the key dialog can stay open
 *   for minutes while another turn starts) and drop the send when live.
 * - Run `onBeforeSend`, clear the editor, re-enable auto-scroll, then prompt
 *   with a `user-with-attachments` message when attachments exist.
 * - When the prompt rejects, or resolves `false` because the server refused the
 *   send (HTTP failure / write-lease conflict / disposed session), restore the
 *   draft through `restoreEditor` and surface the failure via `onError` instead
 *   of losing the composer text.
 */
export async function runSendMessage(input: string, attachments: Attachment[] | undefined, context: SendMessageContext): Promise<void> {
  const hasAttachments = !!(attachments && attachments.length > 0)
  if ((!input.trim() && !hasAttachments) || context.isStreaming()) return

  const provider = context.getProvider()
  if (provider === undefined) {
    context.onError?.(t('chatNoModelSet'))
    return
  }

  const apiKey = await context.getApiKey(provider)
  if (!apiKey) {
    if (!context.onApiKeyRequired) {
      context.onError?.('No API key configured and no onApiKeyRequired handler set')
      return
    }
    const success = await context.onApiKeyRequired(provider)
    if (!success) return
  }

  if (context.isStreaming()) return

  if (context.onBeforeSend) {
    await context.onBeforeSend()
  }

  context.clearEditor()
  context.enableAutoScroll()

  try {
    const details = context.pastedFilePaths?.length ? { pastedFilePaths: context.pastedFilePaths } : undefined
    const result = hasAttachments
      ? await context.prompt({
          role: 'user-with-attachments',
          content: input,
          ...(details ? { details } : {}),
          attachments: attachments as Attachment[],
          timestamp: Date.now(),
        })
      : await context.prompt(details ? { role: 'user', content: input, timestamp: Date.now(), details } : input)
    if (result === false) {
      context.restoreEditor?.(input, attachments)
      context.onError?.(t('chatSendFailedNotAccepted'))
    }
  } catch (error) {
    context.restoreEditor?.(input, attachments)
    context.onError?.(t('chatSendFailed', { error: error instanceof Error ? error.message : String(error) }))
  }
}

export interface AgentSurfaceSnapshot {
  messages: AgentMessage[]
  tools: AgentTool[]
  isStreaming: boolean
  pendingToolCalls: ReadonlySet<string>
  streamingMessage?: AgentMessage
  model?: Model<Api>
  thinkingLevel: ThinkingLevel
  persistDegraded: boolean
  sessionLease?: SessionLeaseSnapshot
  contextCompaction?: ContextCompactionState | null
  compactionNotice?: ServerAgentCompactionNotice | null
  goal?: GoalState | null
  todoSnapshot: { snapshot: TodoWriteSnapshot; key: string } | null
}

/**
 * Shallow "no observable change" checks for snapshot identity reuse (R1 F1a).
 *
 * Every writer of `state.messages` / `state.tools` / `state.pendingToolCalls`
 * swaps in fresh containers with fresh element objects for changed entries
 * (`upsertMessage`, `upsertToolResult`, `mergeGoalIterationMarkers`, server
 * snapshot replacement, `new Set([...])`) and never mutates an already
 * published message object in place, so "same length + same element
 * references" (same size + same members for Sets) means "no visible change".
 */
function sameArrayItems<T>(previous: readonly T[] | undefined, next: readonly T[]): boolean {
  if (previous === undefined || previous.length !== next.length) return false
  for (let index = 0; index < next.length; index++) {
    if (previous[index] !== next[index]) return false
  }
  return true
}

function sameSetItems<T>(previous: ReadonlySet<T> | undefined, next: ReadonlySet<T>): boolean {
  if (previous === undefined || previous.size !== next.size) return false
  for (const item of next) {
    if (!previous.has(item)) return false
  }
  return true
}

export function readAgentSnapshot(agent: Agent, previous?: AgentSurfaceSnapshot): AgentSurfaceSnapshot {
  const state = agent.state
  const messages =
    previous && sameArrayItems(previous.messages, state.messages) ? previous.messages : [...state.messages]
  const tools = previous && sameArrayItems(previous.tools, state.tools) ? previous.tools : [...state.tools]
  const pendingToolCalls =
    previous && sameSetItems(previous.pendingToolCalls, state.pendingToolCalls)
      ? previous.pendingToolCalls
      : new Set(state.pendingToolCalls)
  const streamingMessage = state.streamingMessage
    ? ({ ...(state.streamingMessage as object) } as AgentMessage)
    : undefined
  const persistDegraded = (state as { persistDegraded?: boolean }).persistDegraded === true
  const sessionLease = (state as { sessionLease?: SessionLeaseSnapshot }).sessionLease
  const contextCompaction = (state as { contextCompaction?: ContextCompactionState | null }).contextCompaction ?? null
  const compactionNotice = (state as { compactionNotice?: ServerAgentCompactionNotice | null }).compactionNotice ?? null
  const goal = (state as { goal?: GoalState | null }).goal ?? null
  const todoSnapshot = latestTodoSnapshot(messages)
  if (
    previous &&
    previous.messages === messages &&
    previous.tools === tools &&
    previous.pendingToolCalls === pendingToolCalls &&
    previous.isStreaming === state.isStreaming &&
    previous.model === state.model &&
    previous.thinkingLevel === state.thinkingLevel &&
    previous.persistDegraded === persistDegraded &&
    previous.sessionLease === sessionLease &&
    previous.contextCompaction === contextCompaction &&
    previous.compactionNotice === compactionNotice &&
    previous.goal === goal &&
    previous.todoSnapshot === todoSnapshot &&
    previous.streamingMessage === undefined &&
    streamingMessage === undefined
  ) {
    return previous
  }
  return {
    messages,
    tools,
    isStreaming: state.isStreaming,
    pendingToolCalls,
    streamingMessage,
    model: state.model,
    thinkingLevel: state.thinkingLevel,
    persistDegraded,
    sessionLease,
    contextCompaction,
    compactionNotice,
    goal,
    todoSnapshot,
  }
}

const todoSnapshotBySource = new WeakMap<readonly AgentMessage[], { snapshot: TodoWriteSnapshot; key: string } | null>()

function latestTodoSnapshot(messages: AgentMessage[]): { snapshot: TodoWriteSnapshot; key: string } | null {
  if (todoSnapshotBySource.has(messages)) return todoSnapshotBySource.get(messages) ?? null
  const found = readLatestTodoWriteSnapshot(messages as unknown as TodoWriteMessage[])
  todoSnapshotBySource.set(messages, found)
  return found
}

const SUBSCRIBED_EVENTS = new Set([
  'message_start',
  'message_update',
  'message_end',
  'turn_start',
  'turn_end',
  'agent_start',
  'agent_end',
  'messages_replaced',
  'message_metadata_updated',
  'tool_execution_start',
  'tool_execution_update',
  'tool_execution_end',
  'background_commands',
  'persist_degraded',
  'auto_compact_completed',
  'auto_compact_failed',
  'auto_compact_state',
  'goal_updated',
])

/** Whether an agent event requires a fresh `readAgentSnapshot` copy. */
export function isSnapshotRefreshEvent(eventType: string): boolean {
  return SUBSCRIBED_EVENTS.has(eventType)
}

export type ProcessGroupReleaseGate = {
  messages?: readonly AgentMessage[]
}

const renderableRowKeysBySource = new WeakMap<readonly AgentMessage[], string[]>()

function cachedRenderableRowKeys(messages: readonly AgentMessage[]): string[] {
  let keys = renderableRowKeysBySource.get(messages)
  if (keys === undefined) {
    keys = messageRenderKeys(messages.filter(isRenderableMessage))
    renderableRowKeysBySource.set(messages, keys)
  }
  return keys
}

/**
 * Structural half of the gate: compare the two messages arrays by the row
 * render identities `MessageList` reconciles by, not by array identity.
 *
 * A pure tail append (the previous sequence is a strict prefix of the next)
 * is safe to skip: React only appends the new row at the list tail
 * (`appendChild`), every existing row bails out at its memo with zero DOM
 * writes (a re-render from a fresh `toolResultsById` identity produces an
 * identical tree), and the folded groups hold nodes *inside* rows — nothing
 * the commit touches. This is the frame where the next streaming assistant
 * row appears (every tool-loop round); releasing there dissolved the whole
 * group and the re-fold rebuilt it from scratch, restarting in-flight CSS
 * animations and shifting layout mid-read of an expanded stage.
 */
function shouldReleaseForMessageStructure(
  prevMessages: readonly AgentMessage[] | undefined,
  nextMessages: readonly AgentMessage[] | undefined,
): boolean {
  if (prevMessages === undefined || nextMessages === undefined) return true
  if (prevMessages === nextMessages) return false
  const prevKeys = cachedRenderableRowKeys(prevMessages)
  const nextKeys = cachedRenderableRowKeys(nextMessages)
  if (prevKeys.length === nextKeys.length) {
    return prevKeys.some((key, index) => key !== nextKeys[index])
  }
  if (nextKeys.length > prevKeys.length) {
    return !prevKeys.every((key, index) => key === nextKeys[index])
  }
  return true
}

export function shouldReleaseProcessGroups(
  prev: ProcessGroupReleaseGate | undefined,
  next: ProcessGroupReleaseGate | undefined,
): boolean {
  if (prev === undefined || next === undefined) return true
  return shouldReleaseForMessageStructure(prev.messages, next.messages)
}

type ProcessGroupReleaseBoundaryProps = ProcessGroupReleaseGate & {
  children?: ReactNode
  getReleaseRoot: () => HTMLElement | null
  onReleased?: () => void
}

export class ProcessGroupReleaseBoundary extends Component<ProcessGroupReleaseBoundaryProps> {
  /**
   * Release half of the ownership contract: dissolve the folded groups before
   * React mutates the subtree (the same pairing `SubagentTrace` implements),
   * and report through the snapshot whether anything was handed back, so the
   * re-fold runs on the matching `componentDidUpdate` and nowhere else.
   */
  getSnapshotBeforeUpdate(prevProps?: Readonly<ProcessGroupReleaseBoundaryProps>) {
    if (!shouldReleaseProcessGroups(prevProps, this.props)) return false
    return this.release()
  }

  /**
   * Re-fold half of the contract, in the same task as the commit. React runs
   * this right after the mutation phase, so the synchronous re-decoration
   * requested here lands before the browser paints and no unfolded frame is
   * ever visible. Child layout effects (`MessageList` / `AssistantMessage`
   * mirror their DOM-facing props there) already ran — React runs them
   * child-first, ahead of this lifecycle — so the folding pass reads this
   * commit's values.
   */
  componentDidUpdate(_prevProps?: Readonly<ProcessGroupReleaseBoundaryProps>, _prevState?: unknown, released = false) {
    if (released) this.props.onReleased?.()
  }

  componentWillUnmount() {
    this.release()
  }

  /** Dissolves the folded groups; `true` when at least one group was handed back. */
  private release() {
    const root = this.props.getReleaseRoot()
    if (!root) return false
    return releaseProcessGroups(root).groups > 0
  }

  render() {
    return this.props.children
  }
}

type MessageAreaProps = {
  contentRef: RefObject<HTMLDivElement | null>
  getReleaseRoot: () => HTMLElement | null
  onProcessGroupsReleased?: () => void
  messages: AgentMessage[]
  messageIndexOffset: number
  atTail: boolean
  tools: AgentTool[]
  pendingToolCalls: ReadonlySet<string>
  isStreaming: boolean
  streamingAssistant?: AssistantMessageType
  onCostClick?: () => void
  persistDegraded: boolean
  contextCompaction?: ContextCompactionState | null
  compactionNotice?: ServerAgentCompactionNotice | null
  assistantWaiting?: boolean
  connectionStatus?: SseConnectionStatus | null
  modelRetryInfo?: ModelRetryInfo | null
}

/**
 * Memoized messages area (R9 flicker fix).
 *
 * `ProcessGroupReleaseBoundary` dissolves every folded process group before
 * the commit mutates the DOM and the host re-folds synchronously from the
 * matching `componentDidUpdate` — both halves land in the same task, so the
 * released (unfolded) state is never painted. Releasing is only correct (and
 * only needed) for commits that re-render the message DOM; composer typing
 * re-renders `ChatSurface` through editor state without touching the message
 * snapshot, which previously re-rendered the boundary on every keystroke.
 *
 * Props are therefore exactly the message-snapshot inputs plus stable refs
 * and callbacks: when none of them change, React bails out at this memo and
 * typing cannot trigger a release. Every structural change to the message
 * DOM still flows through a snapshot-driven re-render of this component,
 * which re-renders the release boundary with it.
 */
const MessageArea = memo(function MessageArea({
  contentRef,
  getReleaseRoot,
  onProcessGroupsReleased,
  messages,
  messageIndexOffset,
  atTail,
  tools,
  pendingToolCalls,
  isStreaming,
  streamingAssistant,
  onCostClick,
  persistDegraded,
  compactionNotice = null,
  assistantWaiting = false,
  connectionStatus = null,
  modelRetryInfo = null,
}: MessageAreaProps) {
  const rendersStreamingRow = isStreaming && atTail && Boolean(streamingAssistant)
  const renderedSequence = rendersStreamingRow && streamingAssistant
    ? [...messages, streamingAssistant]
    : messages
  const assistantWaitingRow = useMemo(
    () => resolveAssistantWaitingRow({
      messages,
      waiting: assistantWaiting && !compactionNotice,
      streaming: isStreaming,
      isRenderable: isRenderableMessage,
    }),
    [assistantWaiting, isStreaming, messages, compactionNotice],
  )
  return (
    <ProcessGroupReleaseBoundary
      messages={renderedSequence}
      getReleaseRoot={getReleaseRoot}
      onReleased={onProcessGroupsReleased}
    >
      <div className="mx-auto max-w-3xl p-4 pb-4" ref={contentRef}>
        <div className="flex flex-col gap-3">
          <MessageList
            messages={messages}
            messageIndexOffset={messageIndexOffset}
            tools={tools}
            pendingToolCalls={pendingToolCalls}
            streamingAssistant={rendersStreamingRow ? streamingAssistant : undefined}
            onCostClick={onCostClick}
            persistDegraded={persistDegraded}
            assistantWaitingRow={assistantWaitingRow}
            compactionNotice={compactionNotice}
          />
          {/* Streaming cursor container. The streaming assistant message itself
              renders as the message list's last row above (it commits in place
              at `message_end`); this container keeps the cursor anchor alive
              and hides itself through `.qf-streaming-message:has(>
              span.animate-pulse:only-child)` — with no assistant inside it is
              the only child, exactly the state that rule hides. */}
          {isStreaming && atTail ? (
            <div className="qf-streaming-message mb-3 flex flex-col gap-3">
              <span className="mx-4 inline-block h-4 w-2 animate-pulse bg-muted-foreground" />
            </div>
          ) : null}
          {/* Connection rows trail the message stream. The decoration appended
              them to `.qf-message-list` after every rebuild; rendering them here
              keeps them after the list without a second writer. */}
          {connectionStatus || modelRetryInfo ? (
            <>
              <ReconnectNotice status={connectionStatus} />
              <ModelRetryNotice info={modelRetryInfo} />
            </>
          ) : null}
        </div>
      </div>
    </ProcessGroupReleaseBoundary>
  )
})

export type WindowedChatSurfaceHandle = ChatSurfaceHandle & {  getWindowMessages: () => AgentMessage[]
  getWindowStart: () => number
  getMessageAt: (fullIndex: number) => AgentMessage | undefined
  isFollowing: () => boolean
  coversTail: () => boolean
  returnToTail: () => void
  loadMoreMessages: () => Promise<void>
  loadNewerMessages: () => Promise<void>
  showMessageIndex: (index: number) => Promise<void>
  captureScrollAnchor: () => () => void
}

type WindowedChatSurfaceProps = ChatSurfaceProps & {
  onWindowChanged?: () => void
  onProcessGroupsReleased?: () => void
  enableConnectionNotices?: boolean
  modelRetryInfo?: ModelRetryInfo | null
  enableComposerPlusMenu?: boolean
  availablePluginRows?: () => CapabilitySuggestion[]
  selectPluginCapability?: (pluginName: string) => void
  onDismissComposerSuggestions?: () => void
  composerControlsDisabled?: boolean
  composerMascot?: React.ReactNode
  showPlanModeControl?: boolean
  planMode?: boolean
  onTogglePlanMode?: () => void
  showAgentAccessControl?: boolean
  agentAccessMode?: AgentAccessMode
  onAccessModeChange?: (mode: AgentAccessMode) => void
  onOpenLocalFilePath?: (path: string) => void
  sessionId?: string
  enableGoalStrip?: boolean
  onGoalAction?: (action: GoalAction, objective?: string) => Promise<void>
  leaseObserver?: boolean
  leaseDegraded?: boolean
  leaseFailure?: SessionLeaseFailure
  leaseFailureStatus?: number
  onTakeOverLease?: () => Promise<boolean> | boolean
  onRetryLease?: () => Promise<boolean> | boolean
  turnSummaryHandoff?: TurnSummaryHandoffSnapshot | null
  onConfirmTurnSummaryHandoff?: () => void
  onSnoozeTurnSummaryHandoff?: () => void
}

type WindowSnapshot = {
  messages: AgentMessage[]
  start: number
  atTail: boolean
}

import type { ScrollAnchor } from '../scroll-anchor'

const lastUserTurnIndexByMessages = new WeakMap<readonly AgentMessage[], number>()

function lastUserTurnIndex(messages: AgentMessage[]): number {
  let index = lastUserTurnIndexByMessages.get(messages)
  if (index === undefined) {
    index = messages.findLastIndex((message) => message.role === 'user' || message.role === 'user-with-attachments')
    lastUserTurnIndexByMessages.set(messages, index)
  }
  return index
}

function readWindow(controller: MessageWindowController, messages: AgentMessage[]): WindowSnapshot {
  const visible = controller.getWindowMessages()
  const lastTurn = lastUserTurnIndex(messages)
  return { messages: visible, start: controller.getWindowStart(), atTail: lastTurn < 0 || visible.includes(messages[lastTurn]) }
}

export const ChatSurface = forwardRef<WindowedChatSurfaceHandle, WindowedChatSurfaceProps>(function ChatSurface(
  {
    agent,
    enableAttachments = true,
    enableModelSelector = true,
    enableCompactionDivider = true,
    readOnly = false,
    chatPanelRevision,
    commandActionsEnabled = true,
    onApiKeyRequired,
    onBeforeSend,
    onCostClick,
    onModelSelect,
    isReplyWaiting = false,
    onBeforeAbort,
    onWindowChanged,
    onProcessGroupsReleased,
    enableConnectionNotices = true,
    modelRetryInfo = null,
    sessionId,
    enableGoalStrip = false,
    onGoalAction,
    onOpenLocalFilePath,
    enableComposerPlusMenu = false,
    availablePluginRows,
    selectPluginCapability,
    onDismissComposerSuggestions,
    composerControlsDisabled = false,
    composerMascot,
    showPlanModeControl = false,
    planMode = false,
    onTogglePlanMode,
    showAgentAccessControl = false,
    agentAccessMode = 'default',
    onAccessModeChange,
    leaseObserver = false,
    leaseDegraded = false,
    leaseFailure,
    leaseFailureStatus,
    onTakeOverLease,
    onRetryLease,
    turnSummaryHandoff = null,
    onConfirmTurnSummaryHandoff,
    onSnoozeTurnSummaryHandoff,
  },
  ref,
) {
  const [snapshot, setSnapshot] = useState<AgentSurfaceSnapshot | null>(() => (agent ? readAgentSnapshot(agent) : null))
  const connectionStatus = useSseConnectionStatus()
  const [leaseTakeOverPending, setLeaseTakeOverPending] = useState(false)
  const [leaseRetryPending, setLeaseRetryPending] = useState(false)
  const leaseNoticeVisible = leaseObserver || leaseDegraded
  const handleTakeOverLease = useCallback(() => {
    if (!onTakeOverLease || leaseTakeOverPending) return
    setLeaseTakeOverPending(true)
    void Promise.resolve(onTakeOverLease())
      .catch(() => false)
      .finally(() => setLeaseTakeOverPending(false))
  }, [leaseTakeOverPending, onTakeOverLease])
  const handleRetryLease = useCallback(() => {
    if (!onRetryLease || leaseRetryPending) return
    setLeaseRetryPending(true)
    void Promise.resolve(onRetryLease())
      .catch(() => false)
      .finally(() => setLeaseRetryPending(false))
  }, [leaseRetryPending, onRetryLease])
  const snapshotRef = useRef(snapshot)
  const [windowController] = useState(() => createMessageWindow())
  const [messageWindow, setMessageWindow] = useState(() => {
    const messages = snapshot?.messages ?? []
    windowController.setFullMessages(messages)
    return readWindow(windowController, messages)
  })
  const committedWindowRef = useRef(messageWindow)
  const publishedWindowRef = useRef(messageWindow)
  const fullMessagesRef = useRef(snapshot?.messages ?? [])
  const windowCommitCallbacksRef = useRef<Array<() => void>>([])
  const pageInFlightRef = useRef(false)
  const fillInFlightRef = useRef(false)
  const [composerStore] = useState(createComposerStore)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const composerDockRef = useRef<HTMLDivElement | null>(null)
  const editorBridgeRef = useRef<SurfaceEditorBridgeElement | null>(null)
  const autoScrollRef = useRef(true)
  const pendingAnchorRef = useRef<ScrollAnchor | null>(null)

  const applyEditorText = useCallback((text: string) => {
    composerStore.setText(String(text ?? ''))
  }, [composerStore])

  const applyEditorAttachments = useCallback((files: unknown[]) => {
    composerStore.setAttachments(Array.isArray(files) ? (files as Attachment[]) : [])
  }, [composerStore])

  const [openAttachmentPicker, setOpenAttachmentPicker] = useState<(() => void) | null>(null)
  const pickAttachment = useCallback((open: () => void) => setOpenAttachmentPicker(() => open), [])
  const plusMenu = useComposerPlusMenu(onDismissComposerSuggestions)
  const activePlusMenu = enableComposerPlusMenu ? plusMenu : null

  const accessTriggerRef = useRef<HTMLButtonElement | null>(null)
  const accessMenuRef = useRef<HTMLDivElement | null>(null)
  const [accessMenuOpen, setAccessMenuOpen] = useState(false)
  const [accessMenuAnchor, setAccessMenuAnchor] = useState<{ left: number; top: number; width: number } | null>(null)
  const closeAccessMenu = useCallback(() => setAccessMenuOpen(false), [])

  useEffect(() => {
    registerAgentAccessMenuCloser(() => setAccessMenuOpen(false))
    return () => registerAgentAccessMenuCloser(null)
  }, [])

  useEffect(() => {
    if (!showAgentAccessControl) setAccessMenuOpen(false)
  }, [showAgentAccessControl])

  useEffect(() => {
    if (!accessMenuOpen) return undefined
    const reposition = () => {
      const trigger = accessTriggerRef.current
      if (!trigger) return
      const measured = accessMenuRef.current?.offsetHeight ?? 0
      const rect = trigger.getBoundingClientRect()
      setAccessMenuAnchor(positionAgentAccessMenu(
        { left: rect.left, top: rect.top, width: rect.width },
        measured,
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }
    reposition()
    window.addEventListener('resize', reposition, true)
    window.addEventListener('scroll', reposition, true)
    // Dismiss on any pointerdown outside the menu and its trigger, or on Escape.
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (accessMenuRef.current?.contains(target ?? null)) return
      if (accessTriggerRef.current?.contains(target ?? null)) return
      setAccessMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setAccessMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('resize', reposition, true)
      window.removeEventListener('scroll', reposition, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [accessMenuOpen])

  const publishWindow = useCallback(() => {
    const next = readWindow(windowController, fullMessagesRef.current)
    const last = publishedWindowRef.current
    if (last.messages === next.messages && last.start === next.start && last.atTail === next.atTail) {
      const queued = windowCommitCallbacksRef.current.splice(0)
      if (queued.length > 0) queueMicrotask(() => queued.forEach((callback) => callback()))
      return
    }
    publishedWindowRef.current = next
    setMessageWindow(next)
  }, [windowController])

  const resumeTail = useCallback(() => {
    autoScrollRef.current = true
    windowController.resetToTail()
    windowController.setFullMessages(fullMessagesRef.current, true)
    publishWindow()
  }, [publishWindow, windowController])

  const measureViewport = useCallback(() => {
    const container = scrollContainerRef.current
    const list = container?.querySelector<HTMLElement>('.qf-message-list')
    if (!container || !list) return null
    const containerTop = container.getBoundingClientRect().top
    const containerBottom = containerTop + container.clientHeight
    let start: number | undefined
    let end: number | undefined
    for (const row of Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-message-index]'))) {
      const index = Number(row.dataset.messageIndex)
      if (!Number.isFinite(index)) continue
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= containerTop || rect.top >= containerBottom) continue
      if (start === undefined || index < start) start = index
      if (end === undefined || index > end) end = index
    }
    if (start === undefined || end === undefined) return null
    return { startMessageIndex: start, endMessageIndex: end }
  }, [])

  const scrollOwnerRef = useRef<ScrollOwner | null>(null)
  if (!scrollOwnerRef.current) {
    scrollOwnerRef.current = createScrollOwner({
      getContainer: () => scrollContainerRef.current,
      canFollowTail: () => windowController.coversTail(),
    })
  }

  const runWindowTransaction = useCallback((mutate: () => boolean, options: { anchor?: boolean; follow?: 'freeze' | 'keep' } = {}): Promise<void> => {
    const container = scrollContainerRef.current
    if (!container || pageInFlightRef.current) return Promise.resolve()
    if ((options.follow ?? 'freeze') === 'freeze') autoScrollRef.current = false
    windowController.setViewport(measureViewport())
    const anchor = options.anchor === false ? null : scrollOwnerRef.current?.capture() ?? null
    if (!mutate()) return Promise.resolve()
    pageInFlightRef.current = true
    return new Promise<void>((resolve) => {
      windowCommitCallbacksRef.current.push(() => {
        const outcome = anchor ? scrollOwnerRef.current?.apply({ kind: 'anchor', anchor }) : 'noop'
        if (outcome === 'clamped' && windowController.restoreEviction()) {
          pendingAnchorRef.current = anchor
          publishWindow()
        }
        pageInFlightRef.current = false
        resolve()
      })
      publishWindow()
    })
  }, [measureViewport, publishWindow, windowController])

  useLayoutEffect(() => {
    committedWindowRef.current = messageWindow
    const callbacks = windowCommitCallbacksRef.current.splice(0)
    const anchor = pendingAnchorRef.current
    if (anchor) {
      pendingAnchorRef.current = null
      scrollOwnerRef.current?.apply({ kind: 'anchor', anchor })
    }
    callbacks.forEach((callback) => callback())
    const container = scrollContainerRef.current
    if (autoScrollRef.current && container && !isInsideHiddenView(container)) {
      scrollOwnerRef.current?.apply({ kind: 'tail' })
    }
    windowController.setViewport(
      container && !isInsideHiddenView(container) ? measureViewport() : null,
    )
    onWindowChanged?.()
  }, [measureViewport, messageWindow, onWindowChanged, windowController])

  useLayoutEffect(() => {
    const container = scrollContainerRef.current
    if (!container || fillInFlightRef.current) return
    if (!autoScrollRef.current) return
    if (!windowController.hasMore()) return
    if (isInsideHiddenView(container)) return
    if (container.clientHeight <= 0) return
    if (container.scrollHeight > container.clientHeight) return
    fillInFlightRef.current = true
    windowController.setViewport(measureViewport())
    windowController.loadMore()
    windowCommitCallbacksRef.current.push(() => {
      fillInFlightRef.current = false
    })
    publishWindow()
  }, [measureViewport, messageWindow, publishWindow, windowController])

  useEffect(() => () => {
    windowCommitCallbacksRef.current.splice(0).forEach((callback) => callback())
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      setInput: (text: string, attachments?: Attachment[]) => {
        applyEditorText(text)
        if (attachments !== undefined) applyEditorAttachments(attachments)
      },
      setAutoScroll: (enabled: boolean) => {
        autoScrollRef.current = enabled
        // Arming the follow flag is the ONLY thing this does. Paging the window
        // forward is a separate decision, driven by the host's reach-bottom
        // probe (`loadNewerMessages`). Doing both here mounted the rest of the
        // conversation in one go and, because a freshly appended page keeps the
        // viewport at the bottom, chained page after page until the newest
        // message: "scroll down from the first turn" landed on the tail.
      },
      isFollowing: () => autoScrollRef.current,
      coversTail: () => windowController.coversTail(),
      returnToTail: () => resumeTail(),
      getWindowMessages: () => committedWindowRef.current.messages,
      getWindowStart: () => committedWindowRef.current.start,
      getMessageAt: (fullIndex: number) => {
        const window = committedWindowRef.current
        const localIndex = fullIndex - window.start
        return localIndex >= 0 && localIndex < window.messages.length ? window.messages[localIndex] : undefined
      },
      loadMoreMessages: () => runWindowTransaction(() => windowController.loadMore() !== null),
      showMessageIndex: (index: number) => runWindowTransaction(
        () => windowController.showMessageIndex(index) !== null,
        { anchor: false },
      ),
      loadNewerMessages: () => runWindowTransaction(
        () => windowController.loadNewer() !== null,
        { follow: 'keep' },
      ),
      captureScrollAnchor: () => {
        const captured = scrollOwnerRef.current?.capture() ?? null
        if (!captured) return () => undefined
        pendingAnchorRef.current = captured
        return () => {
          if (pendingAnchorRef.current === captured) pendingAnchorRef.current = null
        }
      },
    }),
    [applyEditorText, applyEditorAttachments, resumeTail, runWindowTransaction, windowController],
  )

  const syncSnapshot = useCallback(() => {
    if (!agent) return
    const next = readAgentSnapshot(agent, snapshotRef.current ?? undefined)
    snapshotRef.current = next
    fullMessagesRef.current = next.messages
    windowController.setFullMessages(next.messages, autoScrollRef.current)
    setSnapshot(next)
    publishWindow()
  }, [agent, publishWindow, windowController])

  useEffect(() => {
    if (!agent) {
      snapshotRef.current = null
      setSnapshot(null)
      return
    }
    windowController.resetToTail()
    syncSnapshot()
    const unsubscribe = agent.subscribe((event: AgentEvent) => {
      if (isSnapshotRefreshEvent(event.type)) syncSnapshot()
    })
    return unsubscribe
  }, [agent, syncSnapshot, windowController])

  useEffect(() => {
    if (!agent || chatPanelRevision === undefined) return
    syncSnapshot()
  }, [chatPanelRevision, agent, syncSnapshot])

  const sendMessage = useCallback(
    async (input: string, attachments?: Attachment[]) => {
      if (!agent) throw new Error('No agent set on ChatSurface')
      const ranges = input === composerStore.getText() ? composerStore.getPastedFilePaths() : undefined
      await runSendMessage(input, attachments, {
        pastedFilePaths: ranges,
        getApiKey: (provider) => getAppStorage().providerKeys.get(provider),
        onApiKeyRequired,
        onBeforeSend,
        isStreaming: () => agent.state.isStreaming,
        getProvider: () => agent.state.model?.provider,
        clearEditor: () => {
          applyEditorText('')
          applyEditorAttachments([])
        },
        restoreEditor: (input, attachments) => {
          composerStore.setText(input, ranges)
          applyEditorAttachments(attachments ?? [])
        },
        enableAutoScroll: resumeTail,
        // `Agent.prompt` is overloaded: `(input: string, images?: ImageContent[])`
        // and `(message: AgentMessage | AgentMessage[])`. A `string |
        // UserMessageWithAttachments` union matches neither signature, so the
        // runtime type has to pick the overload. Both branches are identical on
        // purpose: `message` is forwarded verbatim, never converted — a plain
        // string goes down the text path, an attachment message keeps its
        // `user-with-attachments` role and attachments.
        prompt: (message) => (typeof message === 'string' ? agent.prompt(message) : agent.prompt(message)),
        onError: (message) => {
          console.error(message)
          void showAlert(message)
        },
      })
    },
    [agent, composerStore, onApiKeyRequired, onBeforeSend, applyEditorText, applyEditorAttachments, resumeTail],
  )

  const sendMessageRef = useRef(sendMessage)
  useEffect(() => {
    sendMessageRef.current = sendMessage
  }, [sendMessage])

  useEffect(() => {
    const editorNode = composerDockRef.current?.querySelector<HTMLElement>('.qf-message-editor')
    if (!editorNode) return
    const bridge = editorNode as SurfaceEditorBridgeElement
    const agentState = agent?.state
    editorBridgeRef.current = bridge
    const define = <K extends string>(key: K, descriptor: Pick<PropertyDescriptor, 'get' | 'set'>) => {
      Object.defineProperty(bridge, key, { configurable: true, enumerable: true, ...descriptor })
    }
    define('value', {
      get: () => composerStore.getText(),
      set: (text: unknown) => applyEditorText(typeof text === 'string' ? text : ''),
    })
    define('pastedFilePaths', { get: () => composerStore.getPastedFilePaths() })
    define('pastedFilePaths', { get: () => composerStore.getPastedFilePaths() })
    define('attachments', {
      get: () => composerStore.getAttachments(),
      set: (files: unknown) => applyEditorAttachments(Array.isArray(files) ? files : []),
    })
    define('currentModel', {
      get: () => agentState?.model as SurfaceEditorBridgeElement['currentModel'],
      set: () => { /* model selection goes through onModelSelect */ },
    })
    define('thinkingLevel', {
      get: () => agentState?.thinkingLevel as string | undefined,
      set: (level: unknown) => {
        if (agentState && typeof level === 'string') agentState.thinkingLevel = level as ThinkingLevel
      },
    })
    bridge.contextReferences = []
    bridge.selectedCapabilities = []
    bridge.onInput = undefined
    bridge.onFilesChange = undefined
    bridge.onThinkingChange = undefined
    bridge.requestUpdate = () => { /* React state is the source of truth */ }
    bridge.__quickforgePlanBaseOnSend = undefined
    bridge.__quickforgePlanWrappedOnSend = undefined
    bridge.onSend = (input: string, attachments: unknown[]) => {
      void sendMessageRef.current(input, attachments as Attachment[] | undefined)
    }
    return () => {
      if (editorBridgeRef.current === bridge) editorBridgeRef.current = null
    }
  }, [agent, applyEditorText, applyEditorAttachments, composerStore])

  const getReleaseRoot = useCallback(() => scrollContainerRef.current, [])

  if (!agent || !snapshot) {
    return <div className="qf-chat-panel p-4 text-center text-muted-foreground">{t('noSessionSet')}</div>
  }

  const streamingAssistant = snapshot.streamingMessage?.role === 'assistant' ? snapshot.streamingMessage : undefined

  const goalState = (agent.state as { goal?: GoalState | null }).goal ?? null
  const goalStripOccupiesRow = Boolean(
    enableGoalStrip && sessionId && onGoalAction && goalState && buildGoalControlStripView(goalState),
  )

  return (
    <CommandActionsEnabledContext.Provider value={commandActionsEnabled}>
      <LocalFilePathHandlerContext.Provider value={onOpenLocalFilePath ?? null}>
      <div className="qf-chat-panel flex h-full min-h-0 flex-col bg-background text-foreground">
        {/* Messages area */}
        <div className="qf-scroll-container flex-1 overflow-y-auto" ref={scrollContainerRef}>
          <MessageArea
            contentRef={contentRef}
            getReleaseRoot={getReleaseRoot}
            onProcessGroupsReleased={onProcessGroupsReleased}
            messages={messageWindow.messages}
            messageIndexOffset={messageWindow.start}
            atTail={messageWindow.atTail}
            tools={snapshot.tools}
            pendingToolCalls={snapshot.pendingToolCalls}
            isStreaming={snapshot.isStreaming}
            streamingAssistant={streamingAssistant}
            onCostClick={onCostClick}
            persistDegraded={snapshot.persistDegraded}
            compactionNotice={enableCompactionDivider ? snapshot.compactionNotice : null}
            assistantWaiting={isReplyWaiting}
            connectionStatus={enableConnectionNotices ? connectionStatus ?? null : null}
            modelRetryInfo={enableConnectionNotices ? modelRetryInfo ?? null : null}
          />
        </div>

        {/* Tier-2 unreachable strip: pinned above the composer, outside the
            scroll container so it stays visible at any scroll position. */}
        {enableConnectionNotices ? <UnreachableStrip status={connectionStatus} /> : null}
        {/* Session write lease: another window holds the write lease, so this
            view is a read-only observer with an explicit takeover action. */}
        {leaseNoticeVisible ? (
          <SessionLeaseStrip
            holder={snapshot.sessionLease?.holder ?? null}
            degraded={leaseDegraded}
            failure={leaseFailure}
            failureStatus={leaseFailureStatus}
            onTakeOver={handleTakeOverLease}
            takingOver={leaseTakeOverPending}
            onRetry={handleRetryLease}
            retrying={leaseRetryPending}
          />
        ) : null}
        {/* Input area */}
        {readOnly ? null : (
          <div className="shrink-0" ref={composerDockRef}>
            <div className="quickforge-composer-stack mx-auto max-w-3xl px-2">
              <TodoWriteSummary snapshot={snapshot.todoSnapshot} idle={!snapshot.isStreaming} />
              {/* The "+" popover is a sibling *before* the editor card, exactly
                  where the decoration inserted it; its trigger lives in the
                  editor's left control row (`leadingControls` below). */}
              {activePlusMenu ? (
                <ComposerPlusPopover
                  controller={activePlusMenu}
                  attachmentsEnabled={enableAttachments}
                  pluginsEnabled={Boolean(availablePluginRows)}
                  availablePluginRows={availablePluginRows ?? (() => [])}
                  selectPluginCapability={selectPluginCapability ?? (() => undefined)}
                  onPickAttachment={() => openAttachmentPicker?.()}
                />
              ) : null}
              {/* The goal strip hugs the editor; React fixes the order, so the
                  decoration's "tolerate the goal strip as a legal follower"
                  rule is no longer needed. */}
              {enableGoalStrip && sessionId && onGoalAction ? (
                <GoalControlStrip
                  sessionId={sessionId}
                  goal={goalState}
                  enabled={enableGoalStrip}
                  onAction={onGoalAction}
                />
              ) : null}
              <TurnSummaryHandoffStrip
                snapshot={turnSummaryHandoff}
                onConfirm={onConfirmTurnSummaryHandoff}
                onSnooze={onSnoozeTurnSummaryHandoff}
              />
              <div className="relative">
                <MessageEditor
                store={composerStore}
                isStreaming={snapshot.isStreaming}
                isWaiting={isReplyWaiting}
                currentModel={snapshot.model}
                thinkingLevel={snapshot.thinkingLevel}
                allowWebPathPaste={enableAttachments && !composerControlsDisabled && !('shareId' in agent)}
                showAttachmentButton={enableAttachments && !activePlusMenu}
                showModelSelector={enableModelSelector}
                onInput={(value) => editorBridgeRef.current?.onInput?.(value)}
                onSend={(input, attachments) => {
                  const bridge = editorBridgeRef.current
                  if (typeof bridge?.onSend === 'function') {
                    bridge.onSend(input, attachments)
                    return
                  }
                  void sendMessage(input, attachments)
                }}
                onAbort={() => agent.abort()}
                onBeforeAbort={onBeforeAbort}
                onModelSelect={onModelSelect}
                onFilesChange={(files) => editorBridgeRef.current?.onFilesChange?.(files)}
                pickAttachment={pickAttachment}
                composerControlsDisabled={composerControlsDisabled || leaseObserver}
                composerReadOnly={leaseObserver}
                leadingControls={(
                  <>
                    {activePlusMenu ? <ComposerPlusTrigger controller={activePlusMenu} disabled={composerControlsDisabled} /> : null}
                    <PluginSlot
                      slot="composer.actions"
                      props={{ sessionId, isStreaming: snapshot.isStreaming }}
                    />
                    {showPlanModeControl && planMode ? (
                      <PlanModeTrigger planMode={planMode} onToggle={() => onTogglePlanMode?.()} />
                    ) : null}
                    {showAgentAccessControl ? (
                      <AgentAccessTrigger
                        ref={accessTriggerRef}
                        mode={agentAccessMode}
                        expanded={accessMenuOpen}
                        disabled={composerControlsDisabled}
                        onToggle={() => {
                          if (accessMenuOpen) {
                            setAccessMenuOpen(false)
                            return
                          }
                          onDismissComposerSuggestions?.()
                          setAccessMenuAnchor(null)
                          setAccessMenuOpen(true)
                        }}
                      />
                    ) : null}
                  </>
                )}
              />
                {/* 吉祥物站在 composer 栈最顶上那行——有 goal 条时是条顶
                    （top 再上移 2.375rem，见上面 goalStripOccupiesRow 的注释），
                    球不压条，条上的按钮照常可点；pointer-events 仍只有球本体。 */}
                {composerMascot ? (
                  <div
                    className={[
                      'pointer-events-none absolute right-4 z-10 -translate-y-[80%] transition-[top]',
                      goalStripOccupiesRow ? '-top-[2.375rem]' : 'top-0',
                    ].join(' ')}
                  >
                    {composerMascot}
                  </div>
                ) : null}
              </div>
              {/*
                * 布局占位（勿删）：这里原本是 composer 下方的用量统计行
                * （`.qf-usage-bar`，`h-5` = 1.25rem）。统计文本已按用户要求
                * 移除，但这 20px 高度是 composer dock 的既有留白——删掉它输入框
                * 会贴底，属于不该发生的布局变化。要改留白就改这个高度，别整块删。
                */}
              <div className="qf-usage-spacer h-5" aria-hidden="true" />
            </div>
          </div>
        )}
      </div>
      {accessMenuOpen && showAgentAccessControl ? (
        <AgentAccessMenu
          mode={agentAccessMode}
          anchor={accessMenuAnchor}
          menuRef={accessMenuRef}
          onSelect={(mode) => {
            closeAccessMenu()
            if (mode !== agentAccessMode) onAccessModeChange?.(mode)
          }}
        />
      ) : null}
      </LocalFilePathHandlerContext.Provider>
    </CommandActionsEnabledContext.Provider>
  )
})
