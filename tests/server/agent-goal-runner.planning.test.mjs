import { describe, expect, it, vi } from 'vitest'
import {
  beginGoalRun,
  configureGoalRunner,
  confirmedGoal,
  createGoalReportTool,
  deferred,
  failGoalRunOnPersist,
  finishGoalRun,
  goalPlanningToolBlockReason,
  handleGoalAction,
  makeSession,
  mocks,
  notifyGoalAbort,
  notifyGoalAskOutcome,
  notifyGoalAskRequested,
  planGoal,
  setupGoalRunnerHooks,
  startedGoal,
  toolResult,
  trustTool,
} from './helpers/agent-goal-runner-test-helpers.mjs'

describe('goal runner planning and plan lifecycle', () => {
  setupGoalRunnerHooks()

  it('auto-starts a persisted normal plan, staying read-only through the planning turn without a duration watchdog', async () => {
    const session = makeSession()
    await startedGoal(session)
    const run = beginGoalRun(session, 'planning')
    expect(run.watchdog).toBeNull()
    run.startedAt -= 9_000_000
    await planGoal(session)
    expect(goalPlanningToolBlockReason(session, 'write_file', {})).toBeTruthy()
    expect(session.agent.prompt).not.toHaveBeenCalled()
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    await Promise.resolve()
    expect(session.agent.prompt).not.toHaveBeenCalled()
    expect(session.goalRun).toBeNull()
    expect(goalPlanningToolBlockReason(session, 'write_file', {})).toBeTruthy()
    expect(goalPlanningToolBlockReason(session, 'run_command', {})).toBeTruthy()
    expect(goalPlanningToolBlockReason(session, 'read_file', {})).toBeNull()
    gate.resolve({ id: 'saved' })
    await finishing
    expect(session.goal).toMatchObject({ status: 'running', planConfirmed: true, budget: { maxActiveDurationMs: null } })
    expect(session.goal.usage.activeDurationMs).toBeGreaterThanOrEqual(9_000_000)
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalledTimes(1))
    await handleGoalAction(session, 'cancel')
  })

  it.each(['blocked', 'needs_review', 'progress', 'complete', 'plan'])('rejects %s after plan submission without changing the plan or preventing automatic execution', async (action) => {
    const session = makeSession()
    await startedGoal(session)
    const run = beginGoalRun(session, 'planning')
    await planGoal(session)
    const submitted = structuredClone(session.goal)
    const report = {
      action, summary: 'Replacement', blocker: 'Waiting for confirmation',
      criteria: [{ description: 'Replacement criterion' }], scope: ['other/'],
      criterionUpdates: [{ id: 'c1', status: 'failed' }],
    }
    const rejection = action === 'plan' ? 'only valid while planning' : 'execution starts automatically after normal run end and durable persistence'
    const errorCode = action === 'plan' ? 'GOAL_REPORT_PLAN_INVALID_STATUS' : 'GOAL_REPORT_PLANNING_ONLY'
    const persistCalls = mocks.persistSession.mock.calls.length
    const lateReport = await createGoalReportTool(session).execute('late-report', report)
    expect(lateReport.isError).toBe(true)
    expect(lateReport.content[0].text).toContain(rejection)
    expect(lateReport.details).toEqual({ type: 'goal_report_error', code: errorCode })
    expect(session.goal).toEqual(submitted)
    expect(session.goalRun).toBe(run)
    expect(run.pendingDisposition).toBeFalsy()
    expect(run.verificationBlocker).toBeFalsy()
    expect(mocks.persistSession).toHaveBeenCalledTimes(persistCalls)
    expect(session.agent.prompt).not.toHaveBeenCalled()

    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    await Promise.resolve()
    expect(session.goalRun).toBeNull()
    const settling = structuredClone(session.goal)
    const settlingReport = await createGoalReportTool(session).execute('settling-report', report)
    expect(settlingReport.isError).toBe(true)
    expect(settlingReport.content[0].text).toContain(rejection)
    expect(settlingReport.details).toEqual({ type: 'goal_report_error', code: errorCode })
    expect(session.goal).toEqual(settling)
    expect(session.agent.prompt).not.toHaveBeenCalled()
    gate.resolve({ id: 'saved' })
    await finishing
    expect(session.goal).toMatchObject({ status: 'running', planConfirmed: true, criteria: submitted.criteria, summary: submitted.summary, scope: submitted.scope })
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalledTimes(1))
    expect(session.goalRun.kind).toBe('execution')
    await handleGoalAction(session, 'cancel')
  })

  it.each(['blocked', 'needs_review', 'progress', 'complete'])('rejects %s for an unconfirmed submitted plan without a planning run', async (action) => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session)
    expect(session.goalRun).toBeNull()
    const submitted = structuredClone(session.goal)
    const lateReport = await createGoalReportTool(session).execute('late-report', {
      action, summary: 'Do not replace', blocker: 'Waiting for confirmation',
    })
    expect(lateReport.isError).toBe(true)
    expect(lateReport.content[0].text).toContain('execution starts automatically after normal run end and durable persistence')
    expect(lateReport.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_PLANNING_ONLY' })
    expect(session.goal).toEqual(submitted)
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it.each(['abort', 'cancel', 'ask'])('preserves %s after plan submission', async (action) => {
    const session = makeSession()
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    await planGoal(session)
    if (action === 'ask') {
      expect(goalPlanningToolBlockReason(session, 'ask_user', {})).toBeNull()
      await notifyGoalAskRequested(session)
      await notifyGoalAskOutcome(session, { skipped: true })
    } else if (action === 'abort') {
      await notifyGoalAbort(session)
    } else {
      await handleGoalAction(session, action)
    }
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe(action === 'cancel' ? 'cancelled' : 'paused')
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('stages the planning marker until durable settlement without execution usage', async () => {
    const session = makeSession()
    session.agent.state.messages.push({ role: 'assistant', content: 'old' })
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    session.agent.state.messages.push({ role: 'user', content: 'plan' }, { role: 'assistant', content: 'plan result' }, toolResult('plan'))
    await planGoal(session)
    expect(session.agent.state.messages[2].details).toBeUndefined()
    const syncMessages = vi.fn()
    configureGoalRunner({ syncMessages })
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    await Promise.resolve()
    const staged = mocks.persistSession.mock.lastCall[1]
    expect(staged.goal.status).toBe('running')
    expect(staged.forceMessagesReplace).toBe(true)
    expect(staged.canPersist()).toBe(true)
    expect(staged.messages[2].details.quickforgeGoalIteration).toMatchObject({ kind: 'planning', iteration: 0, outcome: 'running' })
    expect(session.goal.status).toBe('awaiting_confirmation')
    expect(session.agent.state.messages[2].details).toBeUndefined()
    expect(syncMessages).not.toHaveBeenCalled()
    gate.resolve({ id: 'saved' })
    await finishing
    expect(session.goal.usage.iterations).toBe(0)
    expect(session.agent.state.messages[0].details).toBeUndefined()
    expect(session.agent.state.messages[2].details.quickforgeGoalIteration).toMatchObject({ kind: 'planning', iteration: 0, outcome: 'running' })
    expect(syncMessages).toHaveBeenCalledWith(session)
    await handleGoalAction(session, 'cancel')
  })

  it.each(['cancel', 'abort', 'persist_failure'])('does not publish staged planning success after %s', async (intent) => {
    const session = makeSession()
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    session.agent.state.messages.push({ role: 'assistant', content: 'plan result' })
    await planGoal(session)
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    await Promise.resolve()
    expect(session.agent.state.messages[0].details).toBeUndefined()
    if (intent === 'cancel') await handleGoalAction(session, 'cancel')
    if (intent === 'abort') await notifyGoalAbort(session)
    gate.resolve(intent === 'persist_failure' ? null : { id: 'saved' })
    await finishing
    expect(session.goal.status).toBe(intent === 'cancel' ? 'cancelled' : 'paused')
    expect(session.agent.state.messages[0].details.quickforgeGoalIteration).toMatchObject({ kind: 'planning', outcome: session.goal.status })
    expect(session.goalContinuationPending).toBe(false)
  })

  it.each(['no_plan', 'error', 'aborted', 'persist', 'no_messages'])('never marks planning successful for %s', async (ending) => {
    const session = makeSession()
    session.agent.state.messages.push({ role: 'assistant', content: 'old' })
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    if (ending !== 'no_messages') session.agent.state.messages.push({ role: 'assistant', content: 'new' })
    if (ending !== 'no_plan') await planGoal(session)
    if (ending === 'persist') await failGoalRunOnPersist(session)
    else await finishGoalRun(session, { status: ['error', 'aborted'].includes(ending) ? ending : 'idle' })
    expect(session.agent.state.messages[0].details).toBeUndefined()
    if (ending !== 'no_messages') {
      const marker = session.agent.state.messages[1].details.quickforgeGoalIteration
      expect(marker.kind).toBe('planning')
      expect(marker.outcome).not.toBe('running')
    }
    await handleGoalAction(session, 'cancel')
  })

  it.each(['error', 'aborted', 'persist'])('does not auto-start a submitted plan after %s', async (ending) => {
    const session = makeSession()
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    await planGoal(session)
    if (ending === 'persist') await failGoalRunOnPersist(session)
    else await finishGoalRun(session, { status: ending })
    expect(session.goal.status).toBe('paused')
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it.each(['abort', 'cancel', 'failure'])('does not auto-start when planning final persist races %s', async (intent) => {
    const session = makeSession()
    await startedGoal(session)
    beginGoalRun(session, 'planning')
    await planGoal(session)
    const gate = deferred()
    mocks.persistSession.mockImplementationOnce(() => gate.promise)
    const finishing = finishGoalRun(session, { status: 'idle' })
    await Promise.resolve()
    if (intent === 'abort') await notifyGoalAbort(session)
    if (intent === 'cancel') await handleGoalAction(session, 'cancel')
    gate.resolve(intent === 'failure' ? null : { id: 'saved' })
    await finishing
    expect(session.goal.status).toBe(intent === 'cancel' ? 'cancelled' : 'paused')
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('records the plan as awaiting_confirmation and only then allows execution', async () => {
    const session = makeSession()
    await startedGoal(session)
    expect(goalPlanningToolBlockReason(session, 'run_command')).toContain('read-only')
    expect(goalPlanningToolBlockReason(session, 'write_file')).toContain('read-only')
    expect(goalPlanningToolBlockReason(session, 'todo_write')).toContain('read-only')
    expect(goalPlanningToolBlockReason(session, 'run_subagent', { subagent: { capabilityPolicy: 'code-edit' } })).toContain('read-only subagents')
    expect(goalPlanningToolBlockReason(session, 'run_subagent', { subagent: { capabilityPolicy: 'docs-edit' } })).toContain('read-only subagents')
    expect(goalPlanningToolBlockReason(session, 'run_subagent', { subagent: { capabilityPolicy: 'readonly-research' } })).toBeNull()
    expect(goalPlanningToolBlockReason(session, 'run_subagent', { subagent: 'general' })).toContain('not read-only')
    expect(goalPlanningToolBlockReason(session, 'run_subagent', { subagent: 'explore' })).toBeNull()
    expect(goalPlanningToolBlockReason(session, 'goal_report')).toBeNull()

    await planGoal(session, [{ description: 'Tests pass', required: true }, { description: 'Nice UI', required: false }])
    expect(session.goal).toMatchObject({ status: 'awaiting_confirmation' })
    expect(session.goal.criteria.map((criterion) => criterion.id)).toEqual(['c1', 'c2'])
    expect(session.goal.criteria[1].required).toBe(false)
    expect(goalPlanningToolBlockReason(session, 'run_command')).toBeNull()
  })

  it('confirms the goal and starts a bounded continuation run with a fresh turn id', async () => {
    const session = makeSession()
    let promptTextDuringRun = null
    session.agent.prompt = vi.fn(async () => { promptTextDuringRun = session.activeCommandPrompt })
    await startedGoal(session)
    await planGoal(session)

    await handleGoalAction(session, 'confirm')
    expect(session.goal.status).toBe('running')
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalledTimes(1))

    const promptArg = session.agent.prompt.mock.calls[0][0]
    expect(promptArg).toMatchObject({ role: 'user', metadata: { quickforgeGoalRun: 'execution' } })
    expect(promptArg.content).toContain('继续执行目标')
    expect(promptTextDuringRun).toContain('<goal_continuation')
    expect(session.goal.usage.iterations).toBe(1)
    expect(session.agent.state.messages).toEqual([])
  })

  it('revise re-plans from a quiescent state and drops the old acceptance', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    trustTool(session, 'tool-1')
    await createGoalReportTool(session).execute('call-1', {
      action: 'progress',
      summary: 'half way',
      evidence: [{ id: 'e1', description: 'tests', toolCallId: 'tool-1' }],
      criterionUpdates: [{ id: 'c1', status: 'passed', evidenceIds: ['e1'] }],
    })
    await handleGoalAction(session, 'pause')
    expect(session.goal.status).toBe('paused')

    const revised = await handleGoalAction(session, 'revise', 'New objective')
    expect(revised).toMatchObject({ objective: 'New objective', status: 'planning', criteria: [], evidence: [] })
    expect(revised.revision).toBeGreaterThan(session.goal.revision - 1)
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalled())
  })

  it('rejects revise outside quiescent states and without a new objective', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    await expect(handleGoalAction(session, 'revise', 'x')).rejects.toMatchObject({ errorCode: 'GOAL_ACTION_INVALID' })
    await handleGoalAction(session, 'pause')
    await expect(handleGoalAction(session, 'revise', '  ')).rejects.toMatchObject({ errorCode: 'GOAL_OBJECTIVE_REQUIRED' })
  })
})
