import type { AgentEvent, AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { AgentAccessMode } from '@/lib/agent-access-mode'
import type { GoalAction, GoalActionOptions, GoalState } from '@/lib/goal'
import type { SessionWorktree } from '@/lib/worktree-types'
import { globalAgentSseClient } from '../global-agent-sse-client'
import { clearSessionLiveToolResults } from '../live-tool-results-store'
import { GoalStateController } from '../goal-state-controller'
import type { MessageLogApplyResult, MessageLogOp } from '../message-log'
import type { SessionLeaseSnapshot } from '../session-lease-client'
import { SessionLeaseController } from '../session-lease-controller'
import type {
  ServerAgentAskAnswer,
  ServerAgentConfig,
  ServerTurnRollbackPreview,
  ServerTurnRollbackResult,
  ServerRollbackResult,
  FileContextReference,
  PromptCapabilitySelection,
  GoalIterationMarkerSnapshot,
  ServerAgentStateSnapshot,
  ServerAgentEvent,
  ServerAgentLocalEvent,
} from '../server-agent-types'
import { AgentEventBus, createRunEventPublishers, SseStateWatchdog } from './agent-runtime'
import {
  createInitialAgentState,
  isSameSessionLeaseSnapshot,
  MessageWindowCoordinates,
  resetAgentState,
} from './agent-state'
import { answerAsk as answerAskAction, approveToolCall as approveToolCallAction, rejectToolCall as rejectToolCallAction } from './approval-actions'
import type { ServerAgentCore, ServerAgentState } from './core'
import {
  createSession,
  loadSessionView,
  restoreSession,
  type AgentFactoryHooks,
  type CreateServerAgentConfig,
} from './factories'
import { refreshGoalForSave as refreshGoalForSaveAction, updateGoal as updateGoalAction } from './goal-actions'
import {
  acceptFullGoalIterationMarkerSnapshot as acceptFullGoalIterationMarkers,
  acceptGoalIterationMarkerSnapshot as acceptGoalIterationMarkers,
  replayGoalIterationMarkers as replayGoalIterationMarkersAction,
} from './goal-iteration-markers'
import {
  ensureFullHistory as ensureFullHistoryAction,
  hydrateFullHistory as hydrateFullHistoryAction,
  reconcileMessagesFromSummary as reconcileMessagesAction,
} from './history-reconcile'
import {
  abortAgentRun,
  continueAgentRun,
  followUpAgentMessage,
  retryFailedPrompt,
  type RetryFailedPromptResult,
  serverAgentPrompt,
  steerAgentMessage,
} from './prompt-actions'
import { PromptStash } from './prompt-stash'
import {
  executeTurnRollback,
  fetchTurnRollbackPreview,
  rollbackSession,
  trimTrailingMessages as trimTrailingMessagesAction,
  type AgentHttpTarget,
} from './rollback-actions'
import {
  renameSession as renameSessionAction,
  updateAccessMode as updateAccessModeAction,
  updateModel as updateModelAction,
  updateThinkingLevel as updateThinkingLevelAction,
} from './session-actions'
import { handleServerAgentSseEvent } from './sse-dispatch'
import { doRefreshStateFromServer, doRefreshStatusFromServer } from './state-sync'

export class ServerAgent {
  state: ServerAgentState
  getApiKey?: (provider: string) => Promise<string | undefined>
  sessionId: string
  sessionSource?: string

  private readonly eventBus = new AgentEventBus()
  private readonly watchdog: SseStateWatchdog
  private readonly promptStash = new PromptStash()
  private readonly messageWindow = new MessageWindowCoordinates()
  private readonly publishers = createRunEventPublishers()
  private unsubscribeSse: (() => void) | undefined
  private readonly sessionLeaseController: SessionLeaseController
  private baseUrl: string
  private disposed = false
  private _syncingThinkingLevel = false
  private refreshPromise: Promise<void> | null = null
  private statusPromise: Promise<void> | null = null
  private historyPromise: Promise<boolean> | null = null
  private messageReconcileRetryTimer: ReturnType<typeof setTimeout> | null = null
  private historyHydrateWaiter: { timer: ReturnType<typeof setTimeout>; resolve: () => void } | null = null
  private readonly goalStateController: GoalStateController
  private stateVersion = 0
  private pendingPrompt = false
  private runGeneration = 0
  private _title: string | undefined
  private latestGoalIterationMarkers?: GoalIterationMarkerSnapshot[]
  private readonly core: ServerAgentCore

  get title(): string | undefined {
    return this._title
  }

  constructor(config: ServerAgentConfig) {
    this.sessionId = config.sessionId
    this.baseUrl = config.baseUrl ?? ''

    const init = config.initialState ?? {}
    this.sessionSource = typeof init.source === 'string' ? init.source : undefined
    this._title = typeof init.title === 'string' ? init.title : undefined

    this.state = createInitialAgentState(
      init,
      () => this._syncingThinkingLevel,
      (level) => { void this.updateThinkingLevel(level) },
    )

    this.watchdog = new SseStateWatchdog(
      typeof init.stateVersion === 'number' ? init.stateVersion : 0,
      () => this.disposed,
      () => this.state.isStreaming,
      () => { void this.refreshStatusFromServer() },
    )

    this.sessionLeaseController = new SessionLeaseController({
      baseUrl: this.baseUrl,
      sessionId: this.sessionId,
      getSnapshot: () => this.state.sessionLease,
      applySnapshot: (next) => this.applySessionLease(next),
      isDisposed: () => this.disposed,
    })

    this.goalStateController = new GoalStateController({
      getGoal: () => this.state.goal,
      setGoal: (goal) => { this.state.goal = goal },
      notifyChanged: () => this.notifyGoalChanged(),
    })

    this.core = ServerAgent.buildCore(this)

    this.unsubscribeSse = globalAgentSseClient.subscribe(this.sessionId, this.baseUrl, (event) => {
      this.handleSseEvent(event)
    })
    if (this.state.isStreaming) this.watchdog.start()
  }

  /** 以闭包把私有字段/方法接成 `ServerAgentCore`（见 `core.ts` 的职责约定）。 */
  private static buildCore(agent: ServerAgent): ServerAgentCore {
    return {
      get sessionId() { return agent.sessionId },
      get baseUrl() { return agent.baseUrl },
      get state() { return agent.state },
      get sessionSource() { return agent.sessionSource },
      set sessionSource(value) { agent.sessionSource = value },
      get title() { return agent._title },
      set title(value) { agent._title = value },
      get disposed() { return agent.disposed },
      get pendingPrompt() { return agent.pendingPrompt },
      set pendingPrompt(value) { agent.pendingPrompt = value },
      get runGeneration() { return agent.runGeneration },
      set runGeneration(value) { agent.runGeneration = value },
      get messageBaseSeq() { return agent.messageWindow.baseSeq },
      get messageLogVersion() { return agent.messageWindow.logVersion },
      set messageLogVersion(value) { agent.messageWindow.logVersion = value },
      historyRevision: 0,
      get stateVersion() { return agent.stateVersion },
      set stateVersion(value) { agent.stateVersion = value },
      get lastServerStateVersion() { return agent.watchdog.lastServerStateVersion },
      set lastServerStateVersion(value) { agent.watchdog.lastServerStateVersion = value },
      get lastSseEventAt() { return agent.watchdog.lastEventAt },
      set lastSseEventAt(value) { agent.watchdog.lastEventAt = value },
      get syncingThinkingLevel() { return agent._syncingThinkingLevel },
      set syncingThinkingLevel(value) { agent._syncingThinkingLevel = value },
      get messageReconcileRetryTimer() { return agent.messageReconcileRetryTimer },
      set messageReconcileRetryTimer(value) { agent.messageReconcileRetryTimer = value },
      get historyHydrateWaiter() { return agent.historyHydrateWaiter },
      set historyHydrateWaiter(value) { agent.historyHydrateWaiter = value },
      get latestGoalIterationMarkers() { return agent.latestGoalIterationMarkers },
      set latestGoalIterationMarkers(value) { agent.latestGoalIterationMarkers = value },
      get goalStateController() { return agent.goalStateController },
      get sessionLeaseController() { return agent.sessionLeaseController },
      get subagentRunPublisher() { return agent.publishers.subagentRunPublisher },
      get workflowAgentRunPublisher() { return agent.publishers.workflowAgentRunPublisher },
      canWrite: () => agent.canWrite(),
      writeHeaders: () => agent.writeHeaders(),
      applyServerStreaming: (next) => agent.applyServerStreaming(next),
      applyLog: (op) => agent.applyLog(op),
      localMessageEndSeq: () => agent.messageWindow.endSeq(agent.state.messages),
      emitToListeners: (event) => agent.emitToListeners(event),
      forwardWireEvent: (event) => agent.eventBus.dispatch(event),
      notifyMessageMetadataChanged: () => agent.emitToListeners({ type: 'message_metadata_updated' }),
      notifyGoalChanged: () => agent.notifyGoalChanged(),
      noteSseEvent: (event) => agent.watchdog.noteEvent(event),
      startStateWatchdog: () => agent.watchdog.start(),
      stopStateWatchdog: () => agent.watchdog.stop(),
      refreshStateFromServer: (options) => agent.refreshStateFromServer(options),
      reconcileMessagesFromSummary: (summary, markers, forceMessages, retryAttempt, preserveContextUsage) =>
        reconcileMessagesAction(agent.core, summary, markers, forceMessages, retryAttempt, preserveContextUsage),
      syncState: () => agent.syncState(),
      acceptGoalIterationMarkerSnapshot: (markers) => acceptGoalIterationMarkers(agent.core, markers),
      acceptFullGoalIterationMarkerSnapshot: (messages, baseSeq) => acceptFullGoalIterationMarkers(agent.core, messages, baseSeq),
      replayGoalIterationMarkers: () => replayGoalIterationMarkersAction(agent.core),
      prompt: (input, options) => agent.prompt(input, options),
      setNextPromptCapabilities: (capabilities) => agent.setNextPromptCapabilities(capabilities),
      setNextPromptContextReferences: (references, onConsumed) => agent.setNextPromptContextReferences(references, onConsumed),
      consumePromptStash: () => agent.promptStash.consume(),
    }
  }

  /** 启用会话写入租约：立即申领一次，然后按 TTL 的 1/3 续约。 */
  enableSessionLease(): void {
    this.sessionLeaseController.enable()
  }

  /** 订阅写租约状态变更并立即触发一次，满足 `useSyncExternalStore` 契约。 */
  subscribeSessionLease(listener: () => void): () => void {
    listener()
    return this.subscribe((event) => {
      if ((event as { type?: string }).type === 'session_lease') listener()
    })
  }

  /** 主动接管租约（用户点「在此窗口接管」）。 */
  async takeOverSessionLease(): Promise<boolean> {
    return this.sessionLeaseController.takeOver()
  }

  /** 手动重试一次租约请求（用户点「重试」）。 */
  async retrySessionLease(): Promise<boolean> {
    return this.sessionLeaseController.retry()
  }

  /** 当前标签页是否持有写租约（未启用租约时恒为 true）。 */
  canWrite(): boolean {
    return this.sessionLeaseController.canWrite()
  }

  /** 同步会话写租约快照；不推进消息 `stateVersion`，避免误杀在途 `/state` 与消息对账。 */
  private applySessionLease(next: SessionLeaseSnapshot): void {
    if (isSameSessionLeaseSnapshot(this.state.sessionLease, next)) return
    this.state.sessionLease = next
    this.emitToListeners({ type: 'session_lease', lease: next })
  }

  /** 返回当前会话使用的服务端基础地址。 */
  getBaseUrl(): string {
    return this.baseUrl
  }

  /** 返回标识租约持有者的写请求头；兼容不经构造函数的原型实例。 */
  getWriteHeaders(): Record<string, string> {
    return this.writeHeaders()
  }

  /** 返回标识租约持有者的写请求头；兼容不经构造函数的原型实例。 */
  private writeHeaders(): Record<string, string> {
    return this.sessionLeaseController ? this.sessionLeaseController.writeHeaders() : {}
  }

  /** Legacy upstream pi UI adapter. New consumers should use subscribeEvents. */
  subscribe(listener: (event: AgentEvent) => void): () => void {
    return this.eventBus.subscribe(listener)
  }

  /** Subscribe to local notifications and opaque, unvalidated SSE objects. */
  subscribeEvents(listener: (event: ServerAgentEvent) => void): () => void {
    return this.eventBus.subscribeEvents(listener)
  }

  setNextPromptCapabilities(capabilities: PromptCapabilitySelection[]): void {
    this.promptStash.setCapabilities(capabilities)
  }

  setNextPromptContextReferences(references: FileContextReference[], onConsumed?: () => void): void {
    this.promptStash.setContextReferences(references, onConsumed)
  }

  setPromptMode(mode: 'plan' | 'ask' | null, onConsumed?: () => void): void {
    this.promptStash.setPromptMode(mode, onConsumed)
  }

  setPlanMode(mode: boolean, onConsumed?: () => void): void {
    this.promptStash.setPlanMode(mode, onConsumed)
  }

  /** 应用服务端运行状态；存在未确认回合时拒绝旧 `false` 覆盖。 */
  private applyServerStreaming(next: boolean): boolean {
    if (next) {
      this.runGeneration++
      this.pendingPrompt = false
      this.state.isStreaming = true
      return true
    }
    if (this.pendingPrompt) return false
    this.state.isStreaming = false
    return true
  }

  /** 发送一条用户消息（实现见 `server-agent/prompt-actions.ts`）。 */
  async prompt(
    input: string | AgentMessage | AgentMessage[],
    options?: { messageAlreadyInState?: boolean },
  ): Promise<boolean> {
    return serverAgentPrompt(this.core, input, options)
  }

  /** 重试一条「发送失败」的错误消息（实现见 `server-agent/prompt-actions.ts`）。 */
  async retryFailedPrompt(errorEntry: AgentMessage): Promise<RetryFailedPromptResult> {
    return retryFailedPrompt(this.core, errorEntry)
  }

  abort(): void {
    abortAgentRun(this.core)
  }

  /** Queue a steering message and show it in the conversation immediately. */
  async steer(message: AgentMessage): Promise<boolean> {
    return steerAgentMessage(this.core, message)
  }

  followUp(message: AgentMessage): void {
    followUpAgentMessage(this.core, message)
  }

  reset(): void {
    resetAgentState(this.state)
    this.messageWindow.reset()
    this.runGeneration++
    this.pendingPrompt = false
  }

  /** Sync an Agent access mode change to the server so current session tools match the UI selector. */
  async updateAccessMode(accessMode: AgentAccessMode): Promise<void> {
    return updateAccessModeAction(this.core, accessMode)
  }

  /** Legacy compatibility for callers that still use the old YOLO boolean. */
  async updateYoloMode(yoloMode: boolean): Promise<void> {
    await this.updateAccessMode(yoloMode ? 'full-access' : 'default')
  }

  /** 重命名会话（实现见 `server-agent/session-actions.ts`）。 */
  async renameSession(title: string): Promise<boolean> {
    return renameSessionAction(this.core, title)
  }

  /** Sync a model change to the server so the session persists the correct model. */
  async updateModel(model: Model<Api>): Promise<void> {
    return updateModelAction(this.core, model)
  }

  /** Sync a thinking level change to the server so the session persists the correct level. */
  async updateThinkingLevel(level: ThinkingLevel): Promise<void> {
    return updateThinkingLevelAction(this.core, level)
  }

  /** Roll back from a message index on the authoritative server state. */
  async rollback(messageIndex: number): Promise<ServerRollbackResult> {
    return rollbackSession(this.core, messageIndex)
  }

  /** 本地乐观截断尾部（重试的「先剪再续」半步）。 */
  trimTrailingMessages(keepCount: number): void {
    trimTrailingMessagesAction(this.core, keepCount)
  }

  /** 每轮产物卡「撤销本轮」预检：只读安全检查；执行必须使用预检返回的 revision。 */
  async getTurnRollbackPreview(turnIds: string[], signal?: AbortSignal): Promise<ServerTurnRollbackPreview> {
    return fetchTurnRollbackPreview(this.httpTarget(), turnIds, signal)
  }

  /** 轮级撤销执行：200 = completed/partial；409 = revision 过期；500 = 失败。 */
  async rollbackTurn(turnIds: string[], revision: string, signal?: AbortSignal): Promise<ServerTurnRollbackResult> {
    return executeTurnRollback(this.httpTarget(), turnIds, revision, signal)
  }

  /** Continue generation from the current last message (retry / regenerate). */
  async continue(appendMessage?: AgentMessage): Promise<void> {
    return continueAgentRun(this.core, appendMessage)
  }

  /** Approve a pending tool call so it can execute. */
  async approveToolCall(toolCallId: string): Promise<void> {
    return approveToolCallAction(this.core, toolCallId)
  }

  /** Reject a pending tool call, skipping its execution. */
  async rejectToolCall(toolCallId: string): Promise<void> {
    return rejectToolCallAction(this.core, toolCallId)
  }

  /** Answer or skip a pending ask_user call. */
  async answerAsk(askId: string, payload: { answers?: ServerAgentAskAnswer[]; skipped?: boolean; remark?: string } = {}): Promise<void> {
    return answerAskAction(this.core, askId, payload)
  }

  /** Post a goal action (confirm/pause/resume/cancel/revise/accept). */
  async updateGoal(action: GoalAction, objective?: string, options?: GoalActionOptions): Promise<GoalState | null> {
    return updateGoalAction(this.core, action, objective, options)
  }

  /** Save-only reconciliation: never changes message/stream ordering or swallows failures. */
  async refreshGoalForSave(goalId: string, signal: AbortSignal): Promise<{ isStreaming: boolean }> {
    return refreshGoalForSaveAction(this.core, goalId, signal)
  }

  /** 广播权威 goal 变更；不推进消息 `stateVersion` 以免打断在途消息对账。 */
  private notifyGoalChanged(): void {
    this.emitToListeners({ type: 'goal_updated', goal: this.state.goal ?? null })
  }

  dispose(): void {
    this.disposed = true
    this.watchdog.stop()
    this.sessionLeaseController.dispose()
    if (this.messageReconcileRetryTimer !== null) {
      clearTimeout(this.messageReconcileRetryTimer)
      this.messageReconcileRetryTimer = null
    }
    if (this.historyHydrateWaiter !== null) {
      clearTimeout(this.historyHydrateWaiter.timer)
      this.historyHydrateWaiter.resolve()
      this.historyHydrateWaiter = null
    }
    this.statusPromise = null
    this.publishers.subagentRunPublisher.dispose()
    this.publishers.workflowAgentRunPublisher.dispose()
    clearSessionLiveToolResults(this.sessionId)
    this.unsubscribeSse?.()
    this.unsubscribeSse = undefined
    this.eventBus.clear()
  }

  /** 应用消息日志操作并保持窗口坐标成对更新；遇 gap 触发强制对账。 */
  private applyLog(op: MessageLogOp<AgentMessage>): MessageLogApplyResult<AgentMessage> {
    if (op.kind === 'replace') this.core.historyRevision++
    return this.messageWindow.applyOp(this.state, op, this.sessionId, () => {
      void this.refreshStateFromServer({ forceMessages: true }).catch(() => {})
    })
  }

  /** 本地消息窗口的绝对起点（本地 `state.messages[0]` 对应的会话 seq）。 */
  get messageOffset(): number {
    return this.messageWindow.baseSeq
  }

  private handleSseEvent(event: Record<string, unknown>): void {
    handleServerAgentSseEvent(this.core, event)
  }

  private emitToListeners(event: ServerAgentLocalEvent): void {
    this.eventBus.dispatch(event)
  }

  private async refreshStatusFromServer(): Promise<void> {
    if (this.statusPromise) return this.statusPromise
    this.statusPromise = doRefreshStatusFromServer(this.core).finally(() => {
      this.statusPromise = null
    })
    return this.statusPromise
  }

  async syncState(): Promise<void> {
    await this.refreshStateFromServer({ notify: true, forceMessages: true })
  }

  /** 把尾部窗口补齐为全量消息（实现见 `server-agent/history-reconcile.ts`）。 */
  async hydrateFullHistory(beforeReplace?: () => (() => void) | void): Promise<boolean> {
    return hydrateFullHistoryAction(this.core, beforeReplace)
  }

  /** 收敛循环：反复尝试补齐，直到 `baseSeq === 0` 或退避表耗尽。 */
  async ensureFullHistory(beforeReplace?: () => (() => void) | void): Promise<boolean> {
    if (this.messageOffset <= 0) return !this.disposed
    if (this.historyPromise) return this.historyPromise
    this.historyPromise = ensureFullHistoryAction(this.core, beforeReplace).finally(() => {
      this.historyPromise = null
    })
    return this.historyPromise
  }

  private async refreshStateFromServer(options?: { notify?: boolean; forceMessages?: boolean }): Promise<void> {
    if (this.refreshPromise) return this.refreshPromise
    this.refreshPromise = doRefreshStateFromServer(this.core, options).finally(() => {
      this.refreshPromise = null
    })
    return this.refreshPromise
  }

  private static readonly factoryHooks: AgentFactoryHooks<ServerAgent> = {
    create: (config) => new ServerAgent(config),
    applyCoordinates: (agent, snapshot) => agent.messageWindow.applySnapshot(snapshot),
  }

  /** 只读视图加载：`GET /api/sessions/:id/view`。 */
  static async loadView(
    sessionId: string,
    config: { baseUrl?: string; signal?: AbortSignal } = {},
  ): Promise<{ agent: ServerAgent; snapshot: ServerAgentStateSnapshot }> {
    return loadSessionView(sessionId, config, ServerAgent.factoryHooks)
  }

  /** 会话恢复：`POST /api/agents/:id/restore`。 */
  static async restore(
    sessionId: string,
    config: { baseUrl?: string; signal?: AbortSignal } = {},
  ): Promise<{ agent: ServerAgent; snapshot: ServerAgentStateSnapshot }> {
    return restoreSession(sessionId, config, ServerAgent.factoryHooks)
  }

  /** 新建会话：`POST /api/agents/:id` + 首拉 `/state`。 */
  static async create(
    sessionId: string,
    config: CreateServerAgentConfig = {},
  ): Promise<ServerAgent> {
    return createSession(sessionId, config, ServerAgent.factoryHooks)
  }

  async detachWorktree(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/agents/${encodeURIComponent(this.sessionId)}/worktree/detach`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this.writeHeaders() },
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      throw new Error(body?.error || `Failed to detach worktree: HTTP ${res.status}`)
    }
    this.state.worktree = null
    this.emitToListeners({ type: 'worktree_updated', worktree: null })
  }

  async recreateWorktree(options?: { branch?: string; baseBranch?: string }): Promise<SessionWorktree | null> {
    const res = await fetch(`${this.baseUrl}/api/agents/${encodeURIComponent(this.sessionId)}/worktree/recreate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this.writeHeaders() },
      body: JSON.stringify(options ?? {}),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      throw new Error(body?.error || `Failed to recreate worktree: HTTP ${res.status}`)
    }
    const nextWorktree = (body?.worktree ?? null) as SessionWorktree | null
    this.state.worktree = nextWorktree
    this.emitToListeners({ type: 'worktree_updated', worktree: nextWorktree })
    return nextWorktree
  }

  /** 轮级回滚 HTTP 目标：只依赖这三项，兼容不经构造函数的原型实例。 */
  private httpTarget(): AgentHttpTarget {
    return {
      baseUrl: this.baseUrl,
      sessionId: this.sessionId,
      writeHeaders: () => this.writeHeaders(),
    }
  }
}
