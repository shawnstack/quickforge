import { t, type AppTextKey } from '@/lib/i18n'
import {
  goalBudgetExtension,
  goalV2CanPause,
  goalV2CanResume,
  goalDurationMinutes,
  isGoalTerminal,
  isGoalV2,
  type GoalAction,
  type GoalActivation,
  type GoalPhase,
  type GoalRuntime,
  type GoalState,
  type GoalStatus,
} from '@/lib/goal'
import { buildGoalBlockerText, type GoalCardTone } from './goal-card'

export type GoalControlStripUiState = {
  pending: boolean
  dirty: boolean
  error: string | null
}

export type GoalControlStripGoalUi = {
  requestOpenGoalSummary: (sessionId: string, goalId: string, view?: 'progress' | 'edit') => void
  getGoalUiState: (sessionId: string, goalId: string) => GoalControlStripUiState
  subscribeGoalUi: (sessionId: string, goalId: string, listener: () => void) => () => void
  runGoalUiAction: (
    sessionId: string,
    goalId: string,
    action: GoalAction,
    execute: () => Promise<unknown>,
  ) => Promise<void>
}

export type GoalControlStripAction = 'pause' | 'resume' | 'attention' | 'none'

export type GoalControlStripView = {
  id: string
  revision: number
  status: GoalStatus
  statusWordKey: AppTextKey
  statusKey: AppTextKey
  stateTone: GoalControlStripTone
  tone: GoalCardTone
  phase?: GoalPhase
  activation?: GoalActivation
  runtime?: GoalRuntime
  phaseDetail: string
  roundText?: string
  objective?: string
  primaryAction: GoalControlStripAction
  primaryLabelKey: AppTextKey
  primaryOpensInspector: boolean
  budgetExhausted: boolean
  inlineEditable: boolean
  criteriaPassed: number
  criteriaTotal: number
  durationMinutes: number
}

export type GoalControlStripTone = 'working' | 'attention' | 'idle' | 'blocked' | 'success' | 'danger'

const STATUS_KEY: Record<GoalStatus, AppTextKey> = {
  planning: 'goalStatusPlanning',
  awaiting_confirmation: 'goalStatusAwaitingConfirmation',
  running: 'goalStatusRunning',
  verifying: 'goalStatusVerifying',
  awaiting_input: 'goalStatusAwaitingInput',
  awaiting_approval: 'goalStatusAwaitingApproval',
  pausing: 'goalStatusPausing',
  paused: 'goalStatusPaused',
  blocked: 'goalStatusBlocked',
  needs_review: 'goalStatusNeedsReview',
  completed: 'goalStatusCompleted',
  failed: 'goalStatusFailed',
  cancelled: 'goalStatusCancelled',
}

function toneForStatus(status: GoalStatus): GoalCardTone {
  if (status === 'completed') return 'success'
  if (status === 'failed' || status === 'cancelled') return 'danger'
  if (status === 'blocked' || status === 'needs_review') return 'warning'
  if (status === 'awaiting_confirmation' || status === 'planning') return 'info'
  return 'active'
}

const V2_STATUS_KEY: Record<GoalPhase, AppTextKey> = {
  active: 'goalPhaseActive',
  paused: 'goalPhasePaused',
  blocked: 'goalPhaseBlocked',
  complete: 'goalPhaseComplete',
}

function v2StatusKey(goal: GoalState): AppTextKey {
  if (goal.phase === 'active' && goal.activation === 'disarmed') return 'goalPhaseInterrupted'
  if (goal.phase === 'active') {
    if (goal.runtime === 'planning') return 'goalPhasePlanning'
    if (goal.runtime === 'verifying') return 'goalPhaseVerifying'
    if (goal.runtime === 'waiting_approval') return 'goalPhaseWaitingApproval'
    if (goal.runtime === 'waiting_input') return 'goalPhaseWaitingInput'
    if (goal.runtime === 'pausing') return 'goalPhasePausing'
  }
  return V2_STATUS_KEY[goal.phase ?? 'active']
}

