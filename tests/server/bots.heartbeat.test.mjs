import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  BOT_HEARTBEAT_TEMPLATE_FILE,
  BOT_MEMORY_FILE,
  inspectBotWork,
  nextHeartbeatAt,
  normalizeBotRecord,
} from '../../server/bots.mjs'
import { BOT_HEARTBEAT_REPORT_PREFIX, heartbeatInstruction, parseHeartbeatReport } from '../../server/bot-runner.mjs'
import {
  cleanupIsolatedDataDir,
  importBotRunnerWithMocks,
  seedBotRecord,
  setupBotEnvSandbox,
  withTempWorkspace,
} from './helpers/bots-test-helpers.mjs'

const { isolatedDataDir, originalDataDir } = vi.hoisted(() => {
  const originalDataDir = process.env.QUICKFORGE_DATA_DIR
  const base = (process.env.TEMP || process.env.TMPDIR || process.env.TMP || '/tmp').replace(/[\\/]+$/, '')
  const isolatedDataDir = `${base}/qf-bots-hb-unit-${process.pid}-${Date.now()}`
  process.env.QUICKFORGE_DATA_DIR = isolatedDataDir
  return { isolatedDataDir, originalDataDir }
})

afterAll(async () => {
  await cleanupIsolatedDataDir(isolatedDataDir, originalDataDir)
})

describe('bot heartbeat instruction (proactivity contract)', () => {
  const bot = normalizeBotRecord({ name: 'helper' })

  it('injects the bot workspace path, self-evolution grant and report marker contract even without a template file', async () => {
    const text = await heartbeatInstruction(bot)
    expect(text).toContain(bot.workspacePath)
    expect(text).toContain('.bot/heartbeat.md')
    expect(text).toContain('自我进化')
    expect(text).toContain('[报告]')
    expect(text).toContain('不 commit')
  })

  it('seeds a guiding template (not a scene-specific playbook)', async () => {
    const text = await heartbeatInstruction(bot)
    expect(text).toContain('quickforge-api')
    expect(text).toContain('spawn')
    expect(text).toContain('MEMORY.md')
    expect(text).toContain('一屏')
    expect(text).toContain('自己判断')
    expect(text).not.toMatch(/^1\. /m)
    expect(text).not.toContain('不值得动')
    expect(text).not.toContain('制造工作')
  })

  it('uses the bot-owned template file when present, and pinned contracts survive rewrites', async () => {
    await withTempWorkspace('qf-bot-hb-', async (dir) => {
      const custom = {
        ...bot,
        workspacePath: dir,
        memoryFile: path.join(dir, BOT_MEMORY_FILE),
      }
      const rewritten = '# 我的工作方式\n\n先看投喂，再扫清单；其余时间自由探索。'
      await fs.mkdir(path.dirname(path.join(dir, BOT_HEARTBEAT_TEMPLATE_FILE)), { recursive: true })
      await fs.writeFile(path.join(dir, BOT_HEARTBEAT_TEMPLATE_FILE), rewritten, 'utf8')
      const text = await heartbeatInstruction(custom)
      expect(text).toContain('先看投喂，再扫清单')
      expect(text).toContain(rewritten)
      expect(text).toContain('[报告]')
      expect(text).toContain('不 commit')
      expect(text).toContain('.bot/heartbeat.md')
      expect(text).toContain('spawn')
      expect(text).toContain('子会话')
      expect(text).toContain('调研')
      expect(text).toContain('--project <项目 id>')
      await fs.writeFile(path.join(dir, BOT_HEARTBEAT_TEMPLATE_FILE), '   ', 'utf8')
      const fallback = await heartbeatInstruction(custom)
      expect(fallback).toContain('# 我的心跳操作模板')
      expect(fallback).toContain('[报告]')
    })
  })
})

