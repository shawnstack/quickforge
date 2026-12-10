import { agentEvents } from '../agent-session-events.mjs'
import { agentSessions } from '../agent-session-store.mjs'

export const GOAL_CONTINUATION_IDLE_WAIT_MS = 15_000
export const GOAL_CONTINUATION_POLL_MS = 200

const durableTerminalGoals = new WeakMap()
const stoppedGoalSessions = new WeakSet()
const goalCompletionWaiters = new Map()

/**
 * Snapshot a completed v2 goal and its messages so completion waiters
 * observe the durable terminal state even after later session cleanup.
 */
export function recordDurableGoal(session) {
  if (session.goal?.phase === 'complete') {
    durableTerminalGoals.set(session, { goal: session.goal, messages: [...(session.agent?.state?.messages || [])] })
  }
}

export function markGoalSessionStopped(session) {
  stoppedGoalSessions.add(session)
}

export function isGoalSessionStopped(session) {
  return stoppedGoalSessions.has(session)
}

/**
 * Wait until the session agent finishes streaming and has no pending abort,
 * bounded by GOAL_CONTINUATION_IDLE_WAIT_MS so stalled runs can be disarmed.
 */
export async function waitForGoalIdle(session) {
  const deadline = Date.now() + GOAL_CONTINUATION_IDLE_WAIT_MS
  for (;;) {
    if (!session.agent?.state?.isStreaming && !session.abortPending) {
      if (typeof session.agent?.waitForIdle === 'function') {
        try { await session.agent.waitForIdle() } catch { void 0 }
      }
      if (!session.agent?.state?.isStreaming && !session.abortPending) return true
    }
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, GOAL_CONTINUATION_POLL_MS).unref?.())
  }
}

export function hasGoalCompletionWaiter(sessionId) {
  return Boolean(goalCompletionWaiters.get(sessionId)?.size)
}

/**
 * Resolve once the target v2 goal reaches a durable terminal snapshot and
 * the underlying agent becomes idle; reject if the session is stopped or removed.
 */
export function waitForGoalCompletion(sessionId, goalId) {
  if (!goalId) return Promise.reject(new Error('No goal was created for this run.'))
  const session = agentSessions.get(sessionId)
  if (!session) return Promise.reject(new Error('Goal session was removed before completion.'))
  let waiters = goalCompletionWaiters.get(sessionId)
  if (!waiters) { waiters = new Set(); goalCompletionWaiters.set(sessionId, waiters) }
  return new Promise((resolve, reject) => {
    let checking = false
    let finished = false
    const cleanup = () => {
      finished = true
      agentEvents.removeListener('agent_event', onEvent)
      waiters.delete(dispose)
      if (!waiters.size) goalCompletionWaiters.delete(sessionId)
    }
    const dispose = () => {
      if (finished) return
      cleanup()
      void Promise.resolve().then(async () => {
        let idle = false
        while (!idle) idle = await waitForGoalIdle(session)
        reject(new Error('Goal session was removed before completion.'))
      })
    }
    waiters.add(dispose)
    const check = async () => {
      if (checking || finished) return
      if (agentSessions.get(sessionId) !== session || stoppedGoalSessions.has(session)) {
        dispose()
        return
      }
      const terminal = durableTerminalGoals.get(session)
      if (terminal?.goal.id !== goalId) {
        if (session.goal?.id !== goalId) dispose()
        return
      }
      checking = true
      try {
        while (!finished) {
          const idle = await waitForGoalIdle(session)
          if (finished) return
          if (agentSessions.get(sessionId) !== session || stoppedGoalSessions.has(session)) {
            dispose()
            return
          }
          if (idle && !session.goalRun && !session.activePromptPromise) {
            cleanup()
            resolve(terminal)
            return
          }
          await new Promise((done) => setTimeout(done, GOAL_CONTINUATION_POLL_MS).unref?.())
        }
      } catch (error) {
        cleanup()
        reject(error)
      }
    }
    const onEvent = (event) => {
      if (event.sessionId === sessionId) void check()
    }
    if (stoppedGoalSessions.has(session)) dispose()
    else {
      agentEvents.on('agent_event', onEvent)
      void check()
    }
  })
}
