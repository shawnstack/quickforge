import { describe, expect, it } from 'vitest'
import {
  createRecurringTask,
  mocks,
  runTask,
  saveMockRun,
  setupScheduledTaskExecutionHooks,
  waitFor,
} from './helpers/scheduled-tasks-execution-test-helpers.mjs'

setupScheduledTaskExecutionHooks()

describe('scheduled task execution persistence and recovery', () => {
  it('does not rewrite the task store when recurring statuses need no repair', async () => {
    const storage = await import('../../server/storage.mjs')
    const runner = await import('../../server/scheduled-task-runner.mjs')
    storage.atomicUpdate.mockClear()
    storage.readStore.mockClear()

    runner.startScheduledTaskRunner()
    await waitFor(() => storage.readStore.mock.calls.length >= 2, 'initial scheduler reads')
    runner.stopScheduledTaskRunner()

    expect(storage.atomicUpdate).not.toHaveBeenCalled()
  })

  it('keeps the task JSON metadata-only and returns recent runs through the API', async () => {
    mocks.nextAgentMode = 'success'
    mocks.recentRuns.mockImplementation(async () => [{
      id: 'recent',
      status: 'success',
      startedAt: '2026-01-01T00:00:00.000Z',
      result: 'SQLite result',
    }])
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-authoritative')
    const original = mocks.stores.get('scheduled-tasks')['task-authoritative']
    delete original.runs
    mocks.stores.get('scheduled-tasks')['task-authoritative'] = original

    const response = await runTask(routes, 'task-authoritative')
    expect(response.status).toBe(200)
    await waitFor(() => mocks.syncRun.mock.calls.some(([, value, options]) => value.status === 'success' && options.stage === 'terminal'), 'terminal persistence')
    expect(mocks.stores.get('scheduled-tasks')['task-authoritative']).not.toHaveProperty('runs')
    expect(response.body.task.runs).toEqual([expect.objectContaining({ id: 'recent' })])
  })

  it('compensates the created run when active metadata persistence fails', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-created-compensation')
    storage.atomicUpdate.mockRejectedValueOnce(new Error('metadata failed'))

    await expect(runTask(routes, 'task-created-compensation')).rejects.toThrow('metadata failed')
    expect(mocks.deleteRun).toHaveBeenCalledWith('task-created-compensation', expect.any(String))
  })

  it('clears the in-memory active run when the created row cannot be persisted', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    const executor = await import('../../server/scheduled-task-executor.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-created-persist-failure')
    mocks.syncRun.mockImplementationOnce(async () => {
      throw new Error('created sqlite failed')
    })

    await expect(runTask(routes, 'task-created-persist-failure')).rejects.toThrow('created sqlite failed')

    const task = mocks.stores.get('scheduled-tasks')['task-created-persist-failure']
    expect(executor.hasActiveTaskRuns(task)).toBe(false)

    mocks.nextAgentMode = 'success'
    await expect(runTask(routes, 'task-created-persist-failure')).resolves.toMatchObject({ status: 200 })
  })

  it('does not report a successful execution when terminal SQLite persistence fails', async () => {
    mocks.nextAgentMode = 'success'
    mocks.syncRun.mockImplementation(async (_taskId, value, options) => {
      if (options.stage === 'terminal') throw new Error('terminal sqlite failed')
      return value
    })
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-terminal-failure')
    const task = mocks.stores.get('scheduled-tasks')['task-terminal-failure']
    delete task.runs

    const response = await runTask(routes, 'task-terminal-failure')
    expect(response.status).toBe(200)
    await waitFor(() => mocks.syncRun.mock.calls.some(([, value, options]) => value.status === 'failed' && options.stage === 'exception-terminal'), 'failed terminal persistence')
  })

  it('still clears the serial run metadata when the failure row cannot be persisted', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    const executor = await import('../../server/scheduled-task-executor.mjs')
    const agentManager = await import('../../server/agent-manager.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-failure-persist-failure')
    agentManager.runPrompt.mockRejectedValueOnce(new Error('agent dispatch exploded'))
    mocks.syncRun.mockImplementation(async (taskId, run, options) => {
      if (options.stage === 'exception-terminal') throw new Error('exception terminal sqlite failed')
      return saveMockRun(taskId, run)
    })

    const response = await runTask(routes, 'task-failure-persist-failure')
    expect(response.status).toBe(200)
    await waitFor(() => mocks.syncRun.mock.calls.some(([, , options]) => options.stage === 'exception-terminal'), 'exception terminal persistence')

    const task = mocks.stores.get('scheduled-tasks')['task-failure-persist-failure']
    expect(task.currentRunIds).toEqual([])
    expect(executor.hasActiveTaskRuns(task)).toBe(false)

    mocks.syncRun.mockImplementation(async (taskId, run) => saveMockRun(taskId, run))
    mocks.nextAgentMode = 'success'
    await expect(runTask(routes, 'task-failure-persist-failure')).resolves.toMatchObject({ status: 200 })
  })

  it('recovers stale running rows and clears serial active metadata', async () => {
    mocks.listRuns.mockResolvedValue({
      runs: [{ id: 'stale-run', taskId: 'task-stale', status: 'running', trigger: 'schedule', startedAt: '2025-12-31T23:59:00.000Z' }],
      total: 1,
      page: 1,
      pageSize: 200,
    })
    mocks.stores.set('scheduled-tasks', {
      'task-stale': {
        id: 'task-stale', title: 'Stale', instruction: 'x', scheduleType: 'daily', executeTime: '01:00',
        executionMode: 'serial', status: 'running', currentRunId: 'stale-run', currentRunIds: ['stale-run'],
        nextRunAt: '2026-01-01T01:00:00.000Z', updatedAt: '2025-12-31T23:59:00.000Z',
      },
    })
    const runner = await import('../../server/scheduled-task-runner.mjs')
    await runner.recoverStaleScheduledTaskRuns({ now: () => new Date('2026-01-01T00:00:00.000Z') })
    expect(mocks.syncRun).toHaveBeenCalledWith('task-stale', expect.objectContaining({
      id: 'stale-run', status: 'failed', errorMessage: 'Interrupted by previous process shutdown', durationMs: 60_000,
    }), { stage: 'startup-recovery' })
    expect(mocks.stores.get('scheduled-tasks')['task-stale']).toMatchObject({
      status: 'enabled', currentRunId: null, currentRunIds: [],
    })
  })

  it('repairs a completed recurring task with a single store update', async () => {
    mocks.stores.set('scheduled-tasks', {
      'task-repair': {
        id: 'task-repair',
        title: '待修复任务',
        instruction: '执行修复测试',
        scheduleType: 'daily',
        executeTime: '09:00',
        scheduleRule: '每天 09:00',
        status: 'completed',
        nextRunAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        runs: [],
      },
    })
    const storage = await import('../../server/storage.mjs')
    const runner = await import('../../server/scheduled-task-runner.mjs')
    storage.atomicUpdate.mockClear()

    runner.startScheduledTaskRunner()
    await waitFor(() => mocks.stores.get('scheduled-tasks')?.['task-repair']?.status === 'enabled', 'recurring task repair')
    runner.stopScheduledTaskRunner()

    expect(storage.atomicUpdate).toHaveBeenCalledTimes(1)
  })
})
