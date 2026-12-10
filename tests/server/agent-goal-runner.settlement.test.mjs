import { describe, expect, it, vi } from 'vitest'
import {
  beginGoalRun,
  configureGoalRunner,
  confirmedGoal,
  createGoalReportTool,
  deferred,
  failGoalRunOnPersist,
  finishGoalRun,
  goalRunSettlementToolBlockReason,
  handleGoalAction,
  makeSession,
  mocks,
  notifyGoalAbort,
  planGoal,
  reportedRun,
  setupGoalRunnerHooks,
  startedGoal,
  trustTool,
} from './helpers/agent-goal-runner-test-helpers.mjs'

describe('goal runner completion and settlement', () => {
  setupGoalRunnerHooks()

  it.each(['planning', 'completed'].flatMap((kind) =>
    ['append', 'array', 'item', 'clear'].map((mutation) => [kind, mutation]),
  ))('does not overwrite live messages after %s settlement sees %s mutation', async (kind, mutation) => {
    const session = kind === 'completed' ? await reportedRun() : makeSession()
    if (kind === 'planning') {
      await startedGoal(session)
      beginGoalRun(session, 'planning')
      session.agent.state.messages.push({ role: 'assistant', content: 'plan result' })
      await planGoal(session)
    }
    const prompts = session.agent.prompt.mock.calls.length
    const gate = deferred()
    mocks.persistSession.mockClear()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    await Promise.resolve()
    const staged = mocks.persistSession.mock.lastCall[1]
    expect(staged.canPersist()).toBe(true)
    if (mutation === 'append') session.agent.state.messages.push({ role: 'user', content: 'unexpected append' })
    if (mutation === 'array') session.agent.state.messages = [...session.agent.state.messages]
    if (mutation === 'item') session.agent.state.messages[0] = { role: 'user', content: 'replacement history' }
    if (mutation === 'clear') session.agent.state.messages = []
    const live = session.agent.state.messages
    const contents = live.map((message) => message.content)
    const allowed = staged.canPersist()
    gate.resolve({ id: 'saved' })
    await finishing
    expect(allowed).toBe(false)
    expect(session.agent.state.messages).toBe(live)
    expect(live.map((message) => message.content)).toEqual(contents)
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'persist_failed' })
    expect(mocks.persistSession).toHaveBeenCalledTimes(2)
    expect(mocks.persistSession.mock.lastCall[1]).toMatchObject({ forceMessagesReplace: true })
    expect(mocks.persistSession.mock.lastCall[1]?.messages).toBeUndefined()
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).toHaveBeenCalledTimes(prompts)
  })

  it.each(['planning', 'completed'].flatMap((kind) =>
    ['cancel', 'abort'].map((intent) => [kind, intent]),
  ))('keeps %s settlement termination %s ahead of a message conflict', async (kind, intent) => {
    const session = kind === 'completed' ? await reportedRun() : makeSession()
    if (kind === 'planning') {
      await startedGoal(session)
      beginGoalRun(session, 'planning')
      session.agent.state.messages.push({ role: 'assistant', content: 'plan result' })
      await planGoal(session)
    }
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    session.agent.state.messages.push({ role: 'user', content: 'new live message' })
    const live = session.agent.state.messages
    if (intent === 'cancel') await handleGoalAction(session, 'cancel')
    else await notifyGoalAbort(session)
    gate.resolve({ id: 'saved' })
    await finishing
    expect(session.agent.state.messages).toBe(live)
    expect(live.at(-1).content).toBe('new live message')
    expect(session.goal.status).toBe(intent === 'cancel' ? 'cancelled' : 'paused')
    if (intent === 'abort') expect(session.goal.blocker).toBe('user_aborted')
    expect(session.goalContinuationPending).toBe(false)
  })

  it('still synchronizes durable completion when refreshing tools fails', async () => {
    const session = await reportedRun()
    const syncMessages = vi.fn()
    configureGoalRunner({ syncMessages })
    mocks.refreshTools.mockRejectedValueOnce(new Error('refresh failed'))
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('completed')
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration).toMatchObject({ kind: 'execution', outcome: 'completed' })
    expect(syncMessages).toHaveBeenCalledWith(session)
    expect(mocks.emitSessionEvent).toHaveBeenCalledWith(session, expect.objectContaining({ type: 'goal_updated', goal: session.goal }))
  })

  it.each(['error', 'aborted'])('never completes a reported run ending %s', async (status) => {
    const session = await reportedRun()
    session.goalContinuationPending = true
    await finishGoalRun(session, { status })
    expect(session.goal.status).not.toBe('completed')
    expect(session.agent.state.messages[0].details).toBeUndefined()
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration.outcome).toBe(status === 'error' ? 'error' : 'paused')
  })

  it('keeps completion private until durable and synchronizes its message marker', async () => {
    const session = await reportedRun()
    const syncMessages = vi.fn()
    configureGoalRunner({ syncMessages })
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(async (_session, options) => {
      expect(options.goal.status).toBe('completed')
      expect(options.messages[2].details.quickforgeGoalIteration.outcome).toBe('completed')
      return gate.promise
    })
    const finishing = finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('verifying')
    expect(session.agent.state.messages[2].details).toBeUndefined()
    gate.resolve({ id: 'persisted' })
    await finishing
    expect(session.goal.status).toBe('completed')
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration).toMatchObject({ goalId: session.goal.id, iteration: 2, outcome: 'completed' })
    expect(syncMessages).toHaveBeenCalledWith(session)
  })

  it.each(['abort', 'cancel', 'persist_failure'])('fails closed when %s arrives during completion persistence', async (intent) => {
    const session = await reportedRun()
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    if (intent === 'abort') await notifyGoalAbort(session)
    if (intent === 'cancel') await handleGoalAction(session, 'cancel')
    gate.resolve(intent === 'persist_failure' ? null : { id: 'persisted' })
    await finishing
    expect(session.goal.status).toBe(intent === 'cancel' ? 'cancelled' : 'paused')
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration.outcome).not.toBe('completed')
    expect(session.goalContinuationPending).toBe(false)
  })

  it('completes verified success on the final admitted iteration', async () => {
    const session = await reportedRun()
    session.goal.usage.iterations = session.goal.budget.maxIterations
    session.goalRun.iteration = session.goal.budget.maxIterations
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('completed')
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration).toMatchObject({ iteration: 20, outcome: 'completed' })
  })

  it.each(['error', 'aborted', 'duration', 'both', 'unfinished'])('does not complete the last iteration when %s', async (ending) => {
    const session = await reportedRun()
    session.goal.usage.iterations = session.goal.budget.maxIterations
    if (ending === 'duration' || ending === 'both') {
      session.goal.budget.maxActiveDurationMs = 7200000
      session.goal.usage.activeDurationMs = 7200000
    }
    if (ending === 'duration') session.goal.usage.iterations = 2
    if (ending === 'unfinished') session.goalRun.pendingDisposition = null
    await finishGoalRun(session, { status: ending === 'error' || ending === 'aborted' ? ending : 'idle' })
    expect(session.goal.status).toBe('paused')
    expect(session.goal.blocker).toBe(ending === 'aborted' ? 'user_aborted' : ending === 'duration' || ending === 'both' ? 'duration_budget' : 'iteration_budget')
    expect(session.goalContinuationPending).toBe(false)
  })

  it('anchors user-only rounds locally and leaves previous assistants untouched', async () => {
    const session = await reportedRun()
    session.agent.state.messages.pop()
    await finishGoalRun(session, { status: 'idle' })
    expect(session.agent.state.messages[0].details).toBeUndefined()
    expect(session.agent.state.messages[1].details.quickforgeGoalIteration.outcome).toBe('completed')
  })

  it('pauses with a marker when the initial run persist fails', async () => {
    const session = await reportedRun()
    await failGoalRunOnPersist(session)
    expect(session.goal).toMatchObject({ status: 'paused', blocker: 'persist_failed' })
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration.outcome).toBe('paused')
  })

  it('does not complete without an active run', async () => {
    const session = await reportedRun()
    clearTimeout(session.goalRun.watchdog)
    session.goalRun = null
    const result = await createGoalReportTool(session).execute('complete', { action: 'complete' })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('active run')
    expect(result.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_NO_RUN' })
  })

  it('defers automatic completion until the run truly finished and blocks further writes', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    trustTool(session, 'tool-1')
    const result = await createGoalReportTool(session).execute('call-1', {
      action: 'complete',
      summary: 'done',
      evidence: [{ id: 'e1', description: 'tests', toolCallId: 'tool-1' }],
      criterionUpdates: [{ id: 'c1', status: 'passed', evidenceIds: ['e1'] }],
    })
    expect(result.content[0].text).toContain('ends normally')
    expect(session.goal.status).toBe('verifying')
    expect(session.goal.status).not.toBe('needs_review')
    expect(goalRunSettlementToolBlockReason(session, 'write_file')).toContain('not allowed')
    expect(goalRunSettlementToolBlockReason(session, 'goal_report')).toContain('not allowed')
    expect(goalRunSettlementToolBlockReason(session, 'read_file')).toBeNull()
    const reported = await createGoalReportTool(session).execute('call-2', { action: 'progress', summary: 'more' })
    expect(reported.isError).toBe(true)
    expect(reported.content[0].text).toContain('already reported')
    expect(reported.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_ALREADY_REPORTED' })
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('completed')
  })
})
