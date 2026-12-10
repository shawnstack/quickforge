import { t } from '@/lib/i18n'
import { isBotSession } from '@/lib/session-sidebar-mode'
import type { TurnSummarySettings } from '@/lib/turn-summary-settings'
import { isNonConversationUserMessage } from '../conversation-message-visibility'
import { isCompactionMessage } from '../surface/compaction-message'

const SESSION_STATE_STORAGE_KEY = 'quickforge:turn-summary-handoff:v1'
const MAX_STORED_SESSIONS = 200

export type TurnSummarySessionState = {
  handledTurnCount: number
  snoozedUntilTurn: number
  autoAttemptedTurnCount: number
}

export type TurnSummarySessionStateStore = {
  read: (sessionId: string) => TurnSummarySessionState
  write: (sessionId: string, state: TurnSummarySessionState) => void
}

export type TurnSummaryDecisionMode = 'none' | 'prompt_suggested' | 'prompt_force' | 'auto_force'

export type TurnSummaryEvaluationInput = {
  settings: TurnSummarySettings
  turnCount: number
  eligible: boolean
  isRunning: boolean
  completedTurnInView: boolean
  sessionState: TurnSummarySessionState
}

export type TurnSummaryEvaluationResult = {
  mode: TurnSummaryDecisionMode
  effectiveTurns: number
  snoozeStep: number
}

export type TurnSummaryHandoffSnapshot = {
  visible: boolean
  mode: 'suggested' | 'force' | null
  turnCount: number
  suggestedTurns: number
  forceTurns: number
  snoozeStep: number
  busy: boolean
}

export type TurnSummaryHandoffEvent = {
  type: string
  status?: string
  errorMessage?: string
  sourceSessionId?: string
}

export type TurnSummaryHandoffDeps = {
  sessionId: string
  getMessages: () => readonly unknown[]
  getSettings: () => TurnSummarySettings
  isEligible: () => boolean
  isStreaming: () => boolean
  canWrite: () => boolean
  send: (text: string) => Promise<boolean>
  addToast: (toast: { sessionId: string; title: string; status: 'idle' | 'error'; message?: string }) => void
  onChange: (snapshot: TurnSummaryHandoffSnapshot) => void
  startTimeoutMs?: number
  stateStore?: TurnSummarySessionStateStore
}

export type TurnSummaryHandoffController = {
  getSnapshot: () => TurnSummaryHandoffSnapshot
  refresh: () => void
  confirm: () => Promise<void>
  snooze: () => void
  handleEvent: (event: TurnSummaryHandoffEvent) => void
  cleanup: () => void
}

export const EMPTY_TURN_SUMMARY_SESSION_STATE: TurnSummarySessionState = Object.freeze({
  handledTurnCount: 0,
  snoozedUntilTurn: 0,
  autoAttemptedTurnCount: 0,
})

function isRealUserMessage(message: unknown): boolean {
  if (!message || typeof message !== 'object') return false
  const role = (message as { role?: unknown }).role
  if (role !== 'user' && role !== 'user-with-attachments') return false
  if (isCompactionMessage(message)) return false
  if (isNonConversationUserMessage(message)) return false
  return true
}

/** 统计最近一次压缩/交接摘要之后的真实用户对话轮次。 */
export function countTurnsSinceLastSummary(messages: readonly unknown[]): number {
  if (!Array.isArray(messages) || messages.length === 0) return 0
  let lastSummaryIndex = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isCompactionMessage(messages[index])) {
      lastSummaryIndex = index
      break
    }
  }
  let count = 0
  for (let index = lastSummaryIndex + 1; index < messages.length; index += 1) {
    if (isRealUserMessage(messages[index])) count += 1
  }
  return count
}

export function computeTurnSummarySnoozeStep(suggestedTurns: number): number {
  return Math.min(5, Math.max(1, Math.floor(suggestedTurns / 2)))
}

