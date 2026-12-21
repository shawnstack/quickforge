import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRes, importBotsRouteWithMocks, seedBotRecord, setupBotEnvSandbox } from './helpers/bots-test-helpers.mjs'

setupBotEnvSandbox('qf-reflection-')
let bot, bots, service, api, analyze
const original = '# 笔记\n- 移动端测试\n- 移动端测试\n'
const cleaned = '# 笔记\n- 移动端测试\n'
const result = {
  summary: '检查了重复记忆',
  findings: { memory: '重复', scripts: '未发现', heartbeat: '无新增', lessons: '核实', tasks: '无' },
  memorySuggestion: '测试可以在临时目录隔离运行。',
}

async function request(method, body, sub = 'reflection') {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
  req.method = method
  const res = createMockRes()
  await api.handleBotsApi(req, res, new URL(`http://localhost/api/bots/${bot.id}/${sub}`))
  return JSON.parse(res.chunks.join(''))
}

async function timeline() {
  return request('GET', null, `reflection-timeline?sessionId=${bot.sessionId}`)
}

async function due(time = new Date(2023, 0, 1, 3)) {
  await bots.patchBotRecord(bot.id, { reflection: { enabled: true, nextRunAt: time.toISOString() } })
}

beforeEach(async () => {
  analyze = vi.fn(async () => result)
  vi.doMock('../../server/bot-reflection-analyzer.mjs', () => ({ analyzeReflection: analyze }))
  vi.doMock('../../server/session-state-service.mjs', () => ({ readSessionStateTail: async () => ({ messages: [] }) }))
  api = await importBotsRouteWithMocks(vi.fn())
  bots = await import('../../server/bots.mjs')
  service = await import('../../server/bot-reflection.mjs')
  bot = await seedBotRecord('reflection', { heartbeat: { enabled: false } })
  await bots.ensureBotWorkspace(bot)
  await bots.writeBotMemory(bot, original)
})

afterEach(() => {
  vi.doUnmock('../../server/bot-reflection-analyzer.mjs')
  vi.doUnmock('../../server/session-state-service.mjs')
})

