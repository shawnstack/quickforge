import { describe, expect, it, vi } from 'vitest'
import {
  beginGoalRun,
  confirmedGoal,
  deferred,
  extendGoal,
  failGoalRunOnPersist,
  finishGoalRun,
  goalState,
  handleGoalAction,
  makeSession,
  mocks,
  notifyGoalAbort,
  planGoal,
  resetRunStats,
  setupGoalRunnerHooks,
  startedGoal,
} from './helpers/agent-goal-runner-test-helpers.mjs'

describe('goal runner budgets, extensions and resume', () => {
  setupGoalRunnerHooks()

  it('resumes a legacy duration-only pause without resetting usage or adding iterations', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.goal.status = 'paused'
    session.goal.blocker = 'duration_budget'
    session.goal.budget.maxActiveDurationMs = 1000
    session.goal.usage.activeDurationMs = 2000
    const iterations = session.goal.usage.iterations
    const resumed = await handleGoalAction(session, 'resume')
    expect(resumed).toMatchObject({ status: 'running', budget: { maxIterations: 20, maxActiveDurationMs: null }, usage: { iterations, activeDurationMs: 2000 } })
    expect(resumed.blocker).toBeFalsy()
    await handleGoalAction(session, 'cancel')
  })

  it.each(['duration', 'iterations', 'both'])('extends only exhausted limits (%s), preserving progress and usage', async (dimension) => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session)
    session.goal.status = 'paused'
    session.goal.planConfirmed = true
    session.goal.budget.maxActiveDurationMs = 7200000
    session.goal.usage = { iterations: dimension === 'duration' ? 2 : 20, activeDurationMs: dimension === 'iterations' ? 100 : 7200000 }
    session.goal.evidence = [{ id: 'e1', description: 'Saved result' }]
    const previous = structuredClone(session.goal)
    const next = await extendGoal(session)
    expect(next).toMatchObject({ id: previous.id, criteria: previous.criteria, evidence: previous.evidence, summary: previous.summary, scope: previous.scope, usage: previous.usage, status: 'running' })
    expect(next.revision).toBe(previous.revision + 1)
    expect(next.budget).toEqual({ maxIterations: dimension === 'duration' ? 20 : 40, maxActiveDurationMs: null })
    await handleGoalAction(session, 'cancel')
  })

  it('builds the new-goal budget and each extension tranche from the configured settings', async () => {
    const session = makeSession()
    mocks.resolveGoalMaxIterations
      .mockImplementationOnce(async () => 5)
      .mockImplementationOnce(async () => 5)
    await startedGoal(session)
    expect(session.goal.budget).toEqual({ maxIterations: 5, maxActiveDurationMs: null })
    session.goal.status = 'paused'
    session.goal.usage.iterations = 5
    const next = await extendGoal(session)
    expect(next.budget).toEqual({ maxIterations: 10, maxActiveDurationMs: null })
    expect(next.status).toBe('planning')
    await handleGoalAction(session, 'cancel')
  })

  it.each(['pendingApproval', 'pendingAsk', 'pendingTools'])('rejects extension with %s', async (pending) => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'paused'
    session.goal.usage.iterations = 20
    mocks[pending].mockReturnValue(pending === 'pendingTools' ? [{}] : {})
    await expect(extendGoal(session)).rejects.toMatchObject({ errorCode: 'GOAL_SESSION_BUSY' })
    expect(session.goal.budget.maxIterations).toBe(20)
  })

  it('keeps cancellation when extension persistence fails concurrently', async () => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'paused'
    session.goal.usage.iterations = 20
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const extension = extendGoal(session)
    const assertion = expect(extension).rejects.toMatchObject({ errorCode: 'SESSION_PERSIST_FAILED' })
    await vi.waitFor(() => expect(session.goal.status).toBe('planning'))
    await handleGoalAction(session, 'cancel')
    gate.resolve(null)
    await assertion
    expect(session.goal.status).toBe('cancelled')
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('charges planning duration even when final persistence fails', async () => {
    const session = makeSession()
    await startedGoal(session)
    const run = beginGoalRun(session, 'planning')
    run.startedAt -= 1500
    await failGoalRunOnPersist(session)
    expect(session.goal.usage.iterations).toBe(0)
    expect(session.goal.usage.activeDurationMs).toBeGreaterThanOrEqual(1500)
    expect(session.goal.status).toBe('paused')
  })

  it('serializes duplicate revision requests and never adds twice', async () => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'blocked'
    session.goal.budget.maxActiveDurationMs = 7200000
    session.goal.usage.activeDurationMs = 7200000
    const expectedRevision = session.goal.revision
    const results = await Promise.allSettled([extendGoal(session, { expectedRevision }), extendGoal(session, { expectedRevision })])
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    expect(results[1].reason.errorCode).toBe('GOAL_REVISION_CONFLICT')
    expect(session.goal.status).toBe('planning')
    expect(session.goal.budget.maxActiveDurationMs).toBeNull()
    await handleGoalAction(session, 'cancel')
    await expect(extendGoal(session, { expectedRevision })).rejects.toMatchObject({ errorCode: 'GOAL_REVISION_CONFLICT' })
  })

  it('rolls back the budget and state when extension persist fails and never starts', async () => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'paused'
    session.goal.usage.iterations = 20
    const previous = structuredClone(session.goal)
    mocks.persistSession.mockResolvedValueOnce(null)
    await expect(extendGoal(session)).rejects.toMatchObject({ errorCode: 'SESSION_PERSIST_FAILED' })
    expect(session.goal).toEqual(previous)
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it.each(['streaming', 'abortPending', 'goalRunSettling', 'goalContinuationPending', 'activePromptPromise', 'goalRun'])('rejects extension while busy: %s', async (busy) => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'paused'
    session.goal.usage.iterations = 8
    if (busy === 'streaming') session.agent.state.isStreaming = true
    else session[busy] = true
    await expect(extendGoal(session)).rejects.toMatchObject({ errorCode: 'GOAL_SESSION_BUSY' })
    session[busy] = null
  })

  it.each(['completed', 'failed', 'cancelled', 'running'])('rejects extension from %s', async (status) => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = status
    session.goal.usage.iterations = 8
    await expect(extendGoal(session)).rejects.toMatchObject({ errorCode: 'GOAL_ACTION_INVALID' })
  })

  it('rejects non-exhausted extension, invalid CAS and arbitrary budgets', async () => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'paused'
    await expect(extendGoal(session)).rejects.toMatchObject({ errorCode: 'GOAL_BUDGET_NOT_EXHAUSTED' })
    for (const expectedRevision of [0, -1, 1.5, '1', null]) {
      await expect(extendGoal(session, { expectedRevision })).rejects.toMatchObject({ statusCode: 400 })
    }
    await expect(extendGoal(session, { budget: { maxIterations: 100 } })).rejects.toMatchObject({ statusCode: 400 })
    await expect(extendGoal(session, { goalId: 'other' })).rejects.toMatchObject({ errorCode: 'GOAL_REVISION_CONFLICT' })
  })

  it('starts execution only after the extension is durable, retaining consumed rounds', async () => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session)
    session.goal.status = 'needs_review'
    session.goal.planConfirmed = true
    session.goal.usage = { iterations: 20, activeDurationMs: 1200 }
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const extension = extendGoal(session)
    await vi.waitFor(() => expect(session.goal.budget.maxIterations).toBe(40))
    expect(session.agent.prompt).not.toHaveBeenCalled()
    gate.resolve({ id: 'persisted' })
    await extension
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalledTimes(1))
    expect(session.goal.usage).toEqual({ iterations: 21, activeDurationMs: 1200 })
    expect(session.goalRun.kind).toBe('execution')
    await handleGoalAction(session, 'cancel')
  })

  it('charges initial successful planning and preserves its usage through manual revise', async () => {
    const session = makeSession()
    await startedGoal(session)
    const run = beginGoalRun(session, 'planning')
    run.startedAt -= 1200
    await planGoal(session)
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('running')
    expect(session.goal.usage.iterations).toBe(0)
    expect(session.goal.usage.activeDurationMs).toBeGreaterThanOrEqual(1200)
    const usage = { ...session.goal.usage }
    await handleGoalAction(session, 'pause')
    await handleGoalAction(session, 'revise', 'Revised objective')
    expect(session.goal.usage).toEqual(usage)
    await handleGoalAction(session, 'cancel')
  })

  it('counts failed planning time and stops before retry at exhausted duration', async () => {
    const session = makeSession()
    await startedGoal(session)
    const run = beginGoalRun(session, 'planning')
    run.startedAt -= 7200000
    await finishGoalRun(session, { status: 'error' })
    expect(session.goal).toMatchObject({ status: 'planning', usage: { iterations: 0 }, budget: { maxActiveDurationMs: null } })
    expect(session.goal.usage.activeDurationMs).toBeGreaterThanOrEqual(7200000)
    expect(session.goalContinuationPending).toBe(true)
    await handleGoalAction(session, 'cancel')
  })

  it('allows the twentieth execution but never starts a twenty-first after error', async () => {
    const session = makeSession()
    await startedGoal(session)
    session.goal.status = 'running'
    session.goal.usage.iterations = 19
    expect(beginGoalRun(session)).toBeTruthy()
    expect(session.goal.usage.iterations).toBe(20)
    await finishGoalRun(session, { status: 'error' })
    expect(session.goal.blocker).toBe('iteration_budget')
    expect(session.goalContinuationPending).toBe(false)
    expect(() => beginGoalRun(session)).toThrow('budget exhausted')
    expect(session.goalRun).toBeNull()
  })

  it('gates zero-duration begin, confirm and revise without resetting usage', async () => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session)
    session.goal.budget.maxActiveDurationMs = 0
    const usage = structuredClone(session.goal.usage)
    expect(() => beginGoalRun(session, 'planning')).toThrow('budget exhausted')
    await handleGoalAction(session, 'revise', 'New objective')
    expect(session.goal.budget.maxActiveDurationMs).toBeNull()
    expect(session.goal.usage).toEqual(usage)
    await handleGoalAction(session, 'cancel')
  })

  it('stops on budget exhaustion instead of continuing forever', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.goal = { ...session.goal, usage: { iterations: 19, activeDurationMs: 0 } }
    session.goalContinuationPending = true
    resetRunStats(session)
    beginGoalRun(session, 'execution')
    expect(session.goal.usage.iterations).toBe(20)
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'iteration_budget' })
  })

  it('adds only one budget tranche and remains durably paused if usage still exhausts it', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    await handleGoalAction(session, 'pause')
    session.agent.prompt.mockClear()
    session.goal.usage = { iterations: 60, activeDurationMs: 54_000_000 }
    const usage = { ...session.goal.usage }
    const extend = () => handleGoalAction(session, 'extend_resume', undefined, null, {
      goalId: session.goal.id, expectedRevision: session.goal.revision,
    })
    await extend()
    expect(session.goal).toMatchObject({ status: 'paused', budget: { maxIterations: 40, maxActiveDurationMs: null }, usage })
    expect(session.goal.blocker).toContain('budget')
    expect(session.goal.blockerHint).toContain('extend_resume')
    expect(session.goalContinuationPending).toBe(false)
    expect(mocks.persistSession).toHaveBeenLastCalledWith(session)
    await extend()
    expect(session.goal).toMatchObject({ status: 'paused', budget: { maxIterations: 60, maxActiveDurationMs: null }, usage })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('preserves unconfirmed planning across budget settlement, restore and extension', async () => {
    const { normalizeGoalState, goalAfterRestore } = goalState
    const session = makeSession()
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    await planGoal(session)
    session.goal.budget.maxActiveDurationMs = 7200000
    session.goalRun.startedAt = Date.now() - 7200000
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal).toMatchObject({ status: 'paused', planConfirmed: false })
    const criteria = session.goal.criteria
    session.goal = goalAfterRestore(normalizeGoalState(JSON.parse(JSON.stringify(session.goal))))
    await handleGoalAction(session, 'extend_resume', undefined, null, {
      goalId: session.goal.id, expectedRevision: session.goal.revision,
    })
    expect(session.goal).toMatchObject({ status: 'running', planConfirmed: true, criteria, budget: { maxActiveDurationMs: null } })
    expect(session.goalContinuationPending).toBe(true)
    expect(session.agent.prompt).not.toHaveBeenCalled()
    expect(session.goal).toMatchObject({ status: 'running', planConfirmed: true })
    await notifyGoalAbort(session)
  })

  it('resume requires confirmation for an interrupted revised plan despite historical execution', async () => {
    const { resetGoalPlan, applyGoalPlan, normalizeGoalState, goalAfterRestore } = goalState
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.prompt.mockClear()
    const revised = resetGoalPlan(session.goal, 'New objective')
    session.goal = applyGoalPlan(revised, { criteria: [{ description: 'New check' }], summary: 'New plan' })
    session.goal.status = 'paused'
    session.goal = goalAfterRestore(normalizeGoalState(JSON.parse(JSON.stringify(session.goal))))
    expect(session.goal.usage.iterations).toBeGreaterThan(0)
    await handleGoalAction(session, 'resume')
    expect(session.goal).toMatchObject({ status: 'running', planConfirmed: true, summary: 'New plan' })
    expect(session.goalContinuationPending).toBe(true)
    expect(session.agent.prompt).not.toHaveBeenCalled()
    await handleGoalAction(session, 'cancel')
  })

  it('safely requests confirmation for legacy paused plans with no execution history', async () => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session)
    delete session.goal.planConfirmed
    session.goal.status = 'paused'
    await handleGoalAction(session, 'resume')
    expect(session.goal.status).toBe('running')
    expect(session.goalContinuationPending).toBe(true)
    await handleGoalAction(session, 'cancel')
  })

  it('refuses to resume a budget-exhausted goal and points at extend_resume', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    await handleGoalAction(session, 'pause')
    session.goal = { ...session.goal, usage: { iterations: 20, activeDurationMs: 0 } }
    await expect(handleGoalAction(session, 'resume')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'GOAL_BUDGET_EXHAUSTED',
      message: expect.stringContaining('Use extend_resume'),
    })
    expect(session.goal.usage.iterations).toBe(20)
  })
})
