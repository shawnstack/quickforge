import { logger } from '../utils/logger.mjs'
import { agentSessions } from '../agent-session-store.mjs'
import { resolveGoalMaxIterations } from '../goal-settings.mjs'
import { GoalError } from './errors.mjs'
import { createGoalTools } from './tools.mjs'
import { hasDirectHumanTurn, isGoalRoundTurn } from './authority.mjs'
import { goalCommandStatusText, goalRoundPromptV2 } from './prompts.mjs'
import {
  commitGoal,
  configureGoalRunner,
  deleteCachedGoalService,
  emitGoalUpdated,
  getCachedGoalService,
  getGoalRunnerDeps,
  goalRef,
  isGoalModeAvailable,
  isGoalPlanning,
  persistGoal,
  requestError,
  serviceFor,
  sessionGoal,
  syncGoal,
} from './session-state.mjs'
import {
  hasGoalCompletionWaiter,
  isGoalSessionStopped,
  markGoalSessionStopped,
  recordDurableGoal,
  waitForGoalCompletion,
  waitForGoalIdle,
} from './waiters.mjs'

export {
  configureGoalRunner,
  hasGoalCompletionWaiter,
  isGoalModeAvailable,
  isGoalPlanning,
  sessionGoal,
  waitForGoalCompletion,
}

export async function startGoalPlanning(session, objective, requestSource = null, { attachments = [] } = {}) {
  const text = typeof objective === 'string' ? objective.trim() : ''
  if (!text) return { error: 'Usage: /goal <objective>', errorCode: 'GOAL_COMMAND_USAGE' }
  if (!isGoalModeAvailable(session, requestSource)) {
    return { error: 'Goal mode is only available in a QuickForge main chat.', errorCode: 'GOAL_COMMAND_UNAVAILABLE' }
  }
  try {
    const service = serviceFor(session)
    const current = service.get(session.sessionId)
    if (current && current.phase !== 'complete') {
      throw requestError('This chat already has a goal. Pause, clear or complete it before starting a new one.', 409, 'GOAL_ACTIVE')
    }
    const maxRounds = await resolveGoalMaxIterations()
    await service.create(session.sessionId, { objective: text, maxRounds, attachments })
    await commitGoal(session)
  } catch (error) {
    return error.errorCode || error.code ? { error: error.message, errorCode: error.errorCode || error.code } : { error: error.message }
  }
  scheduleGoalContinuation(session, 'execution')
  return { goal: session.goal }
}

export async function handleGoalAction(session, action, objective, requestSource = null, options = {}) {
  if (!session) throw requestError('Session not found', 404, 'SESSION_NOT_FOUND')
  if (!isGoalModeAvailable(session, requestSource)) {
    throw requestError('Goal mode is not available for this session.', 409, 'GOAL_UNAVAILABLE')
  }
  const service = serviceFor(session)
  const goal = service.get(session.sessionId)
  if (!goal) throw requestError('This session has no goal.', 404, 'GOAL_NOT_FOUND')
  try {
    if (action === 'pause') {
      session.goalContinuationAfterTurn = false
      await service.pause(session.sessionId, goalRef(session))
      await commitGoal(session)
      if (session.agent?.state?.isStreaming) session.agent.abort?.()
      return session.goal
    }
    if (action === 'resume') {
      await service.resume(session.sessionId, goalRef(session))
      await commitGoal(session)
      scheduleGoalContinuation(session, 'execution')
      return session.goal
    }
    if (action === 'clear' || action === 'cancel') {
      session.goalContinuationAfterTurn = false
      await service.clear(session.sessionId, goalRef(session), {
        outcome: 'cancelled',
        reason: action === 'clear' ? 'user cleared the goal' : 'user cancelled',
      })
      await commitGoal(session)
      try { session.agent?.abort?.() } catch { void 0 }
      return null
    }
    if (action === 'revise') {
      const text = typeof objective === 'string' ? objective.trim() : ''
      if (!text) throw requestError('A revised goal requires a new objective.', 400, 'GOAL_OBJECTIVE_REQUIRED')
      await service.edit(session.sessionId, goalRef(session), { objective: text })
      await commitGoal(session)
      if (session.goal?.phase === 'active') {
        scheduleGoalContinuation(session, 'execution')
      }
      return session.goal
    }
    if (action === 'extend_resume') {
      const { goalId, expectedRevision } = options
      if (typeof goalId !== 'string' || !goalId || !Number.isSafeInteger(expectedRevision) || expectedRevision <= 0) {
        throw requestError('extend_resume requires goalId and a positive integer expectedRevision only.', 400, 'GOAL_ACTION_INVALID')
      }
      if (goal.id !== goalId || goal.revision !== expectedRevision) {
        throw requestError('The goal changed. Refresh before trying again.', 409, 'GOAL_REVISION_CONFLICT')
      }
      if (goal.roundsStarted < goal.maxRounds) {
        throw requestError('Goal budget is not exhausted. Use resume instead.', 409, 'GOAL_BUDGET_NOT_EXHAUSTED')
      }
      const extendBy = await resolveGoalMaxIterations()
      await service.edit(session.sessionId, { id: goal.id, revision: goal.revision }, { maxRounds: goal.maxRounds + extendBy })
      await service.resume(session.sessionId, goalRef(session))
      await commitGoal(session)
      scheduleGoalContinuation(session, 'execution')
      return session.goal
    }
    if (action === 'confirm' || action === 'accept') {
      throw requestError('This action is no longer supported by Goal v2.', 410, 'GOAL_ACTION_INVALID')
    }
    throw requestError(`Unsupported goal action: ${action}`, 400, 'GOAL_ACTION_INVALID')
  } catch (error) {
    if (error instanceof GoalError) {
      throw Object.assign(new Error(error.message), { statusCode: error.statusCode, errorCode: error.code })
    }
    throw error
  }
}

