import { Readable } from 'node:stream'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRes, importBotsRouteWithMocks, seedBotRecord, setupBotEnvSandbox } from './helpers/bots-test-helpers.mjs'

setupBotEnvSandbox('qf-reflection-')
let bot, bots, service, api, analyze
const original = '# 笔记\n- 移动端测试\n- 移动端测试\n'
const cleaned = '# 笔记\n- 移动端测试\n'
const result = {
  summary: '检查并整理了重复记忆与心跳模板',
  findings: { memory: '已合并重复项', scripts: '未发现冗余', heartbeat: '已优化模板', lessons: '核实', tasks: '无' },
  memorySuggestion: null,
  toolCalls: 3,
  writeCalls: 2,
  actions: [{ tool: 'edit_file', path: 'MEMORY.md' }],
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

async function due(time = new Date(2023, 0, 1, 3, 30)) {
  await bots.patchBotRecord(bot.id, { reflection: { enabled: true, nextRunAt: time.toISOString() } })
}

beforeEach(async () => {
  analyze = vi.fn(async (currentBot, _source, opts) => {
    if (opts?.mode !== 'review') {
      opts?.onProgress?.({ stage: 'organize', toolCalls: 2, writeCalls: 1 })
      await fs.writeFile(currentBot.memoryFile, cleaned, 'utf8')
      await fs.writeFile(path.join(currentBot.workspacePath, '.bot', 'heartbeat.md'), 'refined heartbeat\n', 'utf8')
    }
    return result
  })
  vi.doMock('../../server/bot-reflection-analyzer.mjs', () => ({ analyzeReflection: analyze }))
  vi.doMock('../../server/session-state-service.mjs', () => ({ readSessionStateTail: async () => ({ messages: [] }) }))
  api = await importBotsRouteWithMocks(vi.fn())
  bots = await import('../../server/bots.mjs')
  service = await import('../../server/bot-reflection.mjs')
  bot = await seedBotRecord('reflection', { heartbeat: { enabled: false } })
  await bots.ensureBotWorkspace(bot)
  await bots.writeBotMemory(bot, original)
  await fs.writeFile(path.join(bot.workspacePath, '.bot', 'heartbeat.md'), 'initial heartbeat\n', 'utf8')
})

afterEach(() => {
  vi.doUnmock('../../server/bot-reflection-analyzer.mjs')
  vi.doUnmock('../../server/session-state-service.mjs')
})

describe('bot reflection lifecycle', () => {
  it('requires opt-in, defaults to 03:30 to avoid dreaming collision, and protects scheduling with revisions', async () => {
    const initial = await request('GET')
    expect(initial.settings).toMatchObject({ enabled: false, mode: 'safe', time: '03:30', revision: 0 })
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

  it('preserves read-only review mode without modifying files or creating snapshots', async () => {
    await bots.patchBotRecord(bot.id, { reflection: { mode: 'review' } })
    const { reports: [entry] } = await request('POST', { action: 'run' })
    expect(entry.proposal).toBeNull()
    expect(entry.snapshot).toBeNull()
    expect(entry.workspaceChanges).toEqual([])
    expect(await bots.readBotMemory(bot)).toBe(original)
    expect((await timeline()).events[0].changedFileCount).toBe(0)
  })

  it('tracks multi-file workspace edits from the subagent, exposes timeline evidence, and restores the full snapshot', async () => {
    const { agentEvents } = await import('../../server/agent-manager.mjs')
    const emit = vi.spyOn(agentEvents, 'emit')
    const old = await request('GET', null, 'memory')
    const { reports: [entry] } = await request('POST', { action: 'run' })
    expect(entry).toMatchObject({
      depth: 'deep',
      trigger: 'manual',
      toolCalls: 3,
      snapshot: { status: 'applied', fileCount: 2 },
      proposal: { before: original, after: cleaned, status: 'applied' },
    })
    expect(entry.workspaceChanges.map((item) => [item.path, item.action])).toEqual([
      ['.bot/heartbeat.md', 'modified'],
      ['MEMORY.md', 'modified'],
    ])
    const pushes = emit.mock.calls.filter(([type, frame]) => type === 'agent_event' && frame.type === 'bot_reflection_progress').map(([, frame]) => frame.reflection)
    expect(pushes.map(event => event.stage)).toEqual(['collect', 'compare', 'analyze', 'organize', 'save', 'save'])
    expect(pushes.at(-1)).toMatchObject({ status: 'done', changedFileCount: 2, toolCallCount: 3, botId: bot.id, sessionId: bot.sessionId })
    const detail = await request('GET', null, `reflection-timeline?sessionId=${bot.sessionId}&runId=${entry.id}`)
    expect(detail.changedFiles.map((item) => item.path)).toEqual(['.bot/heartbeat.md', 'MEMORY.md'])
    expect(await bots.readBotMemory(bot)).toBe(cleaned)
    expect(await fs.readFile(path.join(bot.workspacePath, '.bot', 'heartbeat.md'), 'utf8')).toBe('refined heartbeat\n')
    await expect(request('PUT', { content: 'late editor', expectedRevision: old.revision }, 'memory')).rejects.toMatchObject({ statusCode: 409 })

    await request('POST', { action: 'restore', reportId: entry.id })
    expect(await bots.readBotMemory(bot)).toBe(original)
    expect(await fs.readFile(path.join(bot.workspacePath, '.bot', 'heartbeat.md'), 'utf8')).toBe('initial heartbeat\n')
    expect((await request('GET')).reports[0].snapshot.status).toBe('restored')
    expect((await timeline()).events[0]).toMatchObject({ restored: true })
  })

  it('skips unchanged scheduled runs after autonomous edits and refuses restore when a user edits files afterwards', async () => {
    await due()
    await service.runReflection(bot.id)
    const [safe] = (await request('GET')).reports
    expect(safe).toMatchObject({ trigger: 'scheduled', depth: 'deep', snapshot: { status: 'applied', fileCount: 2 } })
    await due()
    await service.runReflection(bot.id)
    expect(analyze).toHaveBeenCalledTimes(1)
    expect((await request('GET')).settings.lastStatus).toBe('unchanged')

    await bots.writeBotMemory(bot, 'new manual edit')
    await expect(request('POST', { action: 'restore', reportId: safe.id })).rejects.toMatchObject({ statusCode: 409 })
    expect(await bots.readBotMemory(bot)).toBe('new manual edit')
  })

  it('rolls back partial workspace edits automatically when interrupted by a user turn', async () => {
    const { interruptReflectionForSession } = await import('../../server/bot-reflection-activity.mjs')
    const wait = Promise.withResolvers()
    analyze.mockImplementationOnce(async (currentBot) => {
      await fs.writeFile(currentBot.memoryFile, 'partial-interrupted-write\n', 'utf8')
      await fs.writeFile(path.join(currentBot.workspacePath, 'temp-script.py'), 'print("half")\n', 'utf8')
      return wait.promise
    })
    await due()
    const pending = service.runReflection(bot.id)
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledOnce())
    interruptReflectionForSession(bot.sessionId)
    wait.resolve(result)
    await expect(pending).rejects.toMatchObject({ statusCode: 409 })
    expect(await bots.readBotMemory(bot)).toBe(original)
    await expect(fs.access(path.join(bot.workspacePath, 'temp-script.py'))).rejects.toThrow()
    expect((await request('GET')).reports).toEqual([])
    expect((await timeline()).events[0]).toMatchObject({ status: 'interrupted', stage: 'analyze' })
    expect(service.reflectionDue(await bots.getBotRecord(bot.id))).toBe(true)
  })

  it('rolls back partial edits and reschedules on failure without persisting or logging sensitive upstream details', async () => {
    const { logger } = await import('../../server/utils/logger.mjs')
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    analyze.mockImplementationOnce(async (currentBot) => {
      await fs.writeFile(currentBot.memoryFile, 'broken-partial\n', 'utf8')
      const err = new Error('sensitive upstream details sk-secret-token-999')
      err.reflectionStage = 'model_call'
      err.reflectionDiagnostics = {
        failureStage: 'model_call',
        stopReason: null,
        outputChars: 0,
        fieldName: null,
        timeoutType: 'stream_first_event',
        errorCode: 'FIRST_EVENT_TIMEOUT',
        elapsedMs: 120001,
        depth: 'deep',
        provider: 'mock',
        model: 'gemini-test',
      }
      throw err
    })
    await due()
    await expect(service.runReflection(bot.id)).rejects.toMatchObject({ statusCode: 502 })
    expect(await bots.readBotMemory(bot)).toBe(original)
    const failed = await request('GET')
    expect(failed.settings.lastStatus).toBe('failed')
    expect((await timeline()).events[0].status).toBe('failed')
    expect(JSON.stringify(await timeline())).not.toContain('sensitive upstream details')
    expect(warnSpy).toHaveBeenCalledWith(
      'Bot reflection execution failed',
      expect.objectContaining({
        botId: bot.id,
        failureStage: 'model_call',
        timeoutType: 'stream_first_event',
        errorCode: 'FIRST_EVENT_TIMEOUT',
        provider: 'mock',
        model: 'gemini-test',
      }),
    )
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('sensitive upstream details')
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('sk-secret-token-999')
    expect(Date.parse(failed.settings.nextRunAt)).toBeGreaterThan(Date.now())
    warnSpy.mockRestore()
  })

  it('logs safe structured failure diagnostics in bot-runner without leaking raw upstream errors', async () => {
    const { logger } = await import('../../server/utils/logger.mjs')
    const { requestBotTick } = await import('../../server/bot-runner.mjs')
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    analyze.mockRejectedValueOnce(new Error('raw-provider-secret-message-xyz'))
    await due()
    await requestBotTick()
    await vi.waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith(
        'Bot reflection failed',
        expect.objectContaining({
          botId: bot.id,
          status: 502,
          failureStage: expect.any(String),
          errorCode: expect.any(String),
        }),
      )
    })
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('raw-provider-secret-message-xyz')
    warnSpy.mockRestore()
  })

  it('guards concurrent reflection and heartbeat requests', async () => {
    const { runBotHeartbeat } = await import('../../server/bot-runner.mjs')
    const wait = Promise.withResolvers()
    analyze.mockReturnValueOnce(wait.promise)
    const pending = request('POST', { action: 'run' })
    await vi.waitFor(() => expect(analyze).toHaveBeenCalledOnce())
    expect((await request('GET')).running).toBe(true)
    await expect(request('POST', { action: 'run' })).rejects.toMatchObject({ statusCode: 409 })
    expect((await runBotHeartbeat(bot, { manual: true })).woke).toBe(false)
    wait.resolve(result)
    await pending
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

  it('paginates reports, isolates bots, rejects path-like IDs, and preserves mergeAdjacentMemory helper', async () => {
    for (let n = 0; n < 9; n++) await request('POST', { action: 'run' })
    const page = await request('GET')
    const older = await request('GET', null, `reflection?cursor=${page.nextCursor}`)
    expect(new Set([...page.reports, ...older.reports].map(r => r.id)).size).toBe(9)
    const other = await seedBotRecord('other')
    await expect(service.reflectionAction(other.id, { action: 'restore', reportId: older.reports[0].id })).rejects.toMatchObject({ statusCode: 404 })
    await expect(request('POST', { action: 'restore', reportId: '../fake' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(request('GET', null, `reflection-timeline?sessionId=${other.sessionId}`)).rejects.toMatchObject({ statusCode: 404 })

    const { mergeAdjacentMemory } = await import('../../server/bot-reflection-reports.mjs')
    expect(mergeAdjacentMemory('- a\r\n- a\r\n- a')).toBe('- a')
  })
})
