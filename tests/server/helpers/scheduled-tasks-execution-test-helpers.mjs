import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mocks = vi.hoisted(() => ({
  sessions: new Map(),
  eventBuses: new Map(),
  stores: new Map(),
  runs: new Map(),
  runSeq: 0,
  nextAgentMode: 'timeout',
  abortRun: vi.fn(),
  agentEvents: null,
  syncRun: vi.fn(async () => null),
  deleteTaskRuns: vi.fn(async () => 0),
  listRuns: vi.fn(async () => ({ runs: [], total: 0, page: 1, pageSize: 10 })),
  recentRuns: vi.fn(async () => []),
  deleteRun: vi.fn(async () => true),
  runtimeHooks: null,
}))

function runRowKey(taskId, runId) {
  return `${taskId}\u0000${runId}`
}

/** Mirrors repository.upsert so repeated stage updates keep original insertion order. */
export function saveMockRun(taskId, run) {
  const key = runRowKey(taskId, run.id)
  const existing = mocks.runs.get(key)
  const seq = existing ? existing.seq : (mocks.runSeq += 1)
  mocks.runs.set(key, { taskId, seq, run: structuredClone(run) })
  return structuredClone(run)
}

export function mockRunsFor(taskId, { limit } = {}) {
  const rows = [...mocks.runs.values()]
    .filter((row) => row.taskId === taskId)
    .sort((a, b) => b.seq - a.seq)
  return (limit ? rows.slice(0, limit) : rows).map((row) => structuredClone(row.run))
}

export function removeMockRun(taskId, runId) {
  return mocks.runs.delete(runRowKey(taskId, runId))
}

export function removeMockTaskRuns(taskId) {
  let removed = 0
  for (const [key, row] of mocks.runs) {
    if (row.taskId !== taskId) continue
    mocks.runs.delete(key)
    removed += 1
  }
  return removed
}

export function mockListRuns({ taskId, taskIds, status, page, pageSize } = {}) {
  const currentPage = Math.max(1, Number(page) || 1)
  const currentPageSize = Math.max(1, Number(pageSize) || 10)
  let rows = [...mocks.runs.values()]
  if (taskId) rows = rows.filter((row) => row.taskId === taskId)
  if (taskIds) rows = rows.filter((row) => taskIds.includes(row.taskId))
  if (status) rows = rows.filter((row) => row.run.status === status)
  rows.sort((a, b) => b.seq - a.seq)
  const start = (currentPage - 1) * currentPageSize
  return {
    runs: rows.slice(start, start + currentPageSize).map((row) => ({ ...structuredClone(row.run), taskId: row.taskId })),
    total: rows.length,
    page: currentPage,
    pageSize: currentPageSize,
  }
}

/** Joins task metadata and hydrated runs the same way the API layer does. */
export function storeSnapshot(name) {
  const data = structuredClone(mocks.stores.get(name) || {})
  if (name === 'scheduled-tasks') {
    for (const [taskId, task] of Object.entries(data)) task.runs = mockRunsFor(taskId)
  }
  return data
}

vi.mock('../../../server/scheduled-task-runs-service.mjs', () => ({
  createScheduledTaskRunsService: vi.fn(() => ({
    syncRun: mocks.syncRun,
    deleteTaskRuns: mocks.deleteTaskRuns,
    deleteRun: mocks.deleteRun,
    listRuns: mocks.listRuns,
    recentRuns: mocks.recentRuns,
    getDiagnostics: vi.fn(() => ({})),
  })),
}))

vi.mock('../../../server/scheduled-runs-maintenance.mjs', () => ({
  assertScheduledRunsAvailable: vi.fn(),
  canStartScheduledRun: vi.fn(() => true),
  configureScheduledRunsRuntimeHooks: vi.fn((hooks) => { mocks.runtimeHooks = hooks }),
}))

vi.mock('../../../server/storage.mjs', () => ({
  storageDir: path.join(process.env.QUICKFORGE_DATA_DIR, 'storage'),
  ensureStorage: vi.fn(async () => {}),
  readStore: vi.fn(async (name) => storeSnapshot(name)),
  atomicUpdate: vi.fn(async (name, updater) => {
    const current = structuredClone(mocks.stores.get(name) || {})
    const next = await updater(current)
    mocks.stores.set(name, structuredClone(next))
    return structuredClone(next)
  }),
}))

vi.mock('../../../server/custom-commands.mjs', () => ({ parseInternalCommandInvocation: vi.fn(() => null) }))
vi.mock('../../../server/goal/engine.mjs', () => ({ sessionGoal: vi.fn(() => null), waitForGoalCompletion: vi.fn() }))