export async function beginGoalRun(session, _kind = 'execution') {
  if (!session?.goal) return null
  if (session.goalRun) return session.goalRun
  session.goalContinuationAfterTurn = false
  const service = serviceFor(session)
  const admittedFor = session.goal.id
  const admitted = await service.admitRound(session.sessionId, goalRef(session))
  syncGoal(session)
  if (!await persistGoal(session)) {
    throw requestError('Could not persist the goal round.', 500, 'GOAL_PERSIST_FAILED')
  }
  emitGoalUpdated(session)
  const goal = session.goal
  if (!goal || goal.id !== admittedFor) {
    return null
  }
  const run = {
    kind: 'execution',
    startedAt: Date.now(),
    goalId: goal.id,
    revision: goal.revision,
    round: admitted.round,
    messageStart: session.agent?.state?.messages?.length || 0,
  }
  session.goalRun = run
  service.setRuntime(session.sessionId, 'executing')
  syncGoal(session)
  return run
}

function canStartGoalRun(session) {
  if (agentSessions.get(session.sessionId) !== session) return false
  const goal = session.goal
  if (!goal || goal.phase !== 'active') return false
  if (serviceFor(session).getActivation(session.sessionId) !== 'armed') return false
  if (goal.roundsStarted >= goal.maxRounds) return false
  if (session.goalRun || session.goalContinuationPending) return false
  if (session.agent?.state?.isStreaming || session.abortPending) return false
  return true
}

async function startGoalRun(session) {
  if (!canStartGoalRun(session)) return false
  const abortGeneration = session.goalAbortGeneration || 0
  const run = await beginGoalRun(session, 'execution')
  if (!run) return false
  const goal = session.goal
  const round = goal.roundsStarted

  const previous = {
    name: session.activeCommandName,
    permissions: session.activeCommandPermissions,
    prompt: session.activeCommandPrompt,
  }
  session.activeCommandName = 'goal'
  session.activeCommandPermissions = null
  session.activeCommandPrompt = goalRoundPromptV2(goal, round)
  session.activeCommandToken = run

  const turnId = getGoalRunnerDeps().beginTurn(session.sessionId)
  logger.info(`Starting goal round ${round}/${goal.maxRounds} for session ${session.sessionId}`, {
    sessionId: session.sessionId,
    round,
  })

  let promptPromise = null
  try {
    await getGoalRunnerDeps().refreshRuntime(session)
    if (session.goalRun !== run
      || session.goal?.phase !== 'active'
      || (session.goalAbortGeneration || 0) !== abortGeneration) {
      if (session.goalRun === run) await finishGoalRun(session, { status: 'aborted' })
      return false
    }
    promptPromise = session.agent.prompt({
      role: 'user',
      content: `继续执行目标（第 ${round}/${goal.maxRounds} 轮）`,
      timestamp: Date.now(),
      metadata: { quickforgeGoalRun: 'execution', quickforgeGoalRound: round },
    })
    session.activePromptPromise = promptPromise
    await promptPromise
  } catch (error) {
    logger.error(`Goal round ${round} failed for session ${session.sessionId}:`, error, { sessionId: session.sessionId })
    await finishGoalRun(session, { status: 'error', error: error?.message || String(error) })
  } finally {
    if (session.activePromptPromise === promptPromise) session.activePromptPromise = null
    getGoalRunnerDeps().endTurn(session.sessionId, turnId)
    if (session.activeCommandToken === run) {
      session.activeCommandName = previous.name
      session.activeCommandPermissions = previous.permissions
      session.activeCommandPrompt = previous.prompt
      session.activeCommandToken = null
    }
  }
  return true
}

