import { afterEach, beforeEach, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  persistSession: vi.fn(async () => ({ id: 'persisted' })),
  emitSessionEvent: vi.fn(),
  refreshTools: vi.fn(async () => {}),
  refreshRuntime: vi.fn(async () => {}),
  pendingApproval: vi.fn(() => null),
  pendingAsk: vi.fn(() => null),
  pendingTools: vi.fn(() => []),
  resolveGoalMaxIterations: vi.fn(async () => 20),
}))

vi.mock('../../../server/agent-persistence.mjs', () => ({ persistSession: mocks.persistSession }))
vi.mock('../../../server/agent-session-events.mjs', async () => ({
  agentEvents: new (await import('node:events')).EventEmitter(),
  emitSessionEvent: mocks.emitSessionEvent,
  runtimePendingToolCalls: mocks.pendingTools,
}))
vi.mock('../../../server/approval-store.mjs', () => ({ getPendingApprovalForSession: mocks.pendingApproval }))
vi.mock('../../../server/ask-store.mjs', () => ({ getPendingAskForSession: mocks.pendingAsk }))
vi.mock('../../../server/tools/definitions.mjs', () => ({
  goalReportTool: { name: 'goal_report', label: 'Report goal progress', description: 'x', parameters: {} },
}))
vi.mock('../../../server/agent-profile-schema.mjs', () => ({
  normalizeCapabilityPolicy: (value, tools = []) => (
    value || (tools.includes('write_file') ? 'code-edit' : 'readonly-research')
  ),
}))
vi.mock('../../../server/goal-settings.mjs', () => ({ resolveGoalMaxIterations: mocks.resolveGoalMaxIterations }))
vi.mock('../../../server/utils/logger.mjs', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

const { agentSessions } = await import('../../../server/agent-session-store.mjs')
const { agentEvents } = await import('../../../server/agent-session-events.mjs')
const goalState = await import('../../../server/agent-goal-state.mjs')
const runner = await import('../../../server/agent-goal-runner.mjs')

const {
  beginGoalRun,
  clearTerminalGoal,
  configureGoalRunner,
  createGoalReportTool,
  failGoalRunOnPersist,
  finishGoalRun,
  goalPlanningPrompt,
  goalContinuationPrompt,
  goalPlanningToolBlockReason,
  goalRunSettlementToolBlockReason,
  handleGoalAction,
  isGoalModeAvailable,
  notifyGoalAbort,
  notifyGoalApprovalOutcome,
  notifyGoalApprovalRequested,
  notifyGoalAskOutcome,
  notifyGoalAskRequested,
  recordGoalToolExecution,
  startGoalPlanning,
  stopGoalForSession,
  waitForGoalCompletion,
  hasGoalCompletionWaiter,
} = runner

export {
  mocks,
  agentSessions,
  agentEvents,
  goalState,
  beginGoalRun,
  clearTerminalGoal,
  configureGoalRunner,
  createGoalReportTool,
  failGoalRunOnPersist,
  finishGoalRun,
  goalPlanningPrompt,
  goalContinuationPrompt,
  goalPlanningToolBlockReason,
  goalRunSettlementToolBlockReason,
  handleGoalAction,
  isGoalModeAvailable,
  notifyGoalAbort,
  notifyGoalApprovalOutcome,
  notifyGoalApprovalRequested,
  notifyGoalAskOutcome,
  notifyGoalAskRequested,
  recordGoalToolExecution,
  startGoalPlanning,
  stopGoalForSession,
  waitForGoalCompletion,
  hasGoalCompletionWaiter,
}

export function toolResult(toolCallId, { isError = false, toolName = 'run_command' } = {}) {
  return { role: 'toolResult', toolCallId, toolName, content: [{ type: 'text', text: 'ok' }], isError }
}

/** Real run_command tool result shape: exit info lives in details. */
export function commandResult({ code = 0, signal = null, timedOut = false, aborted = false } = {}) {
  return {
    content: [{ type: 'text', text: 'ok' }],
    details: { code, signal, timedOut, aborted },
  }
}

/** Simulate the manager's tool_execution_end forward for a successful tool. */
export function trustTool(session, toolCallId, { toolName = 'run_command', isError = false, result } = {}) {
  recordGoalToolExecution(session, {
    toolCallId,
    toolName,
    isError,
    result: result ?? (toolName === 'run_command' ? commandResult() : undefined),
  })
}

export function makeSession(overrides = {}) {
  const session = {
    sessionId: 'goal-session-1',
    scope: 'global',
    projectId: null,
    source: null,
    goal: null,
    goalRun: null,
    goalStats: null,
    goalContinuationPending: false,
    goalRunSettling: false,
    goalAbortGeneration: 0,
    goalTerminationKind: null,
    abortPending: false,
    activeCommandName: null,
    activeCommandPermissions: null,
    activeCommandPrompt: null,
    agent: {
      state: { isStreaming: false, messages: [] },
      prompt: vi.fn(async () => {}),
      abort: vi.fn(),
      waitForIdle: vi.fn(async () => {}),
    },
    ...overrides,
  }
  agentSessions.set(session.sessionId, session)
  return session
}

export async function startedGoal(session, objective = 'Ship goal mode') {
  const result = await startGoalPlanning(session, objective)
  expect(result.error).toBeUndefined()
  return result
}

export async function planGoal(session, criteria = [{ description: 'Tests pass', required: true }]) {
  const tool = createGoalReportTool(session)
  await tool.execute('call-plan', { action: 'plan', summary: 'Plan', criteria, scope: ['server/'] })
}

export async function confirmedGoal(session) {
  await startedGoal(session)
  await planGoal(session)
  await handleGoalAction(session, 'confirm')
  await vi.waitFor(() => expect(session.agent.prompt).toHaveBeenCalledTimes(1))
  session.agent.state.isStreaming = false
  session.goalContinuationPending = true
  await finishGoalRun(session, { status: 'idle' })
  session.goalContinuationPending = false
  return session.goal
}

export function resetRunStats(session) {
  session.goalStats = { consecutiveFailures: 0, noProgressRuns: 0, planningAttempts: 0, pauseRequested: false }
}

export function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

export async function completedGoalBody(session, action = 'complete') {
  beginGoalRun(session, 'execution')
  trustTool(session, 'tool-1')
  const result = await createGoalReportTool(session).execute('call-complete', {
    action,
    summary: 'All done',
    evidence: [{ id: 'e1', description: 'tests passed', toolCallId: 'tool-1' }],
    criterionUpdates: [{ id: 'c1', status: 'passed', evidenceIds: ['e1'] }],
  })
  await finishGoalRun(session, { status: 'idle' })
  return result
}

export function extendGoal(session, options = {}) {
  return handleGoalAction(session, 'extend_resume', undefined, null, {
    goalId: session.goal.id, expectedRevision: session.goal.revision, ...options,
  })
}

export async function reportedRun() {
  const session = makeSession()
  await confirmedGoal(session)
  session.agent.state.messages.push({ role: 'assistant', content: 'previous' })
  beginGoalRun(session, 'execution')
  session.agent.state.messages.push({ role: 'user', content: 'continue' }, { role: 'assistant', content: 'done' })
  trustTool(session, 'tool-1')
  const result = await createGoalReportTool(session).execute('complete', {
    action: 'complete', summary: 'done',
    evidence: [{ id: 'e1', description: 'tests', toolCallId: 'tool-1' }],
    criterionUpdates: [{ id: 'c1', status: 'passed', evidenceIds: ['e1'] }],
  })
  expect(JSON.stringify(result)).toContain('submitting complete / waiting for settlement')
  expect(JSON.stringify(result)).toContain('Never claim the goal is completed before')
  return session
}

/** Register shared beforeEach/afterEach mock resets and session cleanup. */
export function setupGoalRunnerHooks() {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.pendingApproval.mockReturnValue(null)
    mocks.pendingAsk.mockReturnValue(null)
    mocks.pendingTools.mockReturnValue([])
    mocks.persistSession.mockResolvedValue({ id: 'persisted' })
    configureGoalRunner({
      beginTurn: () => 'turn-1',
      endTurn: () => {},
      refreshTools: mocks.refreshTools,
      refreshRuntime: mocks.refreshRuntime,
    })
  })

  afterEach(() => {
    for (const session of agentSessions.values()) {
      if (session.agent?.state) session.agent.state.isStreaming = false
      session.abortPending = false
      session.goalContinuationPending = false
      session.goalRunSettling = false
      if (session.goalRun?.watchdog) clearTimeout(session.goalRun.watchdog)
      session.goalRun = null
    }
    agentSessions.clear()
  })
}