vi.mock('../../../server/agent-manager.mjs', async () => {
  const { EventEmitter } = await import('node:events')
  mocks.agentEvents = new EventEmitter()

  function eventBusFor(sessionId) {
    let eventBus = mocks.eventBuses.get(sessionId)
    if (!eventBus) {
      eventBus = new EventEmitter()
      mocks.eventBuses.set(sessionId, eventBus)
    }
    return eventBus
  }

  return {
    agentEvents: mocks.agentEvents,
    getSessionEventBus: vi.fn((sessionId) => eventBusFor(sessionId)),
    runPrompt: vi.fn((sessionId, message) => {
      const session = mocks.sessions.get(sessionId)
      expect(session.agent.state.messages).toEqual([])
      session.agent.state.messages.push(message)
      if (mocks.nextAgentMode === 'dispatched') return { sessionId, status: 'running' }
      return session.agent.continue()
    }),
    createAgent: vi.fn(async (sessionId, options) => {
      let settleContinue
      const continuePromise = new Promise((resolve, reject) => {
        settleContinue = { resolve, reject }
      })
      const agent = {
        state: { messages: [], errorMessage: undefined },
        continue: vi.fn(async () => {
          if (mocks.nextAgentMode === 'success') {
            const assistantMessage = {
              role: 'assistant',
              content: [{ type: 'text', text: '正常完成结果' }],
            }
            agent.state.messages = [...agent.state.messages, assistantMessage]
            eventBusFor(sessionId).emit('agent_event', {
              type: 'agent_end',
              status: 'idle',
              messages: agent.state.messages,
            })
            return
          }
          return continuePromise
        }),
        abort: vi.fn(() => settleContinue.reject(new Error('Scheduled task aborted'))),
        waitForIdle: vi.fn(async () => {}),
        resolveContinue: () => settleContinue.resolve(),
      }
      const session = {
        sessionId,
        agent,
        status: 'idle',
        scope: options.scope,
        projectId: options.projectId,
        createdAt: new Date().toISOString(),
      }
      mocks.sessions.set(sessionId, session)
      return session
    }),
    abortRun: mocks.abortRun,
  }
})

vi.mock('../../../server/agent-profiles.mjs', () => ({
  getAgentProfile: vi.fn(async () => ({
    id: 'timeout-agent',
    label: 'Timeout Agent',
    maxRuntimeMs: 1000,
  })),
  agentProfileSnapshot: vi.fn((profile) => ({ id: profile.id, label: profile.label })),
}))

vi.mock('../../../server/model-catalog.mjs', () => ({
  resolveModelBinding: vi.fn(async () => ({ model: { id: 'test', provider: 'test' }, modelRef: { id: 'test', provider: 'test' } })),
}))

vi.mock('../../../server/project-config.mjs', () => ({
  readProjectConfig: vi.fn(async () => ({ projects: [] })),
  projectContextFromId: vi.fn(),
}))

export { mocks }

export function mockResponse() {
  return {
    status: null,
    body: null,
    writeHead(status) {
      this.status = status
    },
    end(body) {
      this.body = body ? JSON.parse(body) : null
    },
  }
}

export async function waitFor(predicate, message = 'condition') {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const value = await predicate()
    if (value) return value
    await vi.advanceTimersByTimeAsync(0)
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error(`Timed out waiting for ${message}`)
}

export async function createRecurringTask(storage, taskId = 'task-lifecycle', executionMode = 'serial') {
  const now = new Date().toISOString()
  const task = {
    id: taskId,
    title: '生命周期任务',
    instruction: '执行生命周期测试',
    scheduleType: 'daily',
    executeTime: '09:00',
    scheduleRule: '每天 09:00',
    executionMode,
    agentId: 'timeout-agent',
    status: 'enabled',
    createdAt: now,
    updatedAt: now,
    nextRunAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    runs: [],
  }
  await storage.atomicUpdate('scheduled-tasks', (data) => {
    data[taskId] = task
    return data
  })
  return task
}

export async function runTask(routes, taskId) {
  const response = mockResponse()
  await routes.handleScheduledTasksApi(
    { method: 'POST' },
    response,
    new URL(`http://localhost/api/scheduled-tasks/${taskId}/run`),
  )
  return response
}

/** Registers isolated temp dirs, fake timers, and mock resets for scheduled task execution suites. */
export function setupScheduledTaskExecutionHooks() {
  let tempDir
  let fixtureRoot
  let previousDataDir
  let previousHome
  let previousUserProfile

  beforeAll(async () => {
    fixtureRoot = await fs.mkdtemp(path.join(process.cwd(), '.tmp-scheduled-execution-'))
    previousHome = process.env.HOME
    previousUserProfile = process.env.USERPROFILE
    process.env.HOME = fixtureRoot
    process.env.USERPROFILE = fixtureRoot
    vi.spyOn(os, 'homedir').mockReturnValue(fixtureRoot)
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    await fs.rm(fixtureRoot, { recursive: true, force: true })
  })

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(fixtureRoot, 'case-'))
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    process.env.QUICKFORGE_DATA_DIR = tempDir
    mocks.sessions.clear()
    mocks.eventBuses.clear()
    mocks.stores.clear()
    mocks.runs.clear()
    mocks.runSeq = 0
    mocks.nextAgentMode = 'timeout'
    mocks.runtimeHooks = null
    mocks.recentRuns.mockReset()
    mocks.recentRuns.mockImplementation(async (taskId, limit = 5) => mockRunsFor(taskId, { limit }))
    mocks.deleteRun.mockReset()
    mocks.deleteRun.mockImplementation(async (taskId, runId) => removeMockRun(taskId, runId))
    mocks.abortRun.mockReset()
    mocks.syncRun.mockReset()
    mocks.syncRun.mockImplementation(async (taskId, run) => saveMockRun(taskId, run))
    mocks.deleteTaskRuns.mockReset()
    mocks.deleteTaskRuns.mockImplementation(async (taskId) => removeMockTaskRuns(taskId))
    mocks.listRuns.mockReset()
    mocks.listRuns.mockImplementation(async (filters) => mockListRuns(filters))
    mocks.abortRun.mockImplementation(async (sessionId) => {
      const session = mocks.sessions.get(sessionId)
      session.agent.abort()
      await session.agent.waitForIdle()
      session.status = 'aborted'
      mocks.eventBuses.get(sessionId)?.emit('agent_event', {
        type: 'agent_end',
        status: 'aborted',
        messages: session.agent.state.messages,
      })
      return { sessionId, aborted: true }
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    vi.resetModules()
  })

  afterEach(async () => {
    vi.useRealTimers()
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    vi.resetModules()
    await fs.rm(tempDir, { recursive: true, force: true })
  })
}