describe('parseHeartbeatReport ([报告] first-line contract)', () => {
  it('extracts the summary from the last assistant reply that starts with the marker', () => {
    const messages = [
      { role: 'user', content: '[心跳] …' },
      { role: 'assistant', content: `${BOT_HEARTBEAT_REPORT_PREFIX} 修复了 demo.ts 的空指针，改动在工作区` },
    ]
    expect(parseHeartbeatReport(messages)).toBe('修复了 demo.ts 的空指针，改动在工作区')
  })

  it('returns null when no assistant reply carries the marker', () => {
    expect(parseHeartbeatReport([
      { role: 'user', content: '[心跳] …' },
      { role: 'assistant', content: '这一跳没有值得做的事，原因：清单为空。' },
    ])).toBeNull()
    expect(parseHeartbeatReport([
      { role: 'assistant', content: `看完了。\n${BOT_HEARTBEAT_REPORT_PREFIX} 第二行不算` },
    ])).toBeNull()
  })

  it('falls back to a default summary when the marker line is bare', () => {
    expect(parseHeartbeatReport([{ role: 'assistant', content: BOT_HEARTBEAT_REPORT_PREFIX }])).toBe('有事找你')
    expect(parseHeartbeatReport([{ role: 'assistant', content: `${BOT_HEARTBEAT_REPORT_PREFIX}   ` }])).toBe('有事找你')
  })

  it('skips non-assistant and empty replies, and tolerates missing input', () => {
    expect(parseHeartbeatReport([
      { role: 'user', content: BOT_HEARTBEAT_REPORT_PREFIX },
      { role: 'assistant', content: '   ' },
      { role: 'assistant', content: `${BOT_HEARTBEAT_REPORT_PREFIX} 轮到我了` },
    ])).toBe('轮到我了')
    expect(parseHeartbeatReport([])).toBeNull()
    expect(parseHeartbeatReport(undefined)).toBeNull()
  })

  it('parses real LLM content-block arrays and tolerates light markdown around the marker', () => {
    expect(parseHeartbeatReport([
      { role: 'user', content: '[心跳] 本轮唤醒' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '先检查结果' },
          { type: 'text', text: `${BOT_HEARTBEAT_REPORT_PREFIX} 修复了空指针并跑过单测\n详细说明` },
        ],
      },
    ])).toBe('修复了空指针并跑过单测')

    expect(parseHeartbeatReport([
      { role: 'assistant', content: [{ type: 'text', text: '**[报告]** 构建已恢复' }] },
    ])).toBe('构建已恢复')

    expect(parseHeartbeatReport([
      { role: 'assistant', content: [{ type: 'text', text: '### 【报告】需要确认发布窗口' }] },
    ])).toBe('需要确认发布窗口')

    expect(parseHeartbeatReport([
      { role: 'assistant', content: [{ type: 'text', text: '常规巡检\n[报告] 第二行不算' }] },
    ])).toBeNull()
  })

  it('never leaks an earlier turn report when the current turn ends empty or without a marker', () => {
    const messages = [
      { role: 'user', content: '[心跳] 上一轮' },
      { role: 'assistant', content: [{ type: 'text', text: `${BOT_HEARTBEAT_REPORT_PREFIX} 上一轮旧报告` }] },
      { role: 'user', content: '[心跳] 本轮' },
      { role: 'assistant', content: [] },
    ]
    expect(parseHeartbeatReport(messages)).toBeNull()
  })
})

describe('nextHeartbeatAt', () => {
  it('adds the interval to the given instant', () => {
    const from = Date.parse('2026-11-11T00:00:00.000Z')
    const next = nextHeartbeatAt({ heartbeat: { intervalMinutes: 30 } }, from)
    expect(next).toBe('2026-11-11T00:30:00.000Z')
  })
})

