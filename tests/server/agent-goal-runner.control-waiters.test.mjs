import { describe, expect, it } from 'vitest'
import {
  agentEvents,
  agentSessions,
  beginGoalRun,
  confirmedGoal,
  deferred,
  failGoalRunOnPersist,
  finishGoalRun,
  handleGoalAction,
  hasGoalCompletionWaiter,
  makeSession,
  mocks,
  notifyGoalAbort,
  notifyGoalApprovalOutcome,
  notifyGoalApprovalRequested,
  notifyGoalAskOutcome,
  notifyGoalAskRequested,
  planGoal,
  resetRunStats,
  setupGoalRunnerHooks,
  startedGoal,
  startGoalPlanning,
  stopGoalForSession,
  waitForGoalCompletion,
} from './helpers/agent-goal-runner-test-helpers.mjs'

describe('goal runner control flow, interrupts and waiters', () => {
  setupGoalRunnerHooks()

  it('rejects a completion wait for a missing session without registering listeners', async () => {
    const listeners = agentEvents.listenerCount('agent_event')
    await expect(waitForGoalCompletion('missing-session', 'missing-goal')).rejects.toThrow('removed')
    expect(hasGoalCompletionWaiter('missing-session')).toBe(false)
    expect(agentEvents.listenerCount('agent_event')).toBe(listeners)
  })

  it.each(['before', 'during'])('cleans up a waiter registered %s destruction but waits for underlying idle', async (timing) => {
    const session = makeSession()
    await startedGoal(session)
    const idle = deferred()
    session.agent.waitForIdle.mockImplementation(() => idle.promise)
    const listeners = agentEvents.listenerCount('agent_event')
    if (timing === 'during') stopGoalForSession(session)
    let settled = false
    const completion = waitForGoalCompletion(session.sessionId, session.goal.id).catch((error) => {
      settled = true
      return error
    })
    if (timing === 'before') {
      expect(agentEvents.listenerCount('agent_event')).toBe(listeners + 1)
      stopGoalForSession(session)
    }
    expect(agentSessions.get(session.sessionId)).toBe(session)
    expect(hasGoalCompletionWaiter(session.sessionId)).toBe(false)
    expect(agentEvents.listenerCount('agent_event')).toBe(listeners)
    await Promise.resolve()
    expect(settled).toBe(false)
    agentSessions.delete(session.sessionId)
    idle.resolve()
    expect(await completion).toEqual(expect.objectContaining({ message: expect.stringContaining('removed') }))
  })

  it('disposes a nonterminal waiter if its original session disappears on an event', async () => {
    const session = makeSession()
    await startedGoal(session)
    const listeners = agentEvents.listenerCount('agent_event')
    const completion = waitForGoalCompletion(session.sessionId, session.goal.id)
    const rejected = expect(completion).rejects.toThrow('removed')
    agentSessions.delete(session.sessionId)
    agentEvents.emit('agent_event', { sessionId: session.sessionId })
    await rejected
    expect(hasGoalCompletionWaiter(session.sessionId)).toBe(false)
    expect(agentEvents.listenerCount('agent_event')).toBe(listeners)
  })

  it('keeps terminal waiters and their transcript bound to the original goal', async () => {
    const session = makeSession()
    await startedGoal(session)
    const goalId = session.goal.id
    session.agent.state.messages.push({ role: 'assistant', content: 'original goal result' })
    const idle = deferred()
    session.agent.waitForIdle.mockImplementation(() => idle.promise)
    const listeners = agentEvents.listenerCount('agent_event')
    const completion = waitForGoalCompletion(session.sessionId, goalId)
    await handleGoalAction(session, 'cancel')
    agentEvents.emit('agent_event', { sessionId: session.sessionId })
    expect(await startGoalPlanning(session, 'Replacement goal')).toMatchObject({ errorCode: 'GOAL_ACTIVE' })
    session.agent.state.messages.push({ role: 'user', content: 'later unrelated message' })
    idle.resolve()
    const result = await completion
    expect(result.goal).toMatchObject({ id: goalId, status: 'cancelled' })
    expect(result.messages).toEqual([{ role: 'assistant', content: 'original goal result' }])
    expect(hasGoalCompletionWaiter(session.sessionId)).toBe(false)
    expect(agentEvents.listenerCount('agent_event')).toBe(listeners)
    expect(await startGoalPlanning(session, 'Replacement goal')).not.toHaveProperty('error')
    expect(session.goal.id).not.toBe(goalId)
  })

  it('pauses a running goal as pausing until the run really settles', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.state.isStreaming = true
    beginGoalRun(session, 'execution')

    const paused = await handleGoalAction(session, 'pause')
    expect(paused.status).toBe('pausing')

    session.agent.state.isStreaming = false
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('paused')
    expect(session.goalRun).toBeNull()
  })

  it('turns a user abort into paused instead of continuing', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')

    await notifyGoalAbort(session)
    expect(session.goal.status).toBe('pausing')
    await finishGoalRun(session, { status: 'aborted' })
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'user_aborted' })
  })

  it('stops a pending continuation when the user aborts while the final persist is in flight', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.prompt.mockClear()
    resetRunStats(session)
    beginGoalRun(session, 'execution')
    session.agent.state.isStreaming = false

    const persistGate = deferred()
    mocks.persistSession.mockReturnValueOnce(persistGate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    expect(session.goalRun).toBeNull()
    expect(session.goalRunSettling).toBe(true)

    await notifyGoalAbort(session)
    expect(session.goalAbortGeneration).toBe(1)

    persistGate.resolve({ id: 'persisted' })
    await finishing

    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'user_aborted' })
    expect(session.goalRunSettling).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('refuses to resume while abortPending or a tool call is pending', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    await handleGoalAction(session, 'pause').catch(() => {})
    session.goal = { ...session.goal, status: 'paused' }
    session.abortPending = true
    await expect(handleGoalAction(session, 'resume')).rejects.toMatchObject({ statusCode: 409, errorCode: 'GOAL_SESSION_BUSY' })
    session.abortPending = false
    session.agent.state.isStreaming = true
    await expect(handleGoalAction(session, 'resume')).rejects.toMatchObject({ errorCode: 'GOAL_SESSION_BUSY' })
  })

  it('stops after repeated runs without progress', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.goalContinuationPending = true
    resetRunStats(session)
    beginGoalRun(session, 'execution')
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('running')
    beginGoalRun(session, 'execution')
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'no_progress' })
  })

  it('pauses when a tool approval is rejected or times out', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    await notifyGoalApprovalRequested(session)
    expect(session.goal.status).toBe('awaiting_approval')
    await notifyGoalApprovalOutcome(session, { outcome: 'rejected' })
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'approval_rejected' })
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('paused')

    const second = makeSession({ sessionId: 'goal-session-approval', scope: 'project', projectId: 'approval-project' })
    await confirmedGoal(second)
    beginGoalRun(second, 'execution')
    await notifyGoalApprovalRequested(second)
    await notifyGoalApprovalOutcome(second, { outcome: 'timeout' })
    expect(second.goal).toMatchObject({ status: 'paused', blocker: 'approval_timeout' })
  })

  it('pauses when the user skips an ask', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    await notifyGoalAskRequested(session)
    expect(session.goal.status).toBe('awaiting_input')
    await notifyGoalAskOutcome(session, { skipped: true })
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'ask_skipped' })
  })

  it('records ask_timeout when an ask times out and ignores aborted outcomes for run-end settlement', async () => {
    const timedOut = makeSession()
    await confirmedGoal(timedOut)
    beginGoalRun(timedOut, 'execution')
    await notifyGoalAskRequested(timedOut)
    await notifyGoalAskOutcome(timedOut, { skipped: true, reason: 'timeout' })
    expect(timedOut.goal).toMatchObject({ status: 'paused', blocker: 'ask_timeout' })

    const aborted = makeSession()
    await confirmedGoal(aborted)
    beginGoalRun(aborted, 'execution')
    await notifyGoalAskRequested(aborted)
    await notifyGoalAskOutcome(aborted, { skipped: true, reason: 'aborted' })
    expect(aborted.goal.status).toBe('awaiting_input')
    expect(aborted.goal.blocker).toBeUndefined()
  })

  it('fails closed when the final persist did not succeed', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.prompt.mockClear()
    beginGoalRun(session, 'execution')

    mocks.persistSession.mockResolvedValue(null)
    await failGoalRunOnPersist(session)
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'persist_failed' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('keeps the run and goal alive when cancel cannot persist', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    const run = session.goalRun
    mocks.persistSession.mockResolvedValue(null)
    await expect(handleGoalAction(session, 'cancel')).rejects.toMatchObject({ errorCode: 'SESSION_PERSIST_FAILED' })
    expect(session.goal.status).toBe('running')
    expect(session.goalRun).toBe(run)
    expect(run.watchdog).toBeNull()
    expect(session.goalContinuationPending).toBe(false)
    expect(session.goalTerminationKind).toBeNull()
    expect(session.goalAbortGeneration).toBe(0)
  })

  it('lets cancel win over a settlement whose final persist is still in flight', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.prompt.mockClear()
    resetRunStats(session)
    beginGoalRun(session, 'execution')
    session.agent.state.isStreaming = false

    const finishGate = deferred()
    mocks.persistSession.mockReturnValueOnce(finishGate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    expect(session.goalRun).toBeNull()
    expect(session.goalRunSettling).toBe(true)

    const cancelGate = deferred()
    mocks.persistSession.mockReturnValueOnce(cancelGate.promise)
    const cancelling = handleGoalAction(session, 'cancel')
    expect(session.goal.status).toBe('cancelled')
    expect(session.goalTerminationKind).toBe('cancel')

    finishGate.resolve({ id: 'persisted' })
    await finishing
    expect(session.goal.status).toBe('cancelled')

    cancelGate.resolve({ id: 'persisted' })
    await cancelling

    expect(session.goal.status).toBe('cancelled')
    expect(session.goalRunSettling).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('keeps a cancelled goal terminal when an abort races the cancel persist', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    session.agent.state.isStreaming = false

    const cancelGate = deferred()
    mocks.persistSession.mockReturnValueOnce(cancelGate.promise)
    const cancelling = handleGoalAction(session, 'cancel')
    expect(session.goal.status).toBe('cancelled')

    await notifyGoalAbort(session)
    expect(session.goal.status).toBe('cancelled')
    expect(session.goalTerminationKind).toBe('cancel')

    cancelGate.resolve({ id: 'persisted' })
    await cancelling
    expect(session.goal).toMatchObject({ status: 'cancelled' })
    expect(session.goal.blocker).toBeUndefined()
    expect(session.goalRun).toBeNull()
  })

  it('records user_aborted when an abort lands during the error settlement persist', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.prompt.mockClear()
    resetRunStats(session)
    beginGoalRun(session, 'execution')
    session.agent.state.isStreaming = false

    const finishGate = deferred()
    mocks.persistSession.mockReturnValueOnce(finishGate.promise)
    const finishing = finishGoalRun(session, { status: 'error', error: 'boom' })
    expect(session.goalRunSettling).toBe(true)

    await notifyGoalAbort(session)
    expect(session.goalTerminationKind).toBe('abort')
    expect(session.goalAbortGeneration).toBe(1)

    finishGate.resolve({ id: 'persisted' })
    await finishing
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'user_aborted' })
    expect(session.goalRunSettling).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('settles an aborted run with user_aborted even when the run ended in error', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    resetRunStats(session)
    beginGoalRun(session, 'execution')
    session.agent.state.isStreaming = false

    await notifyGoalAbort(session)
    expect(session.goal.status).toBe('pausing')
    await finishGoalRun(session, { status: 'error', error: 'boom' })
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'user_aborted' })
  })

  it('aborts a confirmed goal during the continuation window before any run starts', async () => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session)
    session.agent.prompt.mockClear()
    await handleGoalAction(session, 'confirm')
    expect(session.goalContinuationPending).toBe(true)
    expect(session.goalRun).toBeNull()

    await notifyGoalAbort(session)
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'user_aborted' })
    expect(session.goalContinuationPending).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })
})
