import { logger } from '../utils/logger.mjs'
import { emitSessionEvent } from '../agent-session-events.mjs'
import { persistSession } from '../agent-persistence.mjs'
import { isGoalActiveStatus } from '../agent-goal-state.mjs'
import { createGoalService } from './service.mjs'
import { isGoalSessionStopped } from './waiters.mjs'

let runnerDeps = {
  beginTurn: () => null,
  endTurn: () => {},
  refreshTools: async () => {},
  refreshRuntime: async () => {},
  syncMessages: () => {},
}

export function configureGoalRunner(deps = {}) {
  runnerDeps = { ...runnerDeps, ...deps }
}

export function getGoalRunnerDeps() {
  return runnerDeps
}

const services = new Map()

/**
 * Return the per-session GoalService, lazily hydrating from persisted events
 * or a legacy goal snapshot on first access.
 */
export function serviceFor(session) {
  let service = services.get(session.sessionId)
  if (!service) {
    service = createGoalService()
    service.loadSession(session.sessionId, {
      events: Array.isArray(session.goalEvents) ? session.goalEvents : null,
      legacyGoal: session.goal || null,
    })
    services.set(session.sessionId, service)
  }
  return service
}

export function getCachedGoalService(sessionId) {
  return services.get(sessionId)
}

export function deleteCachedGoalService(sessionId) {
  services.delete(sessionId)
}

export function syncGoal(session) {
  const service = serviceFor(session)
  session.goal = service.get(session.sessionId)
  session.goalEvents = service.getEvents(session.sessionId)
  return session.goal
}

export function goalRef(session) {
  const goal = session?.goal
  return goal ? { id: goal.id, revision: goal.revision } : null
}

export function emitGoalUpdated(session) {
  emitSessionEvent(session, { type: 'goal_updated', sessionId: session.sessionId, goal: session.goal || null })
}

export async function persistGoal(session) {
  try {
    await persistSession(session)
    return true
  } catch (error) {
    logger.error(`Failed to persist goal state for session ${session.sessionId}:`, error, { sessionId: session.sessionId })
    return false
  }
}

/**
 * Sync projected goal state onto the session, persist it, broadcast updates,
 * and refresh tools whenever the active status transitions.
 */
export async function commitGoal(session) {
  const previousGoal = session.goal
  syncGoal(session)
  const persisted = await persistGoal(session)
  if (isGoalSessionStopped(session)) return persisted
  emitGoalUpdated(session)
  const wasActive = Boolean(previousGoal && isGoalActiveStatus(previousGoal.status))
  const isActive = Boolean(session.goal && isGoalActiveStatus(session.goal.status))
  if (wasActive !== isActive) {
    try {
      await runnerDeps.refreshTools?.(session)
    } catch (error) {
      logger.warn(`Failed to refresh tools after goal change for session ${session.sessionId}: ${error?.message || error}`)
    }
  }
  return persisted
}

export function isGoalModeAvailable(session, requestSource = null) {
  if (!session) return false
  if (session.projectContext?.project?.kind === 'bot' || String(session.sessionId || '').startsWith('bot-')) return false
  if (session.source && session.source !== 'scheduled') return false
  if (requestSource && requestSource !== 'scheduled') return false
  const boundSource = session.modelAccessContext?.source
  if (boundSource && boundSource !== 'scheduled' && boundSource !== 'shared') return false
  return true
}

export function sessionGoal(session) {
  return session?.goal || null
}

export function isGoalPlanning(_session) {
  return false
}

export function requestError(message, statusCode = 409, errorCode = 'GOAL_CONFLICT') {
  return Object.assign(new Error(message), { statusCode, errorCode })
}