describe('inspectBotWork', () => {
  let dir

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-'))
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  function botWith(lastWakeAt) {
    return {
      id: 'bot-1',
      name: 'helper',
      workspacePath: dir,
      memoryFile: path.join(dir, BOT_MEMORY_FILE),
      heartbeat: { enabled: true, intervalMinutes: 60, lastWakeAt },
    }
  }

  it('wakes a bot that has never run', async () => {
    const result = await inspectBotWork(botWith(null))
    expect(result).toEqual({ hasWork: true, reason: 'first-wake' })
  })

  it('stays idle when nothing changed since the last wake', async () => {
    await fs.writeFile(path.join(dir, BOT_MEMORY_FILE), '# helper\n', 'utf8')
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const result = await inspectBotWork(botWith(lastWakeAt))
    expect(result.hasWork).toBe(false)
    expect(result.reason).toBe('idle')
  })

  it('wakes when the workspace gained a file after the last wake', async () => {
    const lastWakeAt = new Date(Date.now() - 60_000).toISOString()
    await fs.writeFile(path.join(dir, 'notes.md'), 'todo\n', 'utf8')
    const result = await inspectBotWork(botWith(lastWakeAt))
    expect(result.hasWork).toBe(true)
    expect(result.reason).toBe('workspace-changed')
  })

  it('wakes on an inbox message even when nothing else changed', async () => {
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    await fs.mkdir(path.join(dir, '.bot'), { recursive: true })
    await fs.writeFile(path.join(dir, '.bot', 'inbox.md'), 'look at this\n', 'utf8')
    const result = await inspectBotWork(botWith(lastWakeAt))
    expect(result).toEqual({ hasWork: true, reason: 'inbox' })
  })

  it('does not treat its own MEMORY.md as new work', async () => {
    const lastWakeAt = new Date(Date.now() - 60_000).toISOString()
    await fs.writeFile(path.join(dir, BOT_MEMORY_FILE), '# helper\n', 'utf8')
    const result = await inspectBotWork(botWith(lastWakeAt))
    expect(result.hasWork).toBe(false)
  })

  it('forces a wake when it has idled too long', async () => {
    const lastWakeAt = new Date(Date.now() - 4 * 60 * 60_000).toISOString()
    await fs.writeFile(path.join(dir, BOT_MEMORY_FILE), '# helper\n', 'utf8')
    const result = await inspectBotWork(botWith(lastWakeAt))
    expect(result).toEqual({ hasWork: true, reason: 'stale' })
  })
})

describe('runBotHeartbeat alwaysWake', () => {
  let promptCalls

  setupBotEnvSandbox('qf-bot-wake-')

  beforeEach(() => {
    promptCalls = []
  })

  it('skips the work inspection and wakes anyway when alwaysWake is on', async () => {
    const runBotHeartbeat = await importBotRunnerWithMocks(promptCalls)
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const bot = await seedBotRecord('alarm', { heartbeat: { alwaysWake: true, lastWakeAt } })
    const result = await runBotHeartbeat(bot)
    expect(result.woke).toBe(true)
    expect(result.reason).toBe('signal')
    expect(promptCalls).toHaveLength(1)
  })

  it('still marks the round idle without alwaysWake when there is nothing to do', async () => {
    const runBotHeartbeat = await importBotRunnerWithMocks(promptCalls)
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const bot = await seedBotRecord('sleeper', { heartbeat: { alwaysWake: false, lastWakeAt } })
    const result = await runBotHeartbeat(bot)
    expect(result.woke).toBe(false)
    expect(result.reason).toBe('idle')
    expect(promptCalls).toHaveLength(0)
  })

  it('treats a legacy heartbeat without the field as off', async () => {
    const runBotHeartbeat = await importBotRunnerWithMocks(promptCalls)
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const bot = await seedBotRecord('legacy', { heartbeat: { lastWakeAt } })
    delete bot.heartbeat.alwaysWake
    const result = await runBotHeartbeat(bot)
    expect(result.woke).toBe(false)
    expect(result.reason).toBe('idle')
    expect(promptCalls).toHaveLength(0)
  })
})

