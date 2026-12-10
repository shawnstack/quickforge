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