function v2Tone(goal: GoalState): GoalCardTone {
  if (goal.phase === 'complete') return 'success'
  if (goal.phase === 'blocked') return 'warning'
  if (goal.phase === 'paused') return 'info'
  if (goal.phase === 'active' && goal.activation === 'disarmed') return 'warning'
  return 'active'
}

function v2PrimaryAction(goal: GoalState): GoalControlStripAction {
  if (isWaitingOnUser(goal)) return 'attention'
  if (goal.phase === 'active' && goal.activation !== 'disarmed') {
    return goalV2CanPause(goal) ? 'pause' : 'none'
  }
  if (goalV2CanResume(goal)) return 'resume'
  return 'none'
}

/**
 * Waiting states are not "resume" states: the engine is blocked on a card the
 * user must answer in the chat. The strip offers one action that reveals that
 * card instead of opening a second surface.
 */
function isWaitingOnUser(goal: GoalState): boolean {
  if (isGoalV2(goal)) return goal.runtime === 'waiting_approval' || goal.runtime === 'waiting_input'
  return goal.status === 'awaiting_approval' || goal.status === 'awaiting_input'
}

/** 13 statuses → the five words the user actually needs (方案 A3). */
function stateWordFor(goal: GoalState): AppTextKey {
  if (isWaitingOnUser(goal)) return 'goalStateNeedsYou'
  if (isGoalV2(goal)) {
    if (goal.phase === 'complete') return 'goalStateDone'
    if (goal.phase === 'blocked') return 'goalStateBlocked'
    if (goal.phase === 'paused' || goal.activation === 'disarmed') return 'goalStatePaused'
    return 'goalStateRunning'
  }
  switch (goal.status) {
    case 'paused':
      return 'goalStatePaused'
    case 'blocked':
    case 'needs_review':
      return 'goalStateBlocked'
    case 'completed':
      return 'goalStateDone'
    default:
      return 'goalStateRunning'
  }
}

function rounds(goal: GoalState): { started: number; max: number; text?: string } {
  const max = goal.maxRounds ?? goal.budget.maxIterations
  const started = goal.roundsStarted ?? goal.usage.iterations
  return { started, max, text: max > 0 ? `${started}/${max}` : undefined }
}

/** Secondary line: "第 3/20 轮" for a healthy run, the blocker/step for the rest. */
function phaseDetailFor(goal: GoalState): string {
  const { text } = rounds(goal)
  const round = text ?? String(goal.roundsStarted ?? goal.usage.iterations ?? 0)
  if (isGoalV2(goal)) {
    if (goal.phase === 'blocked') return buildGoalBlockerText(goal) || t('goalStateBlocked')
    if (goal.phase === 'paused') return t('goalPhaseDetailPausedAt', { round })
    if (goal.phase === 'active' && goal.activation === 'disarmed') return t('goalPhaseDetailInterrupted')
    if (goal.runtime === 'planning') return t('goalPhaseDetailPlanning')
    if (goal.runtime === 'verifying') return t('goalPhaseDetailVerifying')
    if (goal.runtime === 'pausing') return t('goalPhaseDetailPausing')
    if (goal.runtime === 'waiting_approval') return t('goalPhaseDetailWaitingApproval')
    if (goal.runtime === 'waiting_input') return t('goalPhaseDetailWaitingInput')
    if (goalBudgetExtension(goal).exhausted) return t('goalPhaseDetailBudget')
    return text ? t('goalPhaseDetailRound', { round: text }) : ''
  }
  if (goal.status === 'blocked' || goal.status === 'needs_review' || goal.status === 'failed') {
    return buildGoalBlockerText(goal) || t(STATUS_KEY[goal.status])
  }
  if (goal.status === 'paused') return t('goalPhaseDetailPausedAt', { round })
  if (goalBudgetExtension(goal).exhausted) return t('goalPhaseDetailBudget')
  return text ? t('goalPhaseDetailRound', { round: text }) : ''
}