function scheduleGoalContinuation(session, _kind) {
  if (session.goalContinuationPending) return
  session.goalContinuationPending = true
  setImmediate(() => {
    void (async () => {
      try {
        const idle = await waitForGoalIdle(session)
        session.goalContinuationPending = false
        if (!idle) {
          logger.warn(`Goal continuation for session ${session.sessionId} could not reach idle; disarming`, { sessionId: session.sessionId })
          serviceFor(session).disarm(session.sessionId)
          syncGoal(session)
          emitGoalUpdated(session)
          return
        }
        if (!canStartGoalRun(session)) return
        await startGoalRun(session)
      } catch (error) {
        session.goalContinuationPending = false
        logger.error(`Failed to continue goal for session ${session.sessionId}:`, error, { sessionId: session.sessionId })
        serviceFor(session).disarm(session.sessionId)
        syncGoal(session)
        emitGoalUpdated(session)
      }
    })()
  })
}

export async function finishGoalRun(session, info = {}) {
  const run = session.goalRun
  if (!run) return
  session.goalRun = null

  const service = serviceFor(session)
  try {
    const goal = service.get(session.sessionId)
    if (!goal) return

    if (goal.phase === 'complete' || goal.phase === 'blocked') {
      recordDurableGoal(session)
      syncGoal(session)
      await commitGoal(session)
      return
    }

    const endStatus = info.status || 'idle'

    if (endStatus === 'aborted' || session.abortPending) {
      if (goal.phase === 'active') {
        await service.pause(session.sessionId, goalRef(session))
        if (isGoalSessionStopped(session)) return
      }
      syncGoal(session)
      await commitGoal(session)
      return
    }

    if (endStatus === 'error' || info.error) {
      serviceFor(session).disarm(session.sessionId)
      syncGoal(session)
      await commitGoal(session)
      return
    }

    syncGoal(session)
    await commitGoal(session)
    if (isGoalSessionStopped(session)) return
    if (goal.phase === 'active' && goal.roundsStarted < goal.maxRounds) {
      scheduleGoalContinuation(session, 'execution')
    } else if (goal.phase === 'active' && goal.roundsStarted >= goal.maxRounds) {
      await service.block(session.sessionId, goalRef(session), {
        code: 'round_limit',
        message: `Goal reached its configured limit of ${goal.maxRounds} rounds.`,
      })
      if (isGoalSessionStopped(session)) return
      syncGoal(session)
      await commitGoal(session)
    }
  } finally {
    if (!isGoalSessionStopped(session)) await getGoalRunnerDeps().refreshTools?.(session)
  }
}

export async function failGoalRunOnPersist(session) {
  const run = session.goalRun
  if (!run) return
  session.goalRun = null
  const service = serviceFor(session)
  try {
    const goal = service.get(session.sessionId)
    if (goal?.phase === 'active') {
      service.disarm(session.sessionId)
      syncGoal(session)
      emitGoalUpdated(session)
    }
  } finally {
    await getGoalRunnerDeps().refreshTools?.(session)
  }
}

/**
 * 在流式人类回合内由模型工具触发续跑时，延后到当前回合落库结束后再排入，
 * 避免在回合尚未结束时就启动 15 秒 idle 等待并误触发 disarm。
 */
function scheduleGoalContinuationAfterCurrentTurn(session, kind) {
  if (session.agent?.state?.isStreaming || session.activePromptPromise) {
    session.goalContinuationAfterTurn = true
    return
  }
  scheduleGoalContinuation(session, kind)
}

/**
 * 结算人类回合内挂起的延迟续跑：落库失败或回合出错时 disarm，被中止时 pause，
 * 正常结束且目标仍处于活跃 armed 状态时再排入下一轮。
 */