describe('bot reflection lifecycle', () => {
  it('requires opt-in, protects scheduling with revisions, and does not inherit permissions via PATCH', async () => {
    const initial = await request('GET')
    expect(initial.settings).toMatchObject({ enabled: false, mode: 'safe', time: '03:00', revision: 0 })
    await service.runReflection(bot.id)
    expect(analyze).not.toHaveBeenCalled()
    const changed = await request('PATCH', { enabled: true, time: '21:30', revision: 0 })
    expect(changed.settings).toMatchObject({ enabled: true, revision: 1 })
    const next = new Date(changed.settings.nextRunAt)
    expect([next.getHours(), next.getMinutes()]).toEqual([21, 30])
    await expect(request('PATCH', { enabled: false, revision: 0 })).rejects.toMatchObject({ statusCode: 409 })
    await expect(request('PATCH', { time: '24:60', revision: 1 })).rejects.toMatchObject({ statusCode: 400 })
    await expect(request('PATCH', { revision: 1, fingerprint: 'override' })).rejects.toMatchObject({ statusCode: 400 })
    const off = await request('PATCH', { enabled: false, revision: 1 })
    expect(off.settings.nextRunAt).toBeNull()
  })

  it('preserves legacy report-only preferences without pending or silently applied changes', async () => {
    await bots.patchBotRecord(bot.id, { reflection: { mode: 'review' } })
    const { reports: [entry] } = await request('POST', { action: 'run' })
    expect(entry.proposal).toBeNull()
    expect(entry.suggestedNote).toBe(result.memorySuggestion)
    expect(await bots.readBotMemory(bot)).toBe(original)
    expect((await timeline()).events[0].mergedCount).toBe(0)
  })

  it('automatically cleans memory, reports actual stages and restores the exact snapshot', async () => {
    const { agentEvents } = await import('../../server/agent-manager.mjs')
    const emit = vi.spyOn(agentEvents, 'emit')
    const old = await request('GET', null, 'memory')
    const { reports: [entry] } = await request('POST', { action: 'run' })
    expect(entry).toMatchObject({ depth: 'deep', trigger: 'manual', proposal: { before: original, after: cleaned, status: 'applied' } })
    const pushes = emit.mock.calls.filter(([type, frame]) => type === 'agent_event' && frame.type === 'bot_reflection_progress').map(([, frame]) => frame.reflection)
    expect(pushes.map(event => event.stage)).toEqual(['collect', 'compare', 'analyze', 'organize', 'save', 'save'])
    expect(pushes.map(event => event.revision)).toEqual([1, 2, 3, 4, 5, 6])
    expect(new Set(pushes.map(event => event.id))).toEqual(new Set([entry.id]))
    expect(pushes.at(-1)).toMatchObject({ status: 'done', mergedCount: 1, botId: bot.id, sessionId: bot.sessionId })
    expect(JSON.stringify(pushes)).not.toMatch(/移动端测试|检查了重复记忆|临时目录隔离/)
    expect((await timeline()).events).toEqual([pushes.at(-1)])
    const detail = await request('GET', null, `reflection-timeline?sessionId=${bot.sessionId}&runId=${entry.id}`)
    expect(detail).toEqual({ duplicates: [], removedLines: [3] })
    expect(await bots.readBotMemory(bot)).toBe(cleaned)
    await expect(request('PUT', { content: 'late editor', expectedRevision: old.revision }, 'memory')).rejects.toMatchObject({ statusCode: 409 })
    for (const action of ['apply', 'dismiss']) await expect(request('POST', { action, reportId: entry.id })).rejects.toMatchObject({ statusCode: 400 })
    await request('POST', { action: 'restore', reportId: entry.id })
    expect(await bots.readBotMemory(bot)).toBe(original)
    expect((await request('GET')).reports[0].proposal.status).toBe('restored')
    expect((await timeline()).events[0]).toMatchObject({ restored: true, revision: 7 })
  })

  it('merges only adjacent exact entries and never automatically applies model text or overwrites a newer edit', async () => {
    await request('PATCH', { mode: 'safe', revision: 0 })
    await due()
    await service.runReflection(bot.id)
    const [safe] = (await request('GET')).reports
    expect(safe).toMatchObject({ trigger: 'scheduled', depth: 'deep', proposal: { status: 'applied' } })
    expect(await bots.readBotMemory(bot)).toBe(cleaned)
    await due()
    await service.runReflection(bot.id)
    expect(analyze).toHaveBeenCalledTimes(1)
    expect((await request('GET')).settings.lastStatus).toBe('unchanged')
    expect((await timeline()).events[0]).toMatchObject({ stage: 'compare', status: 'unchanged' })
    const [next] = (await request('POST', { action: 'run' })).reports
    expect(safe.suggestedNote).toBe(result.memorySuggestion)
    expect(analyze.mock.calls.at(-1)[2].followUp).toMatchObject({ status: 'applied', tasks: result.findings.tasks })
    expect(next.proposal).toBeNull()
    expect(next.suggestedNote).toBe(result.memorySuggestion)
    expect(await bots.readBotMemory(bot)).toBe(cleaned)
    await bots.writeBotMemory(bot, 'new edit')
    await expect(request('POST', { action: 'restore', reportId: safe.id })).rejects.toMatchObject({ statusCode: 409 })
    expect(await bots.readBotMemory(bot)).toBe('new edit')
  })

  it('guards late model output and concurrent heartbeat and reflection requests', async () => {
    const { runBotHeartbeat } = await import('../../server/bot-runner.mjs')
    await request('PATCH', { mode: 'safe', revision: 0 })
    const wait = Promise.withResolvers()
    analyze.mockReturnValueOnce(wait.promise)
    const pending = request('POST', { action: 'run' })
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledOnce())
    expect((await request('GET')).running).toBe(true)
    const [live] = (await timeline()).events
    expect(live).toMatchObject({ stage: 'analyze', status: 'running', endedAt: null })
    await expect(request('POST', { action: 'run' })).rejects.toMatchObject({ statusCode: 409 })
    expect((await runBotHeartbeat(bot, { manual: true })).woke).toBe(false)
    await bots.writeBotMemory(bot, 'saved while analyzing')
    wait.resolve(result)
    expect((await pending).reports[0].proposal.status).toBe('conflict')
    expect((await timeline()).events).toEqual([expect.objectContaining({ id: live.id, status: 'conflict', mergedCount: 0 })])
    expect(await bots.readBotMemory(bot)).toBe('saved while analyzing')
  })

  it('yields to a user turn without leaving a proposal or overwriting the schedule', async () => {
    const { interruptReflectionForSession } = await import('../../server/bot-reflection-activity.mjs')
    const wait = Promise.withResolvers()
    analyze.mockReturnValueOnce(wait.promise)
    await due()
    const pending = service.runReflection(bot.id)
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledOnce())
    interruptReflectionForSession(bot.sessionId)
    wait.resolve(result)
    await expect(pending).rejects.toMatchObject({ statusCode: 409 })
    expect((await request('GET')).reports).toEqual([])
    expect((await timeline()).events[0]).toMatchObject({ status: 'interrupted', stage: 'analyze' })
    expect(service.reflectionDue(await bots.getBotRecord(bot.id))).toBe(true)
  })

  it('keeps the scheduler independent of heartbeat and skips disabled bots', async () => {
    const { requestBotTick } = await import('../../server/bot-runner.mjs')
    await requestBotTick()
    expect(analyze).not.toHaveBeenCalled()
    const lastCheck = new Date()
    lastCheck.setHours(0, 0, 0, 0)
    await due(lastCheck)
    await requestBotTick()
    await vi.waitFor(async () => expect((await request('GET')).settings.lastStatus).toBe('done'))
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(analyze.mock.calls[0][2].depth).toBe(lastCheck.getDay() === 0 ? 'deep' : 'light')
    expect((await bots.getBotRecord(bot.id)).heartbeat.enabled).toBe(false)
  })

  it('reschedules model failures without persisting exception text or losing later valid work', async () => {
    analyze.mockRejectedValueOnce(new Error('sensitive upstream details'))
    await due()
    await expect(service.runReflection(bot.id)).rejects.toMatchObject({ statusCode: 502 })
    const failed = await request('GET')
    expect(failed.settings.lastStatus).toBe('failed')
    expect((await timeline()).events[0].status).toBe('failed')
    expect(JSON.stringify(await timeline())).not.toContain('sensitive upstream details')
    expect(Date.parse(failed.settings.nextRunAt)).toBeGreaterThan(Date.now())
    expect(JSON.stringify(failed)).not.toContain('sensitive upstream details')
    expect((await request('POST', { action: 'run' })).settings.lastStatus).toBe('done')
  })

  it('paginates without dropping earlier snapshots, isolates bots and rejects path-like IDs', async () => {
    for (let n = 0; n < 9; n++) await request('POST', { action: 'run' })
    const page = await request('GET')
    const older = await request('GET', null, `reflection?cursor=${page.nextCursor}`)
    expect(new Set([...page.reports, ...older.reports].map(report => report.id)).size).toBe(9)
    const action = { action: 'restore', reportId: older.reports[0].id }
    const other = await seedBotRecord('other')
    await expect(service.reflectionAction(other.id, action)).rejects.toMatchObject({ statusCode: 404 })
    await expect(request('POST', { ...action, reportId: '../fake' })).rejects.toMatchObject({ statusCode: 400 })
    await request('POST', action)
    expect(await bots.readBotMemory(bot)).toBe(original)
    await expect(request('GET', null, `reflection-timeline?sessionId=${other.sessionId}`)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('keeps all process rows across the page boundary when another run finishes before the next request', async () => {
    const { beginReflectionRun } = await import('../../server/bot-reflection-timeline.mjs')
    const ids = new Set()
    for (let n = 0; n < 34; n++) {
      const run = beginReflectionRun(bot, 'light', 'scheduled')
      ids.add(run.id)
      await run.finish('unchanged')
    }
    const first = await timeline()
    expect(first.events).toHaveLength(32)
    const next = beginReflectionRun(bot, 'deep', 'manual')
    await next.finish('failed')
    const rest = await request('GET', null, `reflection-timeline?sessionId=${bot.sessionId}&cursor=${first.nextCursor}`)
    expect(rest.nextCursor).toBeNull()
    expect(new Set([...first.events, ...rest.events].map(event => event.id))).toEqual(ids)
    expect((await timeline()).events.some(event => event.id === next.id)).toBe(true)
    expect((await request('GET')).reports).toHaveLength(0)
  })

  it('preserves checklists, code, nested items, near matches and newline conventions', async () => {
    const { mergeAdjacentMemory } = await import('../../server/bot-reflection-reports.mjs')
    for (const raw of ['- [ ] a\n- [ ] a', '```\n- a\n- a\n```', '- a\n- a\n  - b', '- a\n- A', '- a\n\n- a']) {
      expect(mergeAdjacentMemory(raw)).toBe(raw)
    }
    expect(mergeAdjacentMemory('- a\r\n- a\r\n- a')).toBe('- a')
  })
})