function criteriaTally(goal: GoalState): { passed: number; total: number } {
  let passed = 0
  for (const criterion of goal.criteria) {
    if (criterion.status === 'passed') passed += 1
  }
  return { passed, total: goal.criteria.length }
}

/**
 * Attention color, derived from the state word alone. This is the only place the
 * strip decides color: `needs_you` is the one state that asks the user to act,
 * so it is `attention` (amber). For legacy statuses, failed/cancelled keep the
 * danger color.
 */
function stateToneFor(goal: GoalState, word: AppTextKey): GoalControlStripTone {
  if (word === 'goalStateDone') return 'success'
  if (word === 'goalStateNeedsYou') return 'attention'
  if (word === 'goalStateBlocked') return 'blocked'
  if (word === 'goalStatePaused') return 'idle'
  if (!isGoalV2(goal) && (goal.status === 'failed' || goal.status === 'cancelled')) return 'danger'
  return 'working'
}

function baseView(goal: GoalState) {
  const tally = criteriaTally(goal)
  const extension = goalBudgetExtension(goal)
  const word = stateWordFor(goal)
  return {
    id: goal.id,
    revision: goal.revision,
    status: goal.status,
    statusWordKey: word,
    stateTone: stateToneFor(goal, word),
    phaseDetail: phaseDetailFor(goal),
    budgetExhausted: extension.exhausted,
    criteriaPassed: tally.passed,
    criteriaTotal: tally.total,
    durationMinutes: goalDurationMinutes(goal.usage.activeDurationMs),
  }
}

function buildGoalControlStripViewV2(goal: GoalState): GoalControlStripView | null {
  if (goal.phase === 'complete') return null
  const r = rounds(goal)
  const primaryAction = v2PrimaryAction(goal)
  const extension = goalBudgetExtension(goal)
  return {
    ...baseView(goal),
    statusKey: v2StatusKey(goal),
    tone: v2Tone(goal),
    phase: goal.phase,
    activation: goal.activation,
    runtime: goal.runtime,
    roundText: r.text,
    objective: goal.objective,
    primaryAction,
    primaryLabelKey: primaryLabelFor(primaryAction, extension.exhausted),
    primaryOpensInspector: primaryAction === 'resume' && extension.exhausted,
    inlineEditable: true,
  }
}

function primaryActionForStatus(status: GoalStatus): GoalControlStripAction {
  if (status === 'awaiting_approval' || status === 'awaiting_input') return 'attention'
  if (status === 'running' || status === 'verifying' || status === 'pausing') return 'pause'
  if (status === 'paused') return 'resume'
  return 'none'
}

function primaryLabelFor(action: GoalControlStripAction, budgetExhausted: boolean): AppTextKey {
  if (action === 'pause') return 'goalPause'
  if (action === 'attention') return 'goalAttentionAction'
  if (action === 'resume') return budgetExhausted ? 'goalExtendResume' : 'goalResume'
  return 'goalResume'
}

/**
 * Projects the authoritative goal into the strip. Returns null for a terminal
 * goal (方案 C 的完成卡负责收尾；本次只做 A，完成态仍不渲染条带)。
 */
export function buildGoalControlStripView(goal: GoalState): GoalControlStripView | null {
  if (isGoalV2(goal)) return buildGoalControlStripViewV2(goal)
  if (isGoalTerminal(goal.status)) return null
  const primaryAction = primaryActionForStatus(goal.status)
  return {
    ...baseView(goal),
    statusKey: STATUS_KEY[goal.status],
    tone: toneForStatus(goal.status),
    primaryAction,
    primaryLabelKey: primaryLabelFor(primaryAction, goalBudgetExtension(goal).exhausted),
    primaryOpensInspector: primaryAction === 'resume' && goalBudgetExtension(goal).exhausted,
    inlineEditable: false,
  }
}
