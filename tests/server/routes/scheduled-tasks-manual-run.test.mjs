import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  executeTask: vi.fn(),
  hasActiveTaskRuns: vi.fn(() => false),
  getTask: vi.fn(),
  hydrateTaskRuns: vi.fn(async (task) => ({ ...task, runs: [] })),
  executionModeFor: vi.fn(() => 'serial'),
  assertScheduledRunsAvailable: vi.fn(),
  loggerError: vi.fn(),
}))

vi.mock('../../../server/scheduled-task-executor.mjs', () => ({
  executeTask: mocks.executeTask,
  hasActiveTaskRuns: mocks.hasActiveTaskRuns,
}))

vi.mock('../../../server/scheduled-runs-maintenance.mjs', () => ({
  assertScheduledRunsAvailable: mocks.assertScheduledRunsAvailable,
}))

vi.mock('../../../server/utils/logger.mjs', () => ({
  logger: {
    error: mocks.loggerError,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('../../../server/scheduled-task-store.mjs', () => ({
  MAX_RUN_HISTORY_PER_TASK: 20,
  calculateNextRun: vi.fn(),
  createId: vi.fn(() => 'id-1'),
  createTaskRecord: vi.fn(),
  executionModeFor: mocks.executionModeFor,
  getTask: mocks.getTask,
  getTaskRuns: vi.fn(),
  getTasks: vi.fn(),
  hydrateTaskRuns: mocks.hydrateTaskRuns,
  hydrateTasksRuns: vi.fn(),
  normalizeTaskInput: vi.fn(),
  persistRun: vi.fn(),
  removeTaskRecord: vi.fn(),
  requestError: (message, statusCode = 400) => Object.assign(new Error(message), { statusCode }),
  scheduleRuleFor: vi.fn(),
  taskRunsService: { deleteTaskRuns: vi.fn() },
  updateTask: vi.fn(),
}))

function mockResponse() {
  return {
    status: undefined,
    headers: {},
    body: undefined,
    writeHead(status, headers = {}) {
      this.status = status
      this.headers = headers
    },
    end(payload = '') {
      this.body = payload ? JSON.parse(payload) : undefined
    },
  }
}

describe('scheduled tasks manual run route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.hasActiveTaskRuns.mockReturnValue(false)
    mocks.executionModeFor.mockReturnValue('serial')
    mocks.getTask.mockResolvedValue({
      id: 'task-1',
      title: 'Manual task',
      executionMode: 'serial',
      status: 'enabled',
    })
  })

  it('settles immediately when executeTask resolves early without invoking onStarted', async () => {
    const { handleScheduledTasksApi } = await import('../../../server/routes/scheduled-tasks.mjs')
    mocks.executeTask.mockResolvedValueOnce(undefined)

    const res = mockResponse()
    const requestPromise = handleScheduledTasksApi(
      { method: 'POST', headers: {} },
      res,
      new URL('http://localhost/api/scheduled-tasks/task-1/run'),
    )
    const outcome = await Promise.race([
      requestPromise.then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 150)),
    ])

    expect(outcome).toBe('settled')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, task: { id: 'task-1' } })
  })

  it('returns as soon as onStarted fires even if executeTask continues in background', async () => {
    const { handleScheduledTasksApi } = await import('../../../server/routes/scheduled-tasks.mjs')
    let rejectBackground
    mocks.executeTask.mockImplementationOnce((_task, _trigger, onStarted) => {
      onStarted()
      return new Promise((_resolve, reject) => {
        rejectBackground = reject
      })
    })

    const res = mockResponse()
    await handleScheduledTasksApi(
      { method: 'POST', headers: {} },
      res,
      new URL('http://localhost/api/scheduled-tasks/task-1/run'),
    )

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, task: { id: 'task-1' } })

    rejectBackground(new Error('background failure'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.loggerError).toHaveBeenCalled()
  })

  it('propagates errors when executeTask rejects before onStarted', async () => {
    const { handleScheduledTasksApi } = await import('../../../server/routes/scheduled-tasks.mjs')
    mocks.executeTask.mockRejectedValueOnce(new Error('boom before start'))

    await expect(handleScheduledTasksApi(
      { method: 'POST', headers: {} },
      mockResponse(),
      new URL('http://localhost/api/scheduled-tasks/task-1/run'),
    )).rejects.toThrow('boom before start')
  })
})
