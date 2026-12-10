import { describe, expect, it, vi } from 'vitest'
import {
  beginGoalRun,
  commandResult,
  completedGoalBody,
  confirmedGoal,
  createGoalReportTool,
  finishGoalRun,
  goalRunSettlementToolBlockReason,
  handleGoalAction,
  makeSession,
  notifyGoalAskOutcome,
  notifyGoalAskRequested,
  planGoal,
  recordGoalToolExecution,
  setupGoalRunnerHooks,
  startedGoal,
  toolResult,
  trustTool,
} from './helpers/agent-goal-runner-test-helpers.mjs'

describe('goal runner evidence and review handling', () => {
  setupGoalRunnerHooks()

  it.each(['blocked', 'needs_review'])('still accepts a genuine execution-phase %s report', async (action) => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.prompt.mockClear()
    beginGoalRun(session, 'execution')
    await createGoalReportTool(session).execute('execution-blocker', {
      action, summary: 'Cannot verify yet', blocker: 'Missing test environment',
    })
    expect(session.goal).toMatchObject({ status: 'blocked', blocker: 'Missing test environment', summary: 'Cannot verify yet' })
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('blocked')
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it.each(['idle', 'error'])('keeps needs_review blocked after a necessary question and %s ending', async (status) => {
    const session = makeSession()
    await confirmedGoal(session)
    const prompts = session.agent.prompt.mock.calls.length
    beginGoalRun(session, 'execution')
    await createGoalReportTool(session).execute('review', { action: 'needs_review', blocker: 'Missing verification access' })
    for (const tool of ['write_file', 'run_command', 'run_subagent', 'goal_report']) {
      expect(goalRunSettlementToolBlockReason(session, tool)).toBeTruthy()
    }
    expect(goalRunSettlementToolBlockReason(session, 'ask_user')).toBeNull()
    expect(goalRunSettlementToolBlockReason(session, 'read_file')).toBeNull()
    await notifyGoalAskRequested(session)
    await notifyGoalAskOutcome(session)
    expect(goalRunSettlementToolBlockReason(session, 'write_file')).toBeTruthy()
    await finishGoalRun(session, { status })
    expect(session.goal).toMatchObject({ status: 'blocked', blocker: 'Missing verification access', evidence: [] })
    expect(session.goal.criteria[0].status).toBe('pending')
    expect(session.goalContinuationPending).toBe(false)
    expect(session.agent.prompt).toHaveBeenCalledTimes(prompts)
  })

  it('reports unverifiable criteria as blocked without human acceptance or fabricated passes', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    await createGoalReportTool(session).execute('review', { action: 'needs_review', summary: 'Cannot verify subjective appearance' })
    expect(session.goal.status).toBe('blocked')
    expect(session.goal.blocker).toContain('Unable to verify')
    expect(session.goal.criteria[0].status).toBe('pending')
    expect(session.goal.evidence).toEqual([])
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('blocked')
  })

  it('never lets the model complete a goal on its own and requires bound evidence', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    const tool = createGoalReportTool(session)

    const rejected = await tool.execute('call-1', { action: 'complete', summary: 'done' })
    expect(rejected.isError).toBe(true)
    expect(rejected.content[0].text).toContain('required acceptance criteria are not verified')
    expect(rejected.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_COMPLETE_REJECTED' })
    const unknownEvidence = await tool.execute('call-2', {
      action: 'complete',
      summary: 'done',
      evidence: [{ id: 'e1', description: 'fake', toolCallId: 'missing-tool' }],
    })
    expect(unknownEvidence.isError).toBe(true)
    expect(unknownEvidence.content[0].text).toContain('unknown toolCallId')
    expect(unknownEvidence.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_EVIDENCE_UNKNOWN' })
    trustTool(session, 'tool-1')
    const unverifiedClaim = await tool.execute('call-3', {
      action: 'complete',
      summary: 'done',
      evidence: [{ id: 'e1', description: 'tests', toolCallId: 'tool-1' }],
      criterionUpdates: [{ id: 'c1', status: 'passed', evidenceIds: [] }],
    })
    expect(unverifiedClaim.isError).toBe(true)
    expect(unverifiedClaim.content[0].text).toContain('cannot be passed without evidence')
    expect(unverifiedClaim.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_REJECTED' })

    const result = await completedGoalBody(session)
    expect(result.content[0].text).toContain('completes automatically')
    expect(session.goal.status).toBe('completed')
  })

  it('retains explicit human acceptance for needs_review', async () => {
    const session = makeSession()
    await startedGoal(session)
    await planGoal(session, [
      { description: 'Tests pass', required: true },
      { description: 'Subjective UX', required: false },
    ])
    await handleGoalAction(session, 'confirm')
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalledTimes(1))
    session.agent.state.isStreaming = false
    session.goalContinuationPending = true
    await finishGoalRun(session, { status: 'idle' })
    session.goalContinuationPending = false

    beginGoalRun(session, 'execution')
    trustTool(session, 'tool-1')
    await createGoalReportTool(session).execute('call-complete', {
      action: 'needs_review',
      summary: 'All done',
      evidence: [{ id: 'e1', description: 'tests passed', toolCallId: 'tool-1' }],
      criterionUpdates: [
        { id: 'c1', status: 'passed', evidenceIds: ['e1'] },
        { id: 'c2', status: 'needs_review' },
      ],
    })
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('blocked')
    session.goal.status = 'needs_review'
    session.agent.prompt.mockClear()
    const goal = await handleGoalAction(session, 'accept')
    expect(goal.status).toBe('completed')
    expect(goal.humanAcceptedAt).toEqual(expect.any(String))
    expect(goal.acceptedCriterionIds).toEqual(['c2'])
    expect(goal.criteria[0].status).toBe('passed')
    expect(goal.criteria[1].status).toBe('passed')
    const humanEvidence = goal.evidence.find((entry) => entry.source === 'human')
    expect(humanEvidence).toBeDefined()
    expect(humanEvidence.toolCallId).toBeUndefined()
    expect(session.agent.prompt).not.toHaveBeenCalled()
  })

  it('resume of a verified needs_review goal keeps executing instead of completing', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    await completedGoalBody(session, 'needs_review')
    expect(session.goal.status).toBe('blocked')

    session.agent.prompt.mockClear()
    const goal = await handleGoalAction(session, 'resume')
    expect(goal.status).toBe('running')
    expect(goal.status).not.toBe('completed')
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalled())
  })

  it('refuses to accept failed required criteria and only accepts needs_review', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    await expect(handleGoalAction(session, 'accept')).rejects.toMatchObject({ errorCode: 'GOAL_ACTION_INVALID' })

    session.goal = {
      ...session.goal,
      status: 'needs_review',
      criteria: [{ id: 'c1', description: 'Tests pass', required: true, status: 'failed', evidenceIds: [] }],
    }
    await expect(handleGoalAction(session, 'accept')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'GOAL_ACCEPT_BLOCKED',
      message: expect.stringContaining('Resume the goal to fix them'),
    })
    expect(session.goal.status).toBe('needs_review')
  })

  it('resumes a needs_review goal into another round when criteria are not verified', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    beginGoalRun(session, 'execution')
    await createGoalReportTool(session).execute('call-1', { action: 'needs_review', summary: 'needs a look' })
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('blocked')

    await handleGoalAction(session, 'resume')
    expect(session.goal.status).toBe('running')
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalled())
  })

  it('rejects evidence taken from arbitrary earlier tool history', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    session.agent.state.messages = [toolResult('tool-old')]
    const result = await createGoalReportTool(session).execute('call-1', {
      action: 'progress',
      summary: 'old',
      evidence: [{ id: 'e1', description: 'old', toolCallId: 'tool-old' }],
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('unknown toolCallId: tool-old')
    expect(result.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_EVIDENCE_UNKNOWN' })
  })

  it('never trusts delegation/skill/control-plane tool results as evidence', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    trustTool(session, 'sub-1', { toolName: 'run_subagent' })
    trustTool(session, 'todo-1', { toolName: 'todo_write' })
    trustTool(session, 'skill-1', { toolName: 'activate_skill' })
    trustTool(session, 'mem-1', { toolName: 'manage_global_memory' })
    trustTool(session, 'ask-1', { toolName: 'ask_user' })
    trustTool(session, 'goal-1', { toolName: 'goal_report' })
    for (const toolCallId of ['sub-1', 'todo-1', 'skill-1', 'mem-1', 'ask-1', 'goal-1']) {
      const result = await createGoalReportTool(session).execute(`call-${toolCallId}`, {
        action: 'progress',
        summary: 'x',
        evidence: [{ id: 'e1', description: 'x', toolCallId }],
      })
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain(`unknown toolCallId: ${toolCallId}`)
      expect(result.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_EVIDENCE_UNKNOWN' })
    }
  })

  it('accepts command evidence only from a clean exit, never from transport success', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    trustTool(session, 'ok-1')
    trustTool(session, 'code-1', { result: commandResult({ code: 1 }) })
    trustTool(session, 'code-null', { result: commandResult({ code: null }) })
    trustTool(session, 'signal-1', { result: commandResult({ signal: 'SIGTERM' }) })
    trustTool(session, 'timeout-1', { result: commandResult({ code: null, timedOut: true }) })
    trustTool(session, 'abort-1', { result: commandResult({ code: 0, aborted: true }) })
    recordGoalToolExecution(session, { toolCallId: 'no-result', toolName: 'run_command', isError: false })

    const tool = createGoalReportTool(session)
    const accepted = await tool.execute('call-ok', {
      action: 'progress',
      summary: 'x',
      evidence: [{ id: 'e-ok', description: 'x', toolCallId: 'ok-1' }],
    })
    expect(accepted.isError).toBeUndefined()
    for (const toolCallId of ['code-1', 'code-null', 'signal-1', 'timeout-1', 'abort-1', 'no-result']) {
      const result = await tool.execute(`call-${toolCallId}`, {
        action: 'progress',
        summary: 'x',
        evidence: [{ id: `e-${toolCallId}`, description: 'x', toolCallId }],
      })
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain(`unknown toolCallId: ${toolCallId}`)
      expect(result.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_EVIDENCE_UNKNOWN' })
    }
  })

  it('keeps non-command evidence tools valid on transport success without an exit code', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    recordGoalToolExecution(session, { toolCallId: 'read-1', toolName: 'read_file', isError: false })
    recordGoalToolExecution(session, { toolCallId: 'grep-1', toolName: 'grep_files', isError: false })
    await expect(createGoalReportTool(session).execute('call-1', {
      action: 'progress',
      summary: 'x',
      evidence: [{ id: 'e1', description: 'x', toolCallId: 'read-1' }, { id: 'e2', description: 'x', toolCallId: 'grep-1' }],
    })).resolves.toBeDefined()
  })

  it('persists the trusted tool name on evidence and rejects fabricated human evidence', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    trustTool(session, 'tool-1', { toolName: 'run_command' })
    await createGoalReportTool(session).execute('call-1', {
      action: 'progress',
      summary: 'x',
      evidence: [{ id: 'e1', description: 'tests', toolCallId: 'tool-1' }],
    })
    expect(session.goal.evidence[0]).toMatchObject({ id: 'e1', toolCallId: 'tool-1', toolName: 'run_command' })
    const fabricated = await createGoalReportTool(session).execute('call-2', {
      action: 'progress',
      summary: 'x',
      evidence: [{ id: 'e2', description: 'human', toolCallId: 'tool-1', source: 'human' }],
    })
    expect(fabricated.isError).toBe(true)
    expect(fabricated.content[0].text).toContain('human acceptance evidence can only be recorded by the user')
    expect(fabricated.details).toEqual({ type: 'goal_report_error', code: 'GOAL_REPORT_REJECTED' })
  })
})