function normalizeSessionState(value: unknown): TurnSummarySessionState {
  if (!value || typeof value !== 'object') return { ...EMPTY_TURN_SUMMARY_SESSION_STATE }
  const record = value as Partial<TurnSummarySessionState>
  const toNonNegativeInt = (input: unknown) => {
    const parsed = Number(input)
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
  }
  return {
    handledTurnCount: toNonNegativeInt(record.handledTurnCount),
    snoozedUntilTurn: toNonNegativeInt(record.snoozedUntilTurn),
    autoAttemptedTurnCount: toNonNegativeInt(record.autoAttemptedTurnCount),
  }
}

/** 校正会话状态以应对消息回滚：轮次变小时清掉失效的历史水位。 */
function reconcileSessionState(state: TurnSummarySessionState, turnCount: number): TurnSummarySessionState {
  const handledTurnCount = turnCount < state.handledTurnCount ? 0 : state.handledTurnCount
  const autoAttemptedTurnCount = turnCount < state.autoAttemptedTurnCount ? 0 : state.autoAttemptedTurnCount
  const snoozedUntilTurn = handledTurnCount === 0 && state.handledTurnCount > 0 ? 0 : state.snoozedUntilTurn
  return { handledTurnCount, snoozedUntilTurn, autoAttemptedTurnCount }
}

/** 根据双阈值与会话历史判定当前应隐藏、弹建议条、弹强制提示条还是立即自动交接。 */
export function evaluateTurnSummaryHandoff(input: TurnSummaryEvaluationInput): TurnSummaryEvaluationResult {
  const { settings, turnCount, eligible, isRunning, completedTurnInView } = input
  const snoozeStep = computeTurnSummarySnoozeStep(settings.suggestedTurns)
  const sessionState = reconcileSessionState(input.sessionState, turnCount)
  const effectiveTurns = sessionState.handledTurnCount > 0
    ? Math.max(0, turnCount - sessionState.handledTurnCount)
    : turnCount

  if (!settings.enabled || !eligible || isRunning) {
    return { mode: 'none', effectiveTurns, snoozeStep }
  }

  const reachedForce = settings.forceTurns > 0 && effectiveTurns >= settings.forceTurns
  if (reachedForce) {
    if (completedTurnInView && sessionState.autoAttemptedTurnCount < turnCount) {
      return { mode: 'auto_force', effectiveTurns, snoozeStep }
    }
    if (turnCount >= sessionState.snoozedUntilTurn) {
      return { mode: 'prompt_force', effectiveTurns, snoozeStep }
    }
    return { mode: 'none', effectiveTurns, snoozeStep }
  }

  if (effectiveTurns >= settings.suggestedTurns && turnCount >= sessionState.snoozedUntilTurn) {
    return { mode: 'prompt_suggested', effectiveTurns, snoozeStep }
  }

  return { mode: 'none', effectiveTurns, snoozeStep }
}

const memorySessionStates = new Map<string, TurnSummarySessionState>()

function loadStoredSessionStates(): Record<string, TurnSummarySessionState> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(SESSION_STATE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, TurnSummarySessionState> = {}
    for (const [id, entry] of Object.entries(parsed)) {
      result[id] = normalizeSessionState(entry)
    }
    return result
  } catch {
    return {}
  }
}

function persistStoredSessionStates(entries: Record<string, TurnSummarySessionState>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    const keys = Object.keys(entries)
    const trimmed = keys.length > MAX_STORED_SESSIONS
      ? Object.fromEntries(keys.slice(keys.length - MAX_STORED_SESSIONS).map((key) => [key, entries[key]]))
      : entries
    window.localStorage.setItem(SESSION_STATE_STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    return
  }
}

export function createBrowserTurnSummarySessionStateStore(): TurnSummarySessionStateStore {
  return {
    read: (sessionId) => {
      const cached = memorySessionStates.get(sessionId)
      if (cached) return { ...cached }
      const stored = loadStoredSessionStates()[sessionId]
      const normalized = normalizeSessionState(stored)
      memorySessionStates.set(sessionId, normalized)
      return { ...normalized }
    },
    write: (sessionId, state) => {
      const normalized = normalizeSessionState(state)
      memorySessionStates.set(sessionId, normalized)
      const stored = loadStoredSessionStates()
      delete stored[sessionId]
      stored[sessionId] = normalized
      persistStoredSessionStates(stored)
    },
  }
}

