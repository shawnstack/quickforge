import { agentSessions } from './agent-session-store.mjs'
import { hasGoalCompletionWaiter } from './goal/engine.mjs'
import { listBackgroundCommandTasks } from './tools/index.mjs'
import { destroyAgent } from './agent-session-lifecycle.mjs'
import { logger } from './utils/logger.mjs'

const IDLE_TIMEOUT_MS = 10 * 60 * 1000

function isIdleRetainedSession(session) {
  return session?.idleRetention === 'always'
}

export function resetIdleTimer(session) {
  if (session.idleTimer) clearTimeout(session.idleTimer)
  session.idleTimer = null
  if (isIdleRetainedSession(session)) return

  session.idleTimer = setTimeout(() => {
    if (session.status === 'running' || hasGoalCompletionWaiter(session.sessionId)) {
      logger.info(`Session ${session.sessionId} idle timer fired but still running, resetting...`, { sessionId: session.sessionId, status: session.status })
      resetIdleTimer(session)
      return
    }
    if (listBackgroundCommandTasks(session.sessionId).length > 0) {
      logger.info(`Session ${session.sessionId} idle timer fired but background commands are still running, resetting...`, { sessionId: session.sessionId })
      resetIdleTimer(session)
      return
    }
    logger.info(`Session ${session.sessionId} idle timeout (${IDLE_TIMEOUT_MS / 1000}s), destroying...`, { sessionId: session.sessionId })
    destroyAgent(session.sessionId).catch((err) =>
      logger.error(`Failed to destroy idle agent ${session.sessionId}:`, err, { sessionId: session.sessionId }),
    )
  }, IDLE_TIMEOUT_MS)
}

/**
 * Reset the idle timer for a session (e.g. on SSE activity).
 * Returns true if the session was found.
 */
export function touchSession(sessionId) {
  const session = agentSessions.get(sessionId)
  if (session) {
    resetIdleTimer(session)
    return true
  }
  return false
}
