import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mockResponse,
  mocks,
  setupScheduledTaskExecutionHooks,
  storeSnapshot,
  waitFor,
} from './helpers/scheduled-tasks-execution-test-helpers.mjs'

setupScheduledTaskExecutionHooks()

describe('scheduled task scheduler ticks', () => {
  let routes
  let runner
  const minuteMs = 60000
  const anchor = new Date('2026-01-01T00:00:00.000Z').getTime()
  const taskId = 'tick-cadence'
  const rawTask = () => mocks.stores.get('scheduled-tasks')[taskId]
  const currentTask = () => storeSnapshot('scheduled-tasks')[taskId]

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(anchor)
    routes = await import('../../server/routes/scheduled-tasks.mjs')
    runner = await import('../../server/scheduled-task-runner.mjs')
    mocks.stores.set('scheduled-tasks', { [taskId]: {
      id: taskId, title: 'cadence', instruction: 'run', scheduleType: 'interval',
      intervalValue: 1, intervalUnit: 'minute', executeAt: new Date(anchor).toISOString(),
      nextRunAt: new Date(anchor).toISOString(), scheduleRule: '每隔 1 分钟',
      executionMode: 'serial', status: 'enabled', runs: [],
    } })
  })

  afterEach(() => runner.stopScheduledTaskRunner())

  async function waitForRun(count) {
    return waitFor(() => {
      const task = currentTask()
      const sessionId = task.runs[0]?.sessionId
      return task.runs.length === count && mocks.eventBuses.get(sessionId)?.listenerCount('agent_event') === 1 ? task.runs[0] : null
    }, `scheduled run ${count}`)
  }

  async function finish(run) {
    const session = mocks.sessions.get(run.sessionId)
    const messages = [{ role: 'assistant', content: [{ type: 'text', text: 'finished' }] }]
    session.agent.state.messages = messages
    mocks.eventBuses.get(run.sessionId).emit('agent_event', { type: 'agent_end', status: 'idle', messages })
    session.agent.resolveContinue()
    await waitFor(() => currentTask().runs.find((value) => value.id === run.id)?.status === 'success', 'scheduled completion')
  }

  async function action(name) {
    const response = mockResponse()
    await routes.handleScheduledTasksApi({ method: 'POST' }, response, new URL(`http://localhost/api/scheduled-tasks/${taskId}/${name}`))
    expect(response.status).toBe(200)
    return response.body.task
  }

  it('advances parallel schedule slots at start and preserves cadence across overlapping completions', async () => {
    rawTask().executionMode = 'parallel'
    runner.startScheduledTaskRunner()
    const first = await waitForRun(1)
    expect(first).toMatchObject({ trigger: 'schedule', scheduledAt: new Date(anchor).toISOString(), status: 'running' })
    expect(currentTask().nextRunAt).toBe(new Date(anchor + minuteMs).toISOString())

    await vi.advanceTimersByTimeAsync(30000)
    expect(currentTask().runs).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(30000)
    const second = await waitForRun(2)
    expect(second).toMatchObject({ trigger: 'schedule', scheduledAt: new Date(anchor + minuteMs).toISOString() })
    expect(currentTask().currentRunIds).toHaveLength(2)
    const nextRunAt = new Date(anchor + 2 * minuteMs).toISOString()
    expect(currentTask().nextRunAt).toBe(nextRunAt)
    await finish(first)
    expect(currentTask().currentRunIds).toEqual([second.id])
    expect(currentTask().nextRunAt).toBe(nextRunAt)
    await finish(second)
    expect(currentTask().currentRunIds).toEqual([])
    expect(currentTask().nextRunAt).toBe(nextRunAt)
    expect(currentTask().runs).toHaveLength(2)
  })

  it('skips elapsed slots after a long serial run instead of replaying or drifting', async () => {
    runner.startScheduledTaskRunner()
    const first = await waitForRun(1)
    await vi.advanceTimersByTimeAsync(150000)
    expect(currentTask().runs).toHaveLength(1)
    expect(currentTask().nextRunAt).toBe(new Date(anchor).toISOString())
    await finish(first)
    expect(currentTask().nextRunAt).toBe(new Date(anchor + 3 * minuteMs).toISOString())
    await vi.advanceTimersByTimeAsync(29999)
    expect(currentTask().runs).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    const second = await waitForRun(2)
    expect(second).toMatchObject({ trigger: 'schedule', scheduledAt: new Date(anchor + 3 * minuteMs).toISOString() })
    await finish(second)
    expect(currentTask().nextRunAt).toBe(new Date(anchor + 4 * minuteMs).toISOString())
  })

  it.each(['serial', 'parallel'])('does not replay missed %s interval slots on pause/resume', async (executionMode) => {
    rawTask().executionMode = executionMode
    rawTask().nextRunAt = new Date(anchor + minuteMs).toISOString()
    await action('pause')
    runner.startScheduledTaskRunner()
    await vi.advanceTimersByTimeAsync(150000)
    expect(currentTask().runs).toHaveLength(0)
    const resumed = await action('resume')
    expect(resumed.nextRunAt).toBe(new Date(anchor + 3 * minuteMs).toISOString())
    await vi.advanceTimersByTimeAsync(29999)
    expect(currentTask().runs).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    const run = await waitForRun(1)
    expect(run).toMatchObject({ trigger: 'schedule', scheduledAt: resumed.nextRunAt })
    await finish(run)
    expect(currentTask().nextRunAt).toBe(new Date(anchor + 4 * minuteMs).toISOString())
  })

  it('continues scheduling historical clipped cron ranges after execution and resume', async () => {
    const due = new Date(2026, 0, 5, 9)
    vi.setSystemTime(due)
    Object.assign(rawTask(), { scheduleType: 'cron', cronExpression: '0 9 * * 0-7', nextRunAt: due.toISOString() })
    runner.startScheduledTaskRunner()
    const run = await waitForRun(1)
    await finish(run)
    expect(currentTask()).toMatchObject({ status: 'enabled', nextRunAt: new Date(2026, 0, 6, 9).toISOString() })
    await action('pause')
    vi.setSystemTime(new Date(2026, 0, 8, 10))
    const resumed = await action('resume')
    expect(resumed.nextRunAt).toBe(new Date(2026, 0, 9, 9).toISOString())
    await vi.advanceTimersByTimeAsync(30000)
    expect(currentTask().runs).toHaveLength(1)
  })
})