export function createMemoryTurnSummarySessionStateStore(): TurnSummarySessionStateStore {
  const map = new Map<string, TurnSummarySessionState>()
  return {
    read: (sessionId) => ({ ...(map.get(sessionId) ?? EMPTY_TURN_SUMMARY_SESSION_STATE) }),
    write: (sessionId, state) => {
      map.set(sessionId, normalizeSessionState(state))
    },
  }
}

function snapshotsEqual(a: TurnSummaryHandoffSnapshot, b: TurnSummaryHandoffSnapshot): boolean {
  return a.visible === b.visible
    && a.mode === b.mode
    && a.turnCount === b.turnCount
    && a.suggestedTurns === b.suggestedTurns
    && a.forceTurns === b.forceTurns
    && a.snoozeStep === b.snoozeStep
    && a.busy === b.busy
}

/**
 * 编排按轮次触发 `/summary` 交接的生命周期：
 * 建议轮次显示确认条，强制轮次在本会话新回合完成时自动触发一次 `/summary`，
 * 失败后退回提示条避免无限重试，交接成功后记录水位防止回看旧会话误弹。
 */
export function setupTurnSummaryHandoff(deps: TurnSummaryHandoffDeps): TurnSummaryHandoffController {
  const isBotOwned = isBotSession(deps.sessionId, [])
  const startTimeoutMs = deps.startTimeoutMs ?? 8_000
  const store = deps.stateStore ?? createBrowserTurnSummarySessionStateStore()
  let disposed = false
  let running = false
  let forked = false
  let awaitingFork = false
  let sawRegularRunStart = false
  let completedTurnInView = false
  let pendingPostEndRefresh = false
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let forkGraceTimer: ReturnType<typeof setTimeout> | undefined
  let currentSnapshot: TurnSummaryHandoffSnapshot = {
    visible: false,
    mode: null,
    turnCount: 0,
    suggestedTurns: deps.getSettings().suggestedTurns,
    forceTurns: deps.getSettings().forceTurns,
    snoozeStep: computeTurnSummarySnoozeStep(deps.getSettings().suggestedTurns),
    busy: false,
  }

  const clearWatchdog = () => {
    if (watchdog === undefined) return
    clearTimeout(watchdog)
    watchdog = undefined
  }

  const clearForkGraceTimer = () => {
    if (forkGraceTimer === undefined) return
    clearTimeout(forkGraceTimer)
    forkGraceTimer = undefined
  }

  const readState = () => store.read(deps.sessionId)

  const writeState = (patch: Partial<TurnSummarySessionState>) => {
    const prev = readState()
    store.write(deps.sessionId, { ...prev, ...patch })
  }

  const publish = (next: TurnSummaryHandoffSnapshot) => {
    if (disposed || snapshotsEqual(currentSnapshot, next)) return
    currentSnapshot = next
    deps.onChange(next)
  }

  const computeEvaluation = () => {
    const settings = deps.getSettings()
    const turnCount = countTurnsSinceLastSummary(deps.getMessages())
    const sessionState = reconcileSessionState(readState(), turnCount)
    const decision = evaluateTurnSummaryHandoff({
      settings,
      turnCount,
      eligible: !isBotOwned && deps.isEligible(),
      isRunning: running || awaitingFork,
      completedTurnInView,
      sessionState,
    })
    return { settings, turnCount, sessionState, decision }
  }

  const syncSnapshotFrom = (
    settings: TurnSummarySettings,
    decision: TurnSummaryEvaluationResult,
  ) => {
    const mode = decision.mode === 'prompt_force'
      ? 'force'
      : decision.mode === 'prompt_suggested'
        ? 'suggested'
        : null
    publish({
      visible: mode !== null,
      mode,
      turnCount: decision.effectiveTurns,
      suggestedTurns: settings.suggestedTurns,
      forceTurns: settings.forceTurns,
      snoozeStep: decision.snoozeStep,
      busy: running,
    })
  }

  const settle = () => {
    clearWatchdog()
    clearForkGraceTimer()
    running = false
    awaitingFork = false
    const { settings, decision } = computeEvaluation()
    syncSnapshotFrom(settings, decision)
  }

  const trigger = async (origin: 'manual' | 'auto') => {
    if (isBotOwned || disposed || running || awaitingFork) return
    if (deps.isStreaming() || !deps.canWrite()) return
    const turnCount = countTurnsSinceLastSummary(deps.getMessages())
    if (origin === 'auto') {
      writeState({ autoAttemptedTurnCount: turnCount })
    }
    running = true
    forked = false
    awaitingFork = false
    clearForkGraceTimer()
    publish({ ...currentSnapshot, visible: false, mode: null, busy: true })
    const accepted = await deps.send('/summary')
    if (disposed) return
    if (!accepted) {
      settle()
      deps.addToast({
        sessionId: deps.sessionId,
        title: t('turnSummaryHandoffFailed'),
        status: 'error',
        message: t('chatSendFailedNotAccepted'),
      })
      return
    }
    watchdog = setTimeout(() => {
      if (disposed || !running) return
      if (deps.isStreaming()) return
      settle()
    }, startTimeoutMs)
  }

  const refresh = () => {
    if (disposed) return
    const { settings, decision } = computeEvaluation()
    if (decision.mode === 'auto_force') {
      void trigger('auto')
      return
    }
    syncSnapshotFrom(settings, decision)
  }

  const confirm = async () => {
    await trigger('manual')
  }

  const snooze = () => {
    if (disposed || running || awaitingFork) return
    const { settings, turnCount } = computeEvaluation()
    const step = computeTurnSummarySnoozeStep(settings.suggestedTurns)
    writeState({ snoozedUntilTurn: turnCount + step })
    refresh()
  }

  const handleEvent = (event: TurnSummaryHandoffEvent) => {
    if (disposed) return
    if (event.type === 'agent_start') {
      if (running) {
        clearWatchdog()
      } else {
        sawRegularRunStart = true
        refresh()
      }
      return
    }
    if (event.type === 'session_forked') {
      if (!event.sourceSessionId || event.sourceSessionId === deps.sessionId) {
        const shouldNotifyDone = (running || awaitingFork) && !forked
        forked = true
        awaitingFork = false
        clearForkGraceTimer()
        const turnCount = countTurnsSinceLastSummary(deps.getMessages())
        writeState({
          handledTurnCount: turnCount,
          snoozedUntilTurn: 0,
          autoAttemptedTurnCount: turnCount,
        })
        completedTurnInView = false
        if (shouldNotifyDone) {
          deps.addToast({
            sessionId: deps.sessionId,
            title: t('turnSummaryHandoffDone'),
            status: 'idle',
          })
        }
      }
      refresh()
      return
    }
    if (event.type === 'agent_end') {
      if (running) {
        const failed = event.status === 'error' || Boolean(event.errorMessage)
        const didFork = forked
        clearWatchdog()
        running = false
        if (failed) {
          settle()
          deps.addToast({
            sessionId: deps.sessionId,
            title: t('turnSummaryHandoffFailed'),
            status: 'error',
            message: event.errorMessage,
          })
          return
        }
        if (didFork) {
          settle()
          return
        }
        awaitingFork = true
        forkGraceTimer = setTimeout(() => {
          if (disposed || !awaitingFork) return
          settle()
        }, 1_500)
        return
      }
      const hadRegularRun = sawRegularRunStart
      sawRegularRunStart = false
      const failedOrAborted = event.status === 'error' || event.status === 'aborted' || Boolean(event.errorMessage)
      if (hadRegularRun && !failedOrAborted) {
        completedTurnInView = true
      }
      if (!pendingPostEndRefresh) {
        pendingPostEndRefresh = true
        queueMicrotask(() => {
          pendingPostEndRefresh = false
          refresh()
        })
      }
      return
    }
    if (
      event.type === 'message_end'
      || event.type === 'messages_replaced'
      || event.type === 'auto_compact_completed'
      || event.type === 'auto_compact_state'
      || event.type === 'session_lease'
      || event.type === 'goal_updated'
    ) {
      refresh()
    }
  }

  const cleanup = () => {
    disposed = true
    clearWatchdog()
    clearForkGraceTimer()
    running = false
    awaitingFork = false
  }

  refresh()

  return {
    getSnapshot: () => currentSnapshot,
    refresh,
    confirm,
    snooze,
    handleEvent,
    cleanup,
  }
}