describe('runBotHeartbeat inbox, watcher, backoff, timeout, and concurrency', () => {
  let promptCalls

  setupBotEnvSandbox('qf-bot-flow-')

  beforeEach(() => {
    promptCalls = []
  })

  it('injects inbox content into the prompt, archives it atomically, and preserves concurrent mid-flight feeds', async () => {
    const capturedPrompts = []
    let botRef = null
    const runBotHeartbeat = await importBotRunnerWithMocks(promptCalls, {
      onPrompt: (prompt) => {
        capturedPrompts.push(prompt)
      },
      agentManager: {
        runPrompt: vi.fn(async (_sessionId, prompt, _history, _a, _b, meta) => {
          promptCalls.push(meta ?? null)
          capturedPrompts.push(prompt)
          if (capturedPrompts.length === 1) {
            const { appendBotInbox } = await import('../../server/bots.mjs')
            await appendBotInbox(botRef, '中途到达的第二条投喂')
          }
          return {}
        }),
      },
    })
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    botRef = await seedBotRecord('feeder', { heartbeat: { lastWakeAt } })
    const { appendBotInbox, inspectBotWork, readBotInbox, BOT_INBOX_ARCHIVE_FILE } = await import('../../server/bots.mjs')
    await appendBotInbox(botRef, '第一条投喂内容')

    const first = await runBotHeartbeat(botRef)
    expect(first.woke).toBe(true)
    expect(first.wakeReason).toBe('inbox')
    expect(capturedPrompts[0].content).toContain('<bot_inbox>')
    expect(capturedPrompts[0].content).toContain('第一条投喂内容')
    expect(capturedPrompts[0].content).toContain('本次唤醒原因：用户向收件箱投喂了新内容')

    const archive = await fs.readFile(path.join(botRef.workspacePath, BOT_INBOX_ARCHIVE_FILE), 'utf8')
    expect(archive).toContain('第一条投喂内容')

    const remainingInbox = await readBotInbox(botRef)
    expect(remainingInbox).toContain('中途到达的第二条投喂')
    expect(remainingInbox).not.toContain('第一条投喂内容')

    const second = await runBotHeartbeat(botRef)
    expect(second.woke).toBe(true)
    expect(capturedPrompts[1].content).toContain('中途到达的第二条投喂')
    expect((await readBotInbox(botRef)).trim()).toBe('')

    const afterConsumed = await inspectBotWork({
      ...botRef,
      heartbeat: { ...botRef.heartbeat, lastWakeAt: new Date(Date.now() + 60_000).toISOString() },
    })
    expect(afterConsumed).toEqual({ hasWork: false, reason: 'idle' })
  })

  it('restores claimed inbox content when runPrompt fails and backs off exponentially after 3 failures', async () => {
    const failError = new Error('provider quota exceeded')
    const runBotHeartbeat = await importBotRunnerWithMocks(promptCalls, {
      agentManager: {
        runPrompt: vi.fn(async () => {
          throw failError
        }),
      },
    })
    const bot = await seedBotRecord('backoff-bot', { heartbeat: { intervalMinutes: 15 } })
    const { appendBotInbox, getBotRecord, readBotInbox } = await import('../../server/bots.mjs')
    await appendBotInbox(bot, '失败时不能丢的投喂')

    const r1 = await runBotHeartbeat(bot, { manual: true })
    expect(r1).toEqual({ woke: false, reason: 'error' })
    expect(await readBotInbox(bot)).toContain('失败时不能丢的投喂')
    const after1 = await getBotRecord(bot.id)
    expect(after1.heartbeat.consecutiveFailures).toBe(1)

    await runBotHeartbeat(after1, { manual: true })
    const after2 = await getBotRecord(bot.id)
    expect(after2.heartbeat.consecutiveFailures).toBe(2)

    const before3 = Date.now()
    await runBotHeartbeat(after2, { manual: true })
    const after3 = await getBotRecord(bot.id)
    expect(after3.heartbeat.consecutiveFailures).toBe(3)
    const delay3Minutes = Math.round((Date.parse(after3.heartbeat.nextRunAt) - before3) / 60_000)
    expect(delay3Minutes).toBeGreaterThanOrEqual(29)
    expect(delay3Minutes).toBeLessThanOrEqual(31)

    const before4 = Date.now()
    await runBotHeartbeat(after3, { manual: true })
    const after4 = await getBotRecord(bot.id)
    expect(after4.heartbeat.consecutiveFailures).toBe(4)
    const delay4Minutes = Math.round((Date.parse(after4.heartbeat.nextRunAt) - before4) / 60_000)
    expect(delay4Minutes).toBeGreaterThanOrEqual(59)
    expect(delay4Minutes).toBeLessThanOrEqual(61)
  })

  it('catches [报告] over global agentEvents on cold start, enforces hourly rate limit, and aborts on timeout', async () => {
    const { EventEmitter } = await import('node:events')
    const globalBus = new EventEmitter()
    const abortSpy = vi.fn(async () => {})
    const notifications = []
    globalBus.on('agent_event', (event) => {
      if (event?.type === 'bot_heartbeat_notification') notifications.push(event)
    })

    const runBotHeartbeat = await importBotRunnerWithMocks(promptCalls, {
      agentManager: {
        abortRun: abortSpy,
        agentEvents: globalBus,
        getSessionEventBus: () => null,
      },
    })
    const { BOT_REPORT_MAX_PER_WINDOW, resetBotReportRateLimits } = await import('../../server/bot-runner.mjs')
    resetBotReportRateLimits()

    const bot = await seedBotRecord('cold-notifier')
    for (let i = 0; i < BOT_REPORT_MAX_PER_WINDOW + 2; i += 1) {
      await runBotHeartbeat(bot, { manual: true })
      globalBus.emit('agent_event', {
        type: 'agent_end',
        sessionId: bot.sessionId,
        messages: [
          { role: 'user', content: '[心跳] wake' },
          { role: 'assistant', content: [{ type: 'text', text: `[报告] 第 ${i + 1} 条汇报` }] },
        ],
      })
    }
    expect(notifications).toHaveLength(BOT_REPORT_MAX_PER_WINDOW)
    expect(notifications[0].message).toBe('第 1 条汇报')

    vi.useFakeTimers()
    try {
      await runBotHeartbeat(bot, { manual: true, timeoutMs: 25 })
      await vi.advanceTimersByTimeAsync(30)
      expect(abortSpy).toHaveBeenCalledWith(bot.sessionId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves both concurrent patchBotRecord updates without clobbering nested heartbeat fields', async () => {
    const { getBotRecord, patchBotRecord } = await import('../../server/bots.mjs')
    const bot = await seedBotRecord('concurrent-patch')
    await Promise.all([
      patchBotRecord(bot.id, { heartbeat: { intervalMinutes: 45 } }),
      patchBotRecord(bot.id, { heartbeat: { lastWakeAt: '2026-12-15T08:00:00.000Z' } }),
    ])
    const latest = await getBotRecord(bot.id)
    expect(latest.heartbeat.intervalMinutes).toBe(45)
    expect(latest.heartbeat.lastWakeAt).toBe('2026-12-15T08:00:00.000Z')
  })

  it('rejects concurrent runBotHeartbeat calls while async preflight awaits are pending and releases the lock on early returns', async () => {
    let releaseFirstPreflight
    let markFirstEntered
    const firstEntered = new Promise((resolve) => { markFirstEntered = resolve })
    const firstGate = new Promise((resolve) => { releaseFirstPreflight = resolve })
    let sessionExistsCalls = 0

    vi.doMock('../../server/agent-manager.mjs', () => ({
      abortRun: vi.fn(async () => {}),
      agentEvents: { emit: () => {} },
      getSessionEventBus: () => null,
      isSessionFileRollbackBusy: () => false,
      runPrompt: vi.fn(async (_sessionId, _prompt, _history, _a, _b, meta) => {
        promptCalls.push(meta ?? null)
        return {}
      }),
    }))
    vi.doMock('../../server/bot-session.mjs', () => ({
      sessionExists: vi.fn(async () => {
        sessionExistsCalls += 1
        if (sessionExistsCalls === 1) {
          markFirstEntered()
          await firstGate
        }
        return true
      }),
      ensureBotSession: vi.fn(async (candidate) => candidate),
    }))
    const { runBotHeartbeat } = await import('../../server/bot-runner.mjs')
    const bot = await seedBotRecord('racy-bot', { heartbeat: { lastWakeAt: new Date(Date.now() + 60_000).toISOString() } })

    const firstRun = runBotHeartbeat(bot, { manual: true })
    await firstEntered
    const secondResult = await runBotHeartbeat(bot, { manual: true })
    releaseFirstPreflight()
    const firstResult = await firstRun

    expect(secondResult).toEqual({ woke: false, reason: 'already-waking' })
    expect(firstResult.woke).toBe(true)
    expect(promptCalls).toHaveLength(1)

    const idleAfterRelease = await runBotHeartbeat(bot)
    expect(idleAfterRelease.woke).toBe(false)
    expect(idleAfterRelease.reason).toBe('idle')
    const thirdResult = await runBotHeartbeat(bot, { manual: true })
    expect(thirdResult.woke).toBe(true)
    expect(promptCalls).toHaveLength(2)
  })
})
