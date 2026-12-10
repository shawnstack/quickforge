import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  mockResponse,
  mocks,
  setupScheduledTaskExecutionHooks,
} from './helpers/scheduled-tasks-execution-test-helpers.mjs'

setupScheduledTaskExecutionHooks()

describe('scheduled task manual schedule API', () => {
  async function edit(task, patch) {
    const storage = await import('../../server/storage.mjs')
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    await storage.atomicUpdate('scheduled-tasks', (data) => ({ ...data, [task.id]: task }))
    const req = Readable.from([Buffer.from(JSON.stringify({ task: patch }))])
    req.method = 'PUT'
    const response = mockResponse()
    await routes.handleScheduledTasksApi(req, response, new URL(`http://localhost/api/scheduled-tasks/${task.id}`))
    return response.body.task
  }
  const baseTask = () => ({ id: 'manual', title: 'task', instruction: 'do work', scheduleType: 'daily', executeTime: '09:00', status: 'paused', runs: [] })

  it.each(['once', 'interval', 'daily', 'weekly', 'monthly', 'cron'])('creates %s directly through POST', async (scheduleType) => {
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    const task = { ...baseTask(), scheduleType, executeAt: new Date(Date.now() + 3600000).toISOString(), intervalValue: 30, intervalUnit: 'minute', weekDays: [1, 3], monthDay: 31, cronExpression: '0 9 * * 1,3' }
    const req = Readable.from([Buffer.from(JSON.stringify({ task }))])
    req.method = 'POST'
    const response = mockResponse()
    await routes.handleScheduledTasksApi(req, response, new URL('http://localhost/api/scheduled-tasks'))
    expect(response.status).toBe(200)
    expect(response.body.task.scheduleType).toBe(scheduleType)
    expect(new Date(response.body.task.nextRunAt).getTime()).toBeGreaterThan(Date.now())
    if (scheduleType !== 'cron') expect(response.body.task.cronExpression).toBeUndefined()
    if (scheduleType !== 'interval') expect(response.body.task.intervalValue).toBeUndefined()
  })

  it.each([
    { scheduleType: 'interval', intervalValue: 150000000000, intervalUnit: 'minute' },
    { scheduleType: 'cron', cronExpression: '0 9 * * 0-7' },
    { scheduleType: 'cron', cronExpression: '0 9 * * 1,7' },
  ])('rejects invalid new schedules before persistence: %j', async (schedule) => {
    const routes = await import('../../server/routes/scheduled-tasks.mjs')
    const task = { ...baseTask(), ...schedule, executeAt: new Date(Date.now() + 3600000).toISOString() }
    const req = Readable.from([Buffer.from(JSON.stringify({ task }))])
    req.method = 'POST'
    await expect(routes.handleScheduledTasksApi(req, mockResponse(), new URL('http://localhost/api/scheduled-tasks'))).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.stores.get('scheduled-tasks')).toBeUndefined()
  })

  it('keeps unchanged historical cron editable but validates a replacement strictly', async () => {
    const legacy = { ...baseTask(), scheduleType: 'cron', cronExpression: '0 9 * * 0-7' }
    const renamed = await edit(legacy, { title: 'renamed', cronExpression: legacy.cronExpression })
    expect(renamed.cronExpression).toBe(legacy.cronExpression)
    expect(new Date(renamed.nextRunAt).getTime()).toBeGreaterThan(Date.now())
    await expect(edit(renamed, { cronExpression: '0 10 * * 0-7' })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('saves structured intervals, preserves past anchors on edit, and clears stale cron/calendar fields', async () => {
    const executeAt = new Date(Date.now() + 3600000).toISOString()
    const task = await edit({ ...baseTask(), cronExpression: '0 9 * * *', weekDays: [1] }, { scheduleType: 'interval', intervalValue: 2, intervalUnit: 'hour', executeAt, enabled: false })
    expect(task).toMatchObject({ scheduleType: 'interval', intervalValue: 2, intervalUnit: 'hour', executeAt, nextRunAt: executeAt, status: 'paused' })
    expect(task.cronExpression).toBeUndefined()
    expect(task.weekDays).toBeUndefined()
    expect(task.executeTime).toBeUndefined()
    const oldAnchor = new Date(Date.now() - 5 * 3600000).toISOString()
    const updated = await edit({ ...task, executeAt: oldAnchor }, { title: 'renamed' })
    expect(updated.executeAt).toBe(oldAnchor)
    expect(new Date(updated.nextRunAt).getTime()).toBe(new Date(oldAnchor).getTime() + 6 * 3600000)
    const daily = await edit(updated, { scheduleType: 'daily', executeTime: '10:00' })
    expect(daily.intervalValue).toBeUndefined()
    expect(daily.intervalUnit).toBeUndefined()
    expect(daily.executeAt).toBeUndefined()
  })

  it('supports weekly multi-select and old weekDay updates, cleaning fields on type switch', async () => {
    const task = await edit(baseTask(), { scheduleType: 'weekly', weekDays: [5, 1, 5], weekDay: 0 })
    expect(task.weekDays).toEqual([1, 5])
    expect(task.weekDay).toBe(1)
    expect(task.scheduleRule).toContain('周一、周五')
    const legacy = await edit(task, { weekDay: 0 })
    expect(legacy.weekDays).toEqual([0])
    const monthly = await edit(legacy, { scheduleType: 'monthly', monthDay: 31 })
    expect(monthly.weekDays).toBeUndefined()
    expect(monthly.weekDay).toBeUndefined()
    expect(monthly.monthDay).toBe(31)
  })

  it('preserves once semantics and accepts editable cron lists', async () => {
    const executeAt = new Date(Date.now() + 3600000).toISOString()
    const once = await edit(baseTask(), { scheduleType: 'once', executeAt })
    expect(once.nextRunAt).toBe(executeAt)
    const cron = await edit(once, { scheduleType: 'cron', cronExpression: '0 9 * * 1,3', scheduleRule: '0 9 * * 1,3' })
    expect(cron.executeAt).toBeUndefined()
    expect(cron.cronExpression).toBe('0 9 * * 1,3')
  })

  it.each([
    { scheduleType: 'interval', intervalValue: 0, intervalUnit: 'minute' },
    { scheduleType: 'interval', intervalValue: 2, intervalUnit: 'second' },
    { scheduleType: 'interval', intervalValue: 2, intervalUnit: 'hour', executeAt: '2020-01-01' },
    { scheduleType: 'interval', intervalValue: 150000000000, intervalUnit: 'minute', executeAt: '+200000-01-01T00:00:00.000Z' },
    { scheduleType: 'cron', cronExpression: '0 9 * * 0-7' },
    { scheduleType: 'weekly', weekDays: [] },
    { scheduleType: 'weekly', weekDays: [7] },
    { scheduleType: 'cron', cronExpression: '0 99 * * *' },
    { scheduleType: 'once', executeAt: 'invalid' },
  ])('rejects invalid schedule %j with HTTP 400', async (patch) => {
    await expect(edit(baseTask(), patch)).rejects.toMatchObject({ statusCode: 400 })
  })
})
