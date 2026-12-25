import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearTerminalGoal,
  confirmedGoal,
  finishGoalRun,
  goalContinuationPrompt,
  goalPlanningPrompt,
  goalState,
  handleGoalAction,
  isGoalModeAvailable,
  makeSession,
  mocks,
  planGoal,
  setupGoalRunnerHooks,
  startedGoal,
  startGoalPlanning,
} from './helpers/agent-goal-runner-test-helpers.mjs'

const attachmentTmpDirs = []
afterAll(() => {
  for (const dir of attachmentTmpDirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (_error) {
      continue
    }
  }
})

function createAttachmentFile(fileName, content) {
  const dir = mkdtempSync(join(tmpdir(), 'goal-attachment-'))
  attachmentTmpDirs.push(dir)
  const filePath = join(dir, fileName)
  writeFileSync(filePath, content, 'utf8')
  return filePath
}

it('planning and continuation include persisted attachment paths', () => {
  const notesPath = createAttachmentFile('notes.txt', 'attachment body')
  const goal = {
    objective: 'test',
    attachments: [{ fileName: 'notes.txt', path: notesPath }],
    criteria: [], evidence: [], scope: [], status: 'running',
  }
  for (const prompt of [goalPlanningPrompt(goal), goalContinuationPrompt(goal, 2, 8)]) {
    expect(prompt).toContain(notesPath)
    expect(prompt).toContain('notes.txt')
  }
})

it('planning and continuation mark missing attachment files as unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'goal-attachment-'))
  attachmentTmpDirs.push(dir)
  const missingPath = join(dir, 'missing.txt')
  const goal = {
    objective: 'test',
    attachments: [{ fileName: 'missing.txt', path: missingPath }],
    criteria: [], evidence: [], scope: [], status: 'running',
  }
  for (const prompt of [goalPlanningPrompt(goal), goalContinuationPrompt(goal, 2, 8)]) {
    expect(prompt).toContain(`(attachment file no longer available: ${missingPath})`)
    expect(prompt).toContain('missing.txt')
    expect(prompt).not.toContain(`- missing.txt: ${missingPath}`)
  }
})

it('attachments without a recorded path stay marked', () => {
  const goal = {
    objective: 'test',
    attachments: [{ fileName: 'gone.txt', path: '' }],
    criteria: [], evidence: [], scope: [], status: 'running',
  }
  for (const prompt of [goalPlanningPrompt(goal), goalContinuationPrompt(goal, 2, 8)]) {
    expect(prompt).toContain('(no readable path recorded)')
    expect(prompt).toContain('gone.txt')
  }
})

it('planning and continuation delegate announcements to UI while preserving substantive output and completion barrier', () => {
  const goal = { objective: 'test', criteria: [], evidence: [], scope: [], status: 'running' }
  for (const prompt of [goalPlanningPrompt(goal), goalContinuationPrompt(goal, 2, 8)]) {
    expect(prompt).toContain('Do not repeat the round number, announce continuing or replanning')
    expect(prompt).toContain('submitting complete / waiting for settlement')
    expect(prompt).toContain('Keep substantive analysis, necessary questions, concrete blockers, and a concise final summary')
    expect(prompt).toContain('Never claim the goal is completed before')
  }
})

