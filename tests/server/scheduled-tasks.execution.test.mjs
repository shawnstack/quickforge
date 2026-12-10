import { describe, expect, it, vi } from 'vitest'
import {
  createRecurringTask,
  mocks,
  runTask,
  setupScheduledTaskExecutionHooks,
  waitFor,
} from './helpers/scheduled-tasks-execution-test-helpers.mjs'

setupScheduledTaskExecutionHooks()

describe('scheduled task execution lifecycle', () => {
  it('dispatches once through runPrompt and captures synchronous agent_end', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    const manager = await import('../../server/agent-manager.mjs')
    manager.runPrompt.mockClear()
    await createRecurringTask(storage)
    mocks.nextAgentMode = 'success'

    const response = await runTask(routes, 'task-lifecycle')
    const sessionId = response.body.task.lastSessionId
    const task = await waitFor(async () => {
      const current = (await storage.readStore('scheduled-tasks'))['task-lifecycle']
      return current.runs[0]?.status === 'success' ? current : null
    }, 'synchronous completion')

    expect(manager.runPrompt).toHaveBeenCalledExactlyOnceWith(sessionId, {
      role: 'user',
      content: [{ type: 'text', text: '执行生命周期测试' }],
      timestamp: expect.any(Number),
    }, [], null, null, { source: 'scheduled' })
    expect(mocks.sessions.get(sessionId).agent.state.messages.filter((message) => message.role === 'user')).toHaveLength(1)
    expect(task.runs[0].aiResult).toBe('正常完成结果')
    expect(mocks.eventBuses.get(sessionId).listenerCount('agent_event')).toBe(0)
  })

  it('waits for agent_end after runPrompt returns from dispatch', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await createRecurringTask(storage)
    mocks.nextAgentMode = 'dispatched'

    const response = await runTask(routes, 'task-lifecycle')
    const sessionId = response.body.task.lastSessionId
    const eventBus = mocks.eventBuses.get(sessionId)
    await waitFor(() => eventBus?.listenerCount('agent_event') === 1)
    await vi.advanceTimersByTimeAsync(0)
    expect((await storage.readStore('scheduled-tasks'))['task-lifecycle'].runs[0].status).toBe('running')

    const messages = [{ role: 'assistant', content: [{ type: 'text', text: 'delayed completion' }] }]
    eventBus.emit('agent_event', { type: 'agent_end', messages })
    await waitFor(async () => (await storage.readStore('scheduled-tasks'))['task-lifecycle'].runs[0].status === 'success')
    expect((await storage.readStore('scheduled-tasks'))['task-lifecycle'].runs[0].aiResult).toBe('delayed completion')
    expect(eventBus.listenerCount('agent_event')).toBe(0)
  })

  it.each(['serial', 'parallel'])('keeps interval cadence after a %s run finishes', async (executionMode) => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    const anchor = Date.now() - 5 * 60000
    await storage.atomicUpdate('scheduled-tasks', (data) => ({ ...data, cadence: {
      id: 'cadence', title: 'cadence', instruction: 'run', scheduleType: 'interval',
      intervalValue: 2, intervalUnit: 'minute', executeAt: new Date(anchor).toISOString(),
      nextRunAt: new Date(anchor + 4 * 60000).toISOString(), scheduleRule: '每隔 2 分钟',
      executionMode, status: 'enabled', runs: [],
    } }))
    mocks.nextAgentMode = 'success'
    expect((await runTask(routes, 'cadence')).status).toBe(200)
    const task = await waitFor(async () => {
      const current = (await storage.readStore('scheduled-tasks')).cadence
      return current.runs[0]?.status === 'success' ? current : null
    })
    expect(new Date(task.nextRunAt).getTime()).toBe(anchor + 6 * 60000)
    expect(task.status).toBe('enabled')
  })

  it('aborts timed out runs and clears listeners and active run state', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage)

    const response = await runTask(routes, 'task-lifecycle')
    expect(response.status).toBe(200)

    const sessionId = response.body.task.lastSessionId
    const eventBus = mocks.eventBuses.get(sessionId)
    await waitFor(() => eventBus?.listenerCount('agent_event') === 1, 'scheduled task listener')

    await vi.advanceTimersByTimeAsync(1000)

    await waitFor(async () => {
      const task = (await storage.readStore('scheduled-tasks'))['task-lifecycle']
      return task?.runs?.[0]?.status === 'failed' ? task : null
    }, 'timed out task persistence')

    const task = (await storage.readStore('scheduled-tasks'))['task-lifecycle']
    expect(mocks.abortRun).toHaveBeenCalledOnce()
    expect(mocks.abortRun).toHaveBeenCalledWith(sessionId)
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    expect(task.currentRunId).toBeNull()
    expect(task.currentRunIds).toEqual([])
    expect(task.runs[0]).toMatchObject({
      status: 'failed',
      errorMessage: '执行超时',
    })
    expect(task.status).toBe('paused')

    mocks.nextAgentMode = 'success'
    await expect(runTask(routes, 'task-lifecycle')).resolves.toMatchObject({ status: 200 })
    await waitFor(async () => {
      const current = (await storage.readStore('scheduled-tasks'))['task-lifecycle']
      return current?.runs?.[0]?.status === 'success'
    }, 'second task run completion')
  })

  it('preserves a concurrently started parallel run when the first run finishes', async () => {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-parallel', 'parallel')

    const firstResponse = await runTask(routes, 'task-parallel')
    const firstSessionId = firstResponse.body.task.lastSessionId
    await waitFor(() => mocks.eventBuses.get(firstSessionId)?.listenerCount('agent_event') === 1, 'first parallel listener')
    vi.setSystemTime(new Date(Date.now() + 1))
    const firstRunMs = Date.now()
    await new Promise((resolve) => {
      const tick = () => (Date.now() > firstRunMs ? resolve() : setImmediate(tick))
      tick()
    })
    const secondResponse = await runTask(routes, 'task-parallel')
    const secondSessionId = secondResponse.body.task.lastSessionId
    await waitFor(() => mocks.eventBuses.get(secondSessionId)?.listenerCount('agent_event') === 1, 'second parallel listener')

    const finish = (sessionId) => {
      const session = mocks.sessions.get(sessionId)
      const messages = [{ role: 'assistant', content: [{ type: 'text', text: `${sessionId} 完成` }] }]
      session.agent.state.messages = messages
      mocks.eventBuses.get(sessionId).emit('agent_event', { type: 'agent_end', status: 'idle', messages })
      session.agent.resolveContinue()
    }
    finish(firstSessionId)
    await new Promise((resolve) => setImmediate(resolve))
    await waitFor(async () => (await storage.readStore('scheduled-tasks'))['task-parallel']?.currentRunIds?.length === 1, 'first parallel completion')

    const duringSecond = (await storage.readStore('scheduled-tasks'))['task-parallel']
    expect(duringSecond.currentRunIds).toContain(secondResponse.body.task.currentRunId)
    finish(secondSessionId)
    const completed = await waitFor(async () => {
      const current = (await storage.readStore('scheduled-tasks'))['task-parallel']
      return current?.runs?.filter((run) => run.status === 'success').length === 2 ? current : null
    }, 'second parallel completion')
    expect(completed.currentRunIds).toEqual([])
    expect(completed.status).toBe('enabled')
  })

  it('finishes cleanup even when abortRun never settles', async () => {
    mocks.abortRun.mockImplementationOnce(() => new Promise(() => {}))
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-stuck-abort')

    const response = await runTask(routes, 'task-stuck-abort')
    const sessionId = response.body.task.lastSessionId
    await waitFor(() => mocks.eventBuses.get(sessionId)?.listenerCount('agent_event') === 1, 'scheduled task listener')

    await vi.advanceTimersByTimeAsync(3000)

    const task = await waitFor(async () => {
      const current = (await storage.readStore('scheduled-tasks'))['task-stuck-abort']
      return current?.runs?.[0]?.status === 'failed' ? current : null
    }, 'stuck abort task persistence')
    expect(task.currentRunIds).toEqual([])
    expect(mocks.eventBuses.get(sessionId).listenerCount('agent_event')).toBe(0)
  })

  it('preserves the normal successful result and does not abort', async () => {
    mocks.nextAgentMode = 'success'
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.ensureStorage()
    await createRecurringTask(storage, 'task-success')

    const response = await runTask(routes, 'task-success')
    expect(response.status).toBe(200)

    const task = await waitFor(async () => {
      const current = (await storage.readStore('scheduled-tasks'))['task-success']
      return current?.runs?.[0]?.status === 'success' ? current : null
    }, 'successful task persistence')

    expect(mocks.abortRun).not.toHaveBeenCalled()
    expect(task.status).toBe('enabled')
    expect(task.currentRunId).toBeNull()
    expect(task.currentRunIds).toEqual([])
    expect(task.runs[0]).toMatchObject({
      status: 'success',
      aiResult: '正常完成结果',
      result: '正常完成结果',
    })
    expect(mocks.syncRun.mock.calls.map(([taskId, persistedRun, options]) => ({
      taskId,
      status: persistedRun.status,
      stage: options.stage,
    }))).toEqual([
      { taskId: 'task-success', status: 'running', stage: 'created' },
      { taskId: 'task-success', status: 'running', stage: 'resolved' },
      { taskId: 'task-success', status: 'success', stage: 'terminal' },
    ])
    expect(mocks.eventBuses.get(task.lastSessionId).listenerCount('agent_event')).toBe(0)
  })
})
