import { describe, expect, it, vi } from 'vitest'
import {
  MockAgent,
  PLAN,
  completeGoal,
  createTask,
  execute,
  expectCurrentRunIdsCleared,
  finish,
  gate,
  goalSession,
  report,
  sessionFor,
  setupScheduledTasksCommandsHarness,
  start,
  taskState,
} from './helpers/scheduled-tasks-commands-test-helpers.mjs'

const harness = setupScheduledTasksCommandsHarness()

describe('scheduled goals through the real manager and runner', () => {
  it('starts a due enabled /goal on the immediate scheduler tick and waits for completion', async () => {
    const release = gate()
    const seen = []
    MockAgent.onTurn = async (agent) => {
      seen.push(sessionFor(agent).goal.status)
      if (agent.prompts.length === 1) {
        await release.promise
        await report(agent, PLAN)
      } else await completeGoal(agent)
    }
    const id = await createTask('/goal automatically verify the report')
    expect(await taskState(id)).toMatchObject({ status: 'enabled', runs: [] })
    const runner = await import('../../server/scheduled-task-runner.mjs')
    try {
      runner.startScheduledTaskRunner()
      await vi.waitFor(() => expect(seen).toEqual(['planning']))
      const task = await taskState(id)
      expect(task.runs).toHaveLength(1)
      expect(task.runs[0]).toMatchObject({ trigger: 'schedule', status: 'running' })
      expect(task.currentRunIds).toContain(task.runs[0].id)
      expect(harness.sessions.get(task.lastSessionId).goal.status).toBe('planning')
      release.resolve()
      const { run, session } = await finish(id)
      expect(run).toMatchObject({ trigger: 'schedule', status: 'success' })
      expect(session.goal.status).toBe('completed')
      expect(seen).toEqual(['planning', 'running'])
      await expectCurrentRunIdsCleared(id)
    } finally {
      release.resolve()
      runner.stopScheduledTaskRunner()
    }
  })

  it('waits across planning/execution and the completed persistence barrier, not the first agent_end', async () => {
    const stateService = await import('../../server/session-state-service.mjs')
    const save = stateService.saveSessionStatePair
    const entered = gate()
    const release = gate()
    const barrier = vi.spyOn(stateService, 'saveSessionStatePair').mockImplementation(async (args) => {
      if (args.state?.goal?.status === 'completed') {
        entered.resolve()
        await release.promise
      }
      return save(args)
    })
    const seen = []
    MockAgent.onTurn = async (agent) => {
      const session = sessionFor(agent)
      seen.push(session.goal.status)
      if (agent.prompts.length === 1) await report(agent, PLAN)
      else await completeGoal(agent)
    }
    const id = await start('/goal verify the report')
    try {
      await vi.waitFor(() => expect(seen).toHaveLength(2))
      await entered.promise
      expect((await taskState(id)).runs[0].status).toBe('running')
      release.resolve()
      const { run, session } = await finish(id)
      expect(run.status).toBe('success')
      expect(session.goal.status).toBe('completed')
      expect((await harness.storage.readSessionValue(session.sessionId)).goal.status).toBe('completed')
      expect(seen).toEqual(['planning', 'running'])
      expect(session.agent.prompts).toHaveLength(2)
    } finally {
      release.resolve()
      barrier.mockRestore()
    }
  })

  it('does not fail or succeed the scheduled run on a failed first planning round', async () => {
    const entered = gate()
    const release = gate()
    MockAgent.onPrompt = (agent) => {
      if (agent.prompts.length === 1) throw new Error('First planning attempt failed')
    }
    MockAgent.onTurn = async (agent) => {
      if (sessionFor(agent).goalRun.kind === 'planning') {
        entered.resolve()
        await release.promise
        agent.state.errorMessage = undefined
        await report(agent, PLAN)
      } else await completeGoal(agent)
    }
    const id = await start('/goal retry planning')
    try {
      await entered.promise
      expect((await taskState(id)).runs[0].status).toBe('running')
    } finally {
      release.resolve()
    }
    const { run, session } = await finish(id)
    expect(run.status).toBe('success')
    expect(session.agent.prompts).toHaveLength(3)
  })

  it('holds paused serial goals, survives goal object replacement and resumes from the linked session', async () => {
    MockAgent.onTurn = async (agent) => {
      if (agent.prompts.length === 1) await report(agent, PLAN)
    }
    const id = await start('/goal verify the report', { executionMode: 'serial' })
    const session = await goalSession(id, 'paused')
    const task = await taskState(id)
    expect(session.goal.blocker).toBe('no_progress')
    expect(task.runs[0].status).toBe('running')
    expect(task.currentRunIds).toContain(task.runs[0].id)
    await expect(harness.routes.handleScheduledTasksApi({ method: 'POST' }, {}, new URL(`http://localhost/api/scheduled-tasks/${id}/run`))).rejects.toMatchObject({ statusCode: 409 })
    session.goal = structuredClone(session.goal)
    const runner = await import('../../server/agent-goal-runner.mjs')
    expect(runner.hasGoalCompletionWaiter(session.sessionId)).toBe(true)
    MockAgent.onTurn = completeGoal
    await runner.handleGoalAction(session, 'resume')
    const { run } = await finish(id)
    expect(run.status).toBe('success')
    await expectCurrentRunIdsCleared(id)
    expect(runner.hasGoalCompletionWaiter(session.sessionId)).toBe(false)
  })

  it('does not release a cancelled serial run before abort and the underlying prompt settle', async () => {
    const entered = gate()
    const release = gate()
    MockAgent.onTurn = async () => { entered.resolve(); await release.promise }
    const id = await start('/goal cancel safely', { executionMode: 'serial' })
    await entered.promise
    const task = await taskState(id)
    const session = harness.sessions.get(task.lastSessionId)
    const runner = await import('../../server/agent-goal-runner.mjs')
    try {
      await runner.handleGoalAction(session, 'cancel')
      expect(session.agent.signal.aborted).toBe(true)
      expect(session.goal.status).toBe('cancelled')
      await new Promise((resolve) => setTimeout(resolve, 250))
      expect((await taskState(id)).runs[0].status).toBe('running')
      expect((await taskState(id)).currentRunIds).toContain(task.runs[0].id)
    } finally {
      release.resolve()
    }
    expect((await finish(id)).run.status).toBe('failed')
  })

  it('keeps a failed completion persist paused and running until the user cancels', async () => {
    const stateService = await import('../../server/session-state-service.mjs')
    const save = stateService.saveSessionStatePair
    const barrier = vi.spyOn(stateService, 'saveSessionStatePair').mockImplementation(async (args) => {
      if (args.state?.goal?.status === 'completed') return null
      return save(args)
    })
    MockAgent.onTurn = async (agent) => {
      if (agent.prompts.length === 1) await report(agent, PLAN)
      else await completeGoal(agent)
    }
    const id = await start('/goal persist before success')
    try {
      const session = await goalSession(id, 'paused')
      expect(session.goal.blocker).toBe('persist_failed')
      expect((await taskState(id)).runs[0].status).toBe('running')
      const runner = await import('../../server/agent-goal-runner.mjs')
      await runner.handleGoalAction(session, 'cancel')
      expect((await finish(id)).run.status).toBe('failed')
    } finally {
      barrier.mockRestore()
    }
  })

  it.each(['awaiting_approval', 'awaiting_input'])('retains the scheduled run while %s', async (status) => {
    const runner = await import('../../server/agent-goal-runner.mjs')
    const entered = gate()
    const release = gate()
    MockAgent.onTurn = async (agent) => {
      const session = sessionFor(agent)
      if (agent.prompts.length === 1) return report(agent, PLAN)
      if (status === 'awaiting_approval') await runner.notifyGoalApprovalRequested(session)
      else await runner.notifyGoalAskRequested(session)
      entered.resolve()
      await release.promise
      if (status === 'awaiting_approval') await runner.notifyGoalApprovalOutcome(session, { outcome: 'approved' })
      else await runner.notifyGoalAskOutcome(session)
      await completeGoal(agent)
    }
    const id = await start('/goal await user decision')
    try {
      await entered.promise
      const task = await taskState(id)
      expect(harness.sessions.get(task.lastSessionId).goal.status).toBe(status)
      expect(task.runs[0].status).toBe('running')
      expect(task.currentRunIds).toContain(task.runs[0].id)
    } finally {
      release.resolve()
    }
    expect((await finish(id)).run.status).toBe('success')
  })

  it.each(['blocked', 'budget'])('retains the run while the goal is %s', async (mode) => {
    MockAgent.onTurn = async (agent) => {
      const session = sessionFor(agent)
      if (agent.prompts.length === 1) {
        await report(agent, PLAN)
        if (mode === 'budget') session.goal = { ...session.goal, budget: { ...session.goal.budget, maxIterations: 1 } }
      } else if (mode === 'blocked') {
        await report(agent, { action: 'blocked', blocker: 'missing_input', summary: 'Need input' })
      }
    }
    const id = await start(`/goal ${mode} report`)
    const session = await goalSession(id, mode === 'budget' ? 'paused' : 'blocked')
    expect((await taskState(id)).runs[0].status).toBe('running')
    const runner = await import('../../server/agent-goal-runner.mjs')
    await runner.handleGoalAction(session, 'cancel')
    expect((await finish(id)).run.status).toBe('failed')
  })

  it('keeps overlapping parallel runs bound to independent goals in their own sessions', async () => {
    MockAgent.onTurn = async (agent) => {
      if (agent.prompts.length === 1) await report(agent, PLAN)
    }
    const id = await start('/goal parallel reports', { executionMode: 'parallel' })
    const first = await goalSession(id, 'paused')
    const response = { writeHead(status) { this.status = status }, end() {} }
    await harness.routes.handleScheduledTasksApi({ method: 'POST' }, response, new URL(`http://localhost/api/scheduled-tasks/${id}/run`))
    expect(response.status).toBe(200)
    const second = await goalSession(id, 'paused')
    expect(second.sessionId).not.toBe(first.sessionId)
    expect(second.goal.id).not.toBe(first.goal.id)
    expect((await taskState(id)).currentRunIds).toHaveLength(2)
    const runner = await import('../../server/agent-goal-runner.mjs')
    await runner.handleGoalAction(first, 'cancel')
    await vi.waitFor(async () => expect((await taskState(id)).currentRunIds).toHaveLength(1))
    expect((await taskState(id)).runs.find((run) => run.sessionId === second.sessionId).status).toBe('running')
    await runner.handleGoalAction(second, 'cancel')
    await vi.waitFor(async () => expect((await taskState(id)).currentRunIds).toHaveLength(0))
    expect((await taskState(id)).runs.every((run) => run.status === 'failed')).toBe(true)
  })

  it.each([null, 1000])('does not apply the scheduler/Profile %s timeout to paused goals', async (maxRuntimeMs) => {
    let agentId
    let profileLookup
    if (maxRuntimeMs) {
      const profiles = await import('../../server/agent-profiles.mjs')
      agentId = 'scheduled-timeout'
      profileLookup = vi.spyOn(profiles, 'getAgentProfile').mockResolvedValue({
        id: agentId, name: agentId, label: 'Scheduled timeout', maxRuntimeMs,
        allowedTools: ['read_file', 'grep_files'], capabilityPolicy: 'readonly-research',
      })
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ordinaryEntered = gate()
    MockAgent.onTurn = async (agent) => {
      if (sessionFor(agent).goal) {
        if (agent.prompts.length === 1) await report(agent, PLAN)
      } else {
        ordinaryEntered.resolve()
        await new Promise((resolve) => agent.signal.addEventListener('abort', resolve, { once: true }))
      }
    }
    const goalId = await start('/goal wait indefinitely', { agentId })
    const session = await goalSession(goalId, 'paused')
    const ordinaryId = await start('ordinary long report', { agentId })
    await ordinaryEntered.promise
    const runner = await import('../../server/agent-goal-runner.mjs')
    try {
      await vi.advanceTimersByTimeAsync((maxRuntimeMs || 60 * 60 * 1000) + 5000)
      expect((await finish(ordinaryId)).run).toMatchObject({ status: 'failed', errorMessage: '执行超时' })
      if (maxRuntimeMs) await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
      expect(harness.sessions.get(session.sessionId)).toBe(session)
      expect(session.goal.status).toBe('paused')
      expect((await taskState(goalId)).runs[0].status).toBe('running')
      await runner.handleGoalAction(session, 'cancel')
      await vi.advanceTimersByTimeAsync(1000)
      await finish(goalId)
    } finally {
      vi.useRealTimers()
      profileLookup?.mockRestore()
    }
  })

  it('fails Goal creation persistence without registering an indefinite completion waiter', async () => {
    const stateService = await import('../../server/session-state-service.mjs')
    const save = stateService.saveSessionStatePair
    const barrier = vi.spyOn(stateService, 'saveSessionStatePair').mockImplementation(async (args) => {
      if (args.state?.goal?.status === 'planning') return null
      return save(args)
    })
    try {
      const { run, session } = await execute('/goal cannot persist admission')
      expect(run.status).toBe('failed')
      expect(session.agent.prompts).toHaveLength(0)
      expect(session.goal).toBeNull()
      const runner = await import('../../server/agent-goal-runner.mjs')
      expect(runner.hasGoalCompletionWaiter(session.sessionId)).toBe(false)
    } finally {
      barrier.mockRestore()
    }
  })

  it('fails an invalid /goal short circuit without hanging or reporting success', async () => {
    const { run, session } = await execute('/goal')
    expect(run.status).toBe('failed')
    expect(run.errorMessage).toContain('Goal')
    expect(session.goal).toBeNull()
    expect(session.agent.prompts).toHaveLength(0)
  })
})