describe('goal runner', () => {
  setupGoalRunnerHooks()

  it('reconciles runtime settings at the goal round boundary, before the round prompt', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    expect(mocks.refreshRuntime).toHaveBeenCalledWith(session)
    expect(mocks.refreshRuntime.mock.invocationCallOrder[0]).toBeLessThan(
      session.agent.prompt.mock.invocationCallOrder[0],
    )
  })

  it('starts a read-only planning goal for /goal and persists it in the session body', async () => {
    const session = makeSession()
    const result = await startedGoal(session, '  Ship goal mode  ')

    expect(result.commandPrompt).toContain('<goal_planning')
    expect(result.commandPrompt).toContain('READ-ONLY')
    expect(session.goal).toMatchObject({ objective: 'Ship goal mode', status: 'planning', sessionId: session.sessionId })
    expect(mocks.persistSession).toHaveBeenCalledWith(session)
    expect(mocks.emitSessionEvent).toHaveBeenCalledWith(session, expect.objectContaining({ type: 'goal_updated', goal: session.goal }))
  })

  it('keeps at most one active goal per session and allows other sessions', async () => {
    const session = makeSession()
    await startedGoal(session)
    expect((await startGoalPlanning(session, 'another')).error).toContain('already has an active goal')

    const other = makeSession({ sessionId: 'goal-session-2' })
    const result = await startGoalPlanning(other, 'concurrent')
    expect(result.error).toBeUndefined()
    expect(other.goal).toMatchObject({ objective: 'concurrent', status: 'planning', sessionId: 'goal-session-2' })
    expect(other.goal.id).not.toBe(session.goal.id)
  })

  it('ignores an active goal owned by another session in the same workspace', async () => {
    const other = makeSession({ sessionId: 'goal-session-other' })
    await startedGoal(other, 'other goal')

    const session = makeSession({ sessionId: 'goal-session-4' })
    const result = await startGoalPlanning(session, 'allowed')
    expect(result.error).toBeUndefined()
    expect(session.goal).toMatchObject({ objective: 'allowed', status: 'planning', sessionId: 'goal-session-4' })
    expect(session.goal.id).not.toBe(other.goal.id)
  })

  it('does not offer goal mode to ACP or Bot sessions', async () => {
    const acp = makeSession({ sessionId: 'acp-session', source: 'acp' })
    expect(isGoalModeAvailable(acp)).toBe(false)
    expect((await startGoalPlanning(acp, 'nope')).error).toContain('QuickForge main chat')
    await expect(handleGoalAction(acp, 'confirm')).rejects.toMatchObject({ statusCode: 409, errorCode: 'GOAL_UNAVAILABLE' })

    const bot = makeSession({ sessionId: 'bot-session', projectContext: { project: { kind: 'bot' } } })
    expect(isGoalModeAvailable(bot)).toBe(false)
    expect((await startGoalPlanning(bot, 'nope')).error).toContain('QuickForge main chat')
    await expect(handleGoalAction(bot, 'confirm')).rejects.toMatchObject({ statusCode: 409, errorCode: 'GOAL_UNAVAILABLE' })

    const prefixedBot = makeSession({ sessionId: 'bot-legacy-session' })
    expect(isGoalModeAvailable(prefixedBot)).toBe(false)
  })

  it('returns a stable errorCode for every /goal command failure', async () => {
    const session = makeSession()
    expect(await startGoalPlanning(session, '   ')).toEqual({ error: 'Usage: /goal <objective>', errorCode: 'GOAL_COMMAND_USAGE' })
    const long = 'x'.repeat(goalState.GOAL_MAX_OBJECTIVE_CHARS + 1)
    expect(await startGoalPlanning(session, long)).toEqual({
      error: `Goal objective must be at most ${goalState.GOAL_MAX_OBJECTIVE_CHARS} characters.`,
      errorCode: 'GOAL_COMMAND_OBJECTIVE_TOO_LONG',
    })
    const acp = makeSession({ sessionId: 'acp-session-code', source: 'acp' })
    expect(await startGoalPlanning(acp, 'nope')).toMatchObject({ errorCode: 'GOAL_COMMAND_UNAVAILABLE' })
    const running = makeSession({ sessionId: 'goal-session-running' })
    running.agent.state.isStreaming = true
    expect(await startGoalPlanning(running, 'nope')).toMatchObject({ errorCode: 'GOAL_COMMAND_SESSION_RUNNING' })
    await startedGoal(session)
    expect(await startGoalPlanning(session, 'another')).toMatchObject({ errorCode: 'GOAL_ACTIVE' })
  })

  it('cancels the goal, stops scheduling and clears a finished goal on the next prompt', async () => {
    const session = makeSession()
    await confirmedGoal(session)
    const cancelled = await handleGoalAction(session, 'cancel')
    expect(cancelled.status).toBe('cancelled')
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('cancelled')

    expect(await clearTerminalGoal(session)).toBe(true)
    expect(session.goal).toBeNull()
    expect(mocks.emitSessionEvent).toHaveBeenLastCalledWith(session, expect.objectContaining({ type: 'goal_updated', goal: null }))
  })

  it('refreshes the tool set only when the goal becomes active or finishes', async () => {
    const session = makeSession()
    mocks.refreshTools.mockClear()
    await startedGoal(session)
    expect(mocks.refreshTools).toHaveBeenCalledTimes(1)
    await planGoal(session)
    expect(mocks.refreshTools).toHaveBeenCalledTimes(1)
    await handleGoalAction(session, 'cancel')
    expect(mocks.refreshTools).toHaveBeenCalledTimes(2)
  })

  it('rejects goal mode only for the request that carries a shared source, never permanently', async () => {
    const session = makeSession({ sessionId: 'shared-session', modelAccessContext: { source: 'shared' } })
    expect(isGoalModeAvailable(session, 'shared')).toBe(false)
    expect((await startGoalPlanning(session, 'nope', 'shared')).error).toContain('QuickForge main chat')
    await expect(handleGoalAction(session, 'confirm', undefined, 'shared')).rejects.toMatchObject({ statusCode: 409, errorCode: 'GOAL_UNAVAILABLE' })
    expect(session.goal).toBeNull()

    expect(isGoalModeAvailable(session)).toBe(true)
    expect((await startGoalPlanning(session, 'Ship goal mode')).error).toBeUndefined()
    expect(session.goal).toMatchObject({ status: 'planning' })
  })

  it('allows scheduled goals without opening ACP or shared sources', async () => {
    const scheduled = makeSession({ sessionId: 'scheduled-source-session', modelAccessContext: { source: 'scheduled' } })
    expect(isGoalModeAvailable(scheduled)).toBe(true)
    expect(isGoalModeAvailable(scheduled, 'scheduled')).toBe(true)
    expect(isGoalModeAvailable({ ...scheduled, source: 'scheduled' })).toBe(true)
    for (const source of ['acp', 'shared', 'telegram']) {
      expect(isGoalModeAvailable(scheduled, source)).toBe(false)
      expect(isGoalModeAvailable({ ...scheduled, source }, 'scheduled')).toBe(false)
    }
    expect(isGoalModeAvailable({ ...scheduled, modelAccessContext: { source: 'acp' } })).toBe(false)
    expect((await startGoalPlanning(scheduled, 'Ship goal mode', 'scheduled')).error).toBeUndefined()
  })

  it('lets the owner create, confirm and pause a goal after a shared request was rejected', async () => {
    const session = makeSession({ sessionId: 'shared-owner-session', modelAccessContext: { source: 'shared' } })
    expect((await startGoalPlanning(session, 'nope', 'shared')).error).toContain('QuickForge main chat')
    expect(session.goal).toBeNull()

    await startedGoal(session, 'Ship goal mode')
    await planGoal(session)
    await handleGoalAction(session, 'confirm')
    expect(session.goal.status).toBe('running')
    await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalled())
    session.agent.state.isStreaming = true
    const paused = await handleGoalAction(session, 'pause')
    expect(paused.status).toBe('pausing')
    session.agent.state.isStreaming = false
    await finishGoalRun(session, { status: 'idle' })
    expect(session.goal.status).toBe('paused')
  })

  it('allows concurrent goal starts in different sessions', async () => {
    const a = makeSession({ sessionId: 'goal-concurrent-a' })
    const b = makeSession({ sessionId: 'goal-concurrent-b' })
    const results = await Promise.all([startGoalPlanning(a, 'A'), startGoalPlanning(b, 'B')])
    expect(results.map((result) => result.error)).toEqual([undefined, undefined])
    expect(a.goal).toMatchObject({ objective: 'A', status: 'planning', sessionId: 'goal-concurrent-a' })
    expect(b.goal).toMatchObject({ objective: 'B', status: 'planning', sessionId: 'goal-concurrent-b' })
    expect(a.goal.id).not.toBe(b.goal.id)
  })

  it('allows two projectIds on the same workspace path to start one goal each', async () => {
    const a = makeSession({
      sessionId: 'goal-path-a',
      scope: 'project',
      projectId: 'p1',
      projectContext: { workspaceRoot: 'C:/ws/shared' },
    })
    const b = makeSession({
      sessionId: 'goal-path-b',
      scope: 'project',
      projectId: 'p2',
      projectContext: { workspaceRoot: 'c:\\ws\\shared' },
    })
    expect((await startGoalPlanning(a, 'A')).error).toBeUndefined()
    expect((await startGoalPlanning(b, 'B')).error).toBeUndefined()
    expect(b.goal).toMatchObject({ objective: 'B', status: 'planning', sessionId: 'goal-path-b' })
    expect(a.goal.id).not.toBe(b.goal.id)
  })

  it('serializes two concurrent goal starts on the same session to exactly one goal', async () => {
    const session = makeSession()
    const results = await Promise.all([startGoalPlanning(session, 'first'), startGoalPlanning(session, 'second')])
    const failures = results.filter((result) => result.error)
    expect(failures).toHaveLength(1)
    expect(failures[0].error).toContain('already has an active goal')
    expect(results.filter((result) => result.commandPrompt)).toHaveLength(1)
    expect(session.goal).toMatchObject({ status: 'planning', sessionId: session.sessionId })
    expect(['first', 'second']).toContain(session.goal.objective)
    expect(mocks.persistSession).toHaveBeenCalledTimes(1)
  })
})
