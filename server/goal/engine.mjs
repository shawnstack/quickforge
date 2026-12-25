import { isGoalActivePhase } from './state.mjs'
import * as v2 from './runner.mjs'

export function configureGoalRunner(deps = {}) {
  v2.configureGoalRunner(deps)
}

export function isGoalModeAvailable(session, requestSource = null) {
  return v2.isGoalModeAvailable(session, requestSource)
}

export function sessionGoal(session) {
  return session?.goal || null
}

export function activeGoalStatus(session) {
  const goal = sessionGoal(session)
  return goal && isGoalActivePhase(goal.phase) ? goal : null
}

export const isGoalPlanning = v2.isGoalPlanning
export const startGoalPlanning = v2.startGoalPlanning
export const handleGoalAction = v2.handleGoalAction
export const beginGoalRun = v2.beginGoalRun
export const finishGoalRun = v2.finishGoalRun
export const failGoalRunOnPersist = v2.failGoalRunOnPersist
export const settleDeferredGoalContinuation = v2.settleDeferredGoalContinuation
export const createGoalControlTools = v2.createGoalControlTools
export const notifyGoalAbort = v2.notifyGoalAbort
export const notifyGoalApprovalRequested = v2.notifyGoalApprovalRequested
export const notifyGoalApprovalOutcome = v2.notifyGoalApprovalOutcome
export const notifyGoalAskRequested = v2.notifyGoalAskRequested
export const notifyGoalAskOutcome = v2.notifyGoalAskOutcome
export const stopGoalForSession = v2.stopGoalForSession
export const clearTerminalGoal = v2.clearTerminalGoal
export const hasGoalCompletionWaiter = v2.hasGoalCompletionWaiter
export const waitForGoalCompletion = v2.waitForGoalCompletion
export const goalStatusText = v2.goalStatusText
export const isGoalAction = (value) => ['pause', 'resume', 'extend_resume', 'cancel', 'revise', 'clear'].includes(value)