export async function settleDeferredGoalContinuation(session, info = {}) {
  if (!session?.goalContinuationAfterTurn) return
  session.goalContinuationAfterTurn = false
  if (isGoalSessionStopped(session) || agentSessions.get(session.sessionId) !== session) return

  const service = serviceFor(session)
  const goal = service.get(session.sessionId)
  if (!goal || goal.phase !== 'active') return

  if (info.persisted === false) {
    service.disarm(session.sessionId)
    syncGoal(session)
    emitGoalUpdated(session)
    return
  }

  const endStatus = info.status || 'idle'
  if (endStatus === 'aborted' || session.abortPending) {
    await service.pause(session.sessionId, goalRef(session))
    if (isGoalSessionStopped(session)) return
    syncGoal(session)
    await commitGoal(session)
    return
  }

  if (endStatus === 'error' || info.error) {
    service.disarm(session.sessionId)
    syncGoal(session)
    await commitGoal(session)
    return
  }

  if (service.getActivation(session.sessionId) !== 'armed') return
  if (goal.roundsStarted < goal.maxRounds) {
    scheduleGoalContinuation(session, 'execution')
  } else {
    await service.block(session.sessionId, goalRef(session), {
      code: 'round_limit',
      message: `Goal reached its configured limit of ${goal.maxRounds} rounds.`,
    })
    if (isGoalSessionStopped(session)) return
    syncGoal(session)
    await commitGoal(session)
  }
}

export function createGoalControlTools(session) {
  if (isGoalSessionStopped(session)) return []
  const requestAllowed = () => session?.modelAccessContext?.source !== 'shared'
  return createGoalTools({
    service: serviceFor(session),
    sessionId: session.sessionId,
    canCreate: () => requestAllowed() && hasDirectHumanTurn(session) && (!session.goal || session.goal.phase === 'complete'),
    canMutate: (action) => {
      if (!requestAllowed()) return false
      if (action === 'complete' || action === 'blocked') return hasDirectHumanTurn(session) || isGoalRoundTurn(session)
      return hasDirectHumanTurn(session)
    },
    onCreate: async () => {
      await commitGoal(session)
      scheduleGoalContinuationAfterCurrentTurn(session, 'execution')
    },
    onChanged: async (action, goal) => {
      await commitGoal(session)
      if (action === 'complete') {
        session.goalContinuationAfterTurn = false
        recordDurableGoal(session)
        return
      }
      if (action === 'pause' || action === 'blocked') {
        session.goalContinuationAfterTurn = false
        return
      }
      if (action === 'resume') {
        scheduleGoalContinuationAfterCurrentTurn(session, 'execution')
      } else if (action === 'edit' && goal?.phase === 'active') {
        scheduleGoalContinuationAfterCurrentTurn(session, 'execution')
      }
    },
  })
}

export function goalPlanningToolBlockReason(_session, _toolName, _args = {}) {
  return null
}

export function goalRunSettlementToolBlockReason(_session, _toolName) {
  return null
}

export async function notifyGoalAbort(session) {
  if (!session?.goal) return
  session.goalTerminationKind = 'abort'
  session.goalAbortGeneration = (session.goalAbortGeneration || 0) + 1
  if (session.goalRun) return
  session.goalContinuationPending = false
  session.goalContinuationAfterTurn = false
  if (session.goal.phase !== 'active') return
  await serviceFor(session).pause(session.sessionId, goalRef(session))
  syncGoal(session)
  await commitGoal(session)
}

export async function notifyGoalApprovalRequested(session) {
  if (!session?.goal) return
  serviceFor(session).setRuntime(session.sessionId, 'waiting_approval')
  syncGoal(session)
  emitGoalUpdated(session)
}

export async function notifyGoalApprovalOutcome(session, { outcome } = {}) {
  if (!session?.goal) return
  serviceFor(session).setRuntime(session.sessionId, outcome === 'rejected' ? 'idle' : 'executing')
  syncGoal(session)
  emitGoalUpdated(session)
}

export async function notifyGoalAskRequested(session) {
  if (!session?.goal) return
  serviceFor(session).setRuntime(session.sessionId, 'waiting_input')
  syncGoal(session)
  emitGoalUpdated(session)
}

export async function notifyGoalAskOutcome(session, { skipped = false } = {}) {
  if (!session?.goal) return
  serviceFor(session).setRuntime(session.sessionId, skipped ? 'idle' : 'executing')
  syncGoal(session)
  emitGoalUpdated(session)
}

export function stopGoalForSession(session) {
  if (!session?.sessionId) return
  const service = getCachedGoalService(session.sessionId)
  if (service) service.disarm(session.sessionId)
  session.goalRun = null
  session.goalContinuationPending = false
  session.goalContinuationAfterTurn = false
  markGoalSessionStopped(session)
  deleteCachedGoalService(session.sessionId)
}

export async function clearTerminalGoal(session) {
  const goal = session?.goal
  if (!goal || goal.phase !== 'complete') return false
  await serviceFor(session).clear(session.sessionId, goalRef(session), { outcome: 'completed', reason: '' })
  syncGoal(session)
  await commitGoal(session)
  return true
}

export function goalStatusText(session) {
  return goalCommandStatusText(session?.goal || null)
}
