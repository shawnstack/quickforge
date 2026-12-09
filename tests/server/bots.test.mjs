import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import {
  BOT_HEARTBEAT_TEMPLATE_FILE,
  BOT_MEMORY_FILE,
  BOT_STORE,
  ensureBotWorkspace,
  inspectBotWork,
  isBotOwnedSessionId,
  nextHeartbeatAt,
  normalizeBotName,
  normalizeBotRecord,
} from '../../server/bots.mjs'
import { BOT_HEARTBEAT_REPORT_PREFIX, heartbeatInstruction, parseHeartbeatReport } from '../../server/bot-runner.mjs'
import { stores } from '../../server/storage.mjs'

const { isolatedDataDir, originalDataDir } = vi.hoisted(() => {
  const originalDataDir = process.env.QUICKFORGE_DATA_DIR
  const base = (process.env.TEMP || process.env.TMPDIR || process.env.TMP || '/tmp').replace(/[\\/]+$/, '')
  const isolatedDataDir = `${base}/qf-bots-unit-${process.pid}-${Date.now()}`
  process.env.QUICKFORGE_DATA_DIR = isolatedDataDir
  return { isolatedDataDir, originalDataDir }
})

afterAll(async () => {
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (originalDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = originalDataDir
  await fs.rm(isolatedDataDir, { recursive: true, force: true })
})

describe('test isolation (never touch the user data dir)', () => {
  it('points the storage layer at the throwaway data dir', async () => {
    const { dataDir } = await import('../../server/storage.mjs')
    expect(process.env.QUICKFORGE_DATA_DIR).toBe(isolatedDataDir)
    expect(dataDir).toBe(path.resolve(isolatedDataDir))
  })

  it('writes seeded bot records into that dir, not into the user data dir', async () => {
    const { normalizeBotRecord, saveBotRecord } = await import('../../server/bots.mjs')
    const saved = await saveBotRecord(normalizeBotRecord({ name: 'isolation-probe' }))
    const storeFile = path.join(isolatedDataDir, 'storage', 'conversations', 'global', 'bots.json')
    const stored = JSON.parse(await fs.readFile(storeFile, 'utf8'))
    expect(Object.keys(stored)).toContain(saved.id)
  })
})

describe('bots store registration', () => {
  it('registers the bots store so the generic storage route can reach it', () => {
    expect(stores.has(BOT_STORE)).toBe(true)
    expect(BOT_STORE).toBe('bots')
  })
})

describe('isBotOwnedSessionId', () => {
  it('recognises bot sessions by the bot- id prefix', () => {
    expect(isBotOwnedSessionId('bot-9f3c1a2b-7d6e5f40')).toBe(true)
  })

  it('does not claim user, scheduled or missing session ids', () => {
    expect(isBotOwnedSessionId('scheduled-task-1-lx2f')).toBe(false)
    expect(isBotOwnedSessionId('session-1')).toBe(false)
    expect(isBotOwnedSessionId(null)).toBe(false)
    expect(isBotOwnedSessionId(undefined)).toBe(false)
  })
})

describe('findBotBySessionId', () => {
  afterEach(() => {
    vi.doUnmock('../../server/storage.mjs')
    vi.resetModules()
  })

  async function loadLookup(store) {
    const readStore = vi.fn(async () => store)
    vi.resetModules()
    vi.doMock('../../server/storage.mjs', () => ({
      dataDir: '/mock-data',
      readStore,
      atomicProjectConfigUpdate: vi.fn(),
      atomicUpdate: vi.fn(),
    }))
    const { findBotBySessionId } = await import('../../server/bots.mjs')
    return { findBotBySessionId, readStore }
  }

  it('finds the bot that owns the session id', async () => {
    const { findBotBySessionId } = await loadLookup({
      a: { id: 'bot-a', name: '质检bot', sessionId: 'bot-9f3c1a2b-7d6e5f40', heartbeat: { lastSessionId: null } },
      b: { id: 'bot-b', name: '小跟班', sessionId: 'bot-other-0000', heartbeat: { lastSessionId: null } },
    })

    expect((await findBotBySessionId('bot-9f3c1a2b-7d6e5f40'))?.id).toBe('bot-a')
  })

  it('falls back to heartbeat.lastSessionId when the session was rebuilt', async () => {
    const { findBotBySessionId } = await loadLookup({
      a: { id: 'bot-a', name: '质检bot', sessionId: 'bot-new-0000', heartbeat: { lastSessionId: 'bot-old-1111' } },
    })

    expect((await findBotBySessionId('bot-old-1111'))?.id).toBe('bot-a')
  })

  it('returns null for bot sessions without a record', async () => {
    const { findBotBySessionId } = await loadLookup({})

    expect(await findBotBySessionId('bot-9f3c1a2b-7d6e5f40')).toBeNull()
  })

  it('does not even read the store for non-bot session ids', async () => {
    const { findBotBySessionId, readStore } = await loadLookup({})

    expect(await findBotBySessionId('scheduled-task-1-lx2f')).toBeNull()
    expect(await findBotBySessionId('session-1')).toBeNull()
    expect(await findBotBySessionId(undefined)).toBeNull()
    expect(readStore).not.toHaveBeenCalled()
  })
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
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-hb-'))
    const custom = {
      ...bot,
      workspacePath: dir,
      memoryFile: path.join(dir, BOT_MEMORY_FILE),
    }
    try {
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
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

describe('bot heartbeat template seeding', () => {
  it('plants the editable template once at workspace creation, never overwriting', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-hb-seed-'))
    const bot = {
      ...normalizeBotRecord({ name: '小助手' }),
      workspacePath: dir,
      memoryFile: path.join(dir, BOT_MEMORY_FILE),
    }
    try {
      await ensureBotWorkspace(bot)
      const file = path.join(dir, BOT_HEARTBEAT_TEMPLATE_FILE)
      const seeded = await fs.readFile(file, 'utf8')
      expect(seeded).toContain('我的心跳操作模板')
      expect(seeded).toContain('不好用就改')
      expect(seeded).toContain('## 醒来先接上上次的自己')
      expect(seeded).toContain('## 做一件值得做的事')
      expect(seeded).toContain('## 留痕与回滚')
      expect(seeded).not.toContain('## 半径')
      expect(seeded).not.toContain('先看投喂')
      await fs.writeFile(file, '# 我的版本', 'utf8')
      await ensureBotWorkspace(bot)
      expect(await fs.readFile(file, 'utf8')).toBe('# 我的版本')
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('backfills the template for legacy bots that predate it, without touching their memory', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-hb-legacy-'))
    const bot = {
      ...normalizeBotRecord({ name: 'old-timer' }),
      workspacePath: dir,
      memoryFile: path.join(dir, BOT_MEMORY_FILE),
    }
    try {
      await fs.writeFile(bot.memoryFile, '# 我自己演化过的记忆\n', 'utf8')
      await ensureBotWorkspace(bot)
      const template = await fs.readFile(path.join(dir, BOT_HEARTBEAT_TEMPLATE_FILE), 'utf8')
      expect(template).toContain('我的心跳操作模板')
      expect(await fs.readFile(bot.memoryFile, 'utf8')).toBe('# 我自己演化过的记忆\n')
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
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

describe('bot memory template (seed, not schema)', () => {
  it('seeds a self-owned structure with progressive disclosure pact', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-memory-'))
    const bot = {
      ...normalizeBotRecord({ name: '小助手' }),
      workspacePath: dir,
      memoryFile: path.join(dir, BOT_MEMORY_FILE),
    }
    try {
      await ensureBotWorkspace(bot)
      const memory = await fs.readFile(path.join(dir, BOT_MEMORY_FILE), 'utf8')
      expect(memory).toContain('结构由我定')
      expect(memory).toContain('在做的事')
      expect(memory).toContain('等用户')
      expect(memory).toContain('踩过的坑')
      expect(memory).toContain('一屏读完')
      expect(memory).not.toContain('不确定的时候先问')
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

describe('normalizeBotName', () => {
  it('keeps ordinary names, including CJK and spaces', () => {
    expect(normalizeBotName('小助手')).toBe('小助手')
    expect(normalizeBotName('  helper  ')).toBe('helper')
    expect(normalizeBotName('note taker')).toBe('note taker')
  })

  it('rejects path-hostile characters (kept as a guard even though names no longer become folder names)', () => {
    expect(() => normalizeBotName('')).toThrow()
    expect(() => normalizeBotName('   ')).toThrow()
    expect(() => normalizeBotName('a/b')).toThrow()
    expect(() => normalizeBotName('a\\b')).toThrow()
    expect(() => normalizeBotName('.hidden')).toThrow()
    expect(() => normalizeBotName('a:b')).toThrow()
    expect(() => normalizeBotName('x'.repeat(41))).toThrow()
  })
})

describe('normalizeBotRecord', () => {
  it('applies defaults: quickforge-api skill on, heartbeat on, full access', () => {
    const bot = normalizeBotRecord({ name: 'helper' })
    expect(bot.id).toEqual(expect.any(String))
    expect(bot.name).toBe('helper')
    expect(bot).not.toHaveProperty('skills')
    expect(bot.heartbeat.enabled).toBe(true)
    expect(bot.heartbeat.intervalMinutes).toBe(15)
    expect(bot.accessMode).toBe('full-access')
    expect(bot.memoryFile.endsWith(BOT_MEMORY_FILE)).toBe(true)
    expect(bot.sessionId).toBeNull()
  })

  it('keeps identity and workspace stable across patches', () => {
    const first = normalizeBotRecord({ name: 'helper' })
    const second = normalizeBotRecord({ ...first, thinkingLevel: 'high' }, first)
    expect(second.id).toBe(first.id)
    expect(second.workspacePath).toBe(first.workspacePath)
    expect(second.createdAt).toBe(first.createdAt)
    expect(second.thinkingLevel).toBe('high')
  })

  it('clears a stale heartbeat lastError / lastIdleReason when the patch passes null', () => {
    const previous = normalizeBotRecord({
      name: 'helper',
      heartbeat: { lastError: 'x', lastIdleReason: 'busy' },
    })
    expect(previous.heartbeat.lastError).toBe('x')
    expect(previous.heartbeat.lastIdleReason).toBe('busy')
    const next = normalizeBotRecord({ ...previous, heartbeat: { lastError: null, lastIdleReason: null } }, previous)
    expect(next.heartbeat.lastError).toBeNull()
    expect(next.heartbeat.lastIdleReason).toBeNull()
  })

  it('keeps the previous heartbeat lastError / lastIdleReason when the patch omits them', () => {
    const previous = normalizeBotRecord({
      name: 'helper',
      heartbeat: { lastError: 'x', lastIdleReason: 'busy' },
    })
    const next = normalizeBotRecord({ ...previous, heartbeat: { intervalMinutes: 30 } }, previous)
    expect(next.heartbeat.lastError).toBe('x')
    expect(next.heartbeat.lastIdleReason).toBe('busy')
    expect(next.heartbeat.intervalMinutes).toBe(30)
  })

  it('clamps the heartbeat interval to a sane floor', () => {
    const bot = normalizeBotRecord({ name: 'helper', heartbeat: { intervalMinutes: 0 } })
    expect(bot.heartbeat.intervalMinutes).toBe(5)
  })

  it('derives the workspace folder from the id, not from the display name', () => {
    const bot = normalizeBotRecord({ name: '总bo t' })
    const id8 = bot.id.replace(/-/g, '').slice(0, 8)
    expect(bot.workspacePath.endsWith(path.join('bots', `bot-${id8}`))).toBe(true)
    expect(bot.workspacePath).not.toContain('总bo t')
    expect(bot.memoryFile).toBe(path.join(bot.workspacePath, BOT_MEMORY_FILE))
  })

  it('puts two bots that share a display name in different folders', () => {
    const a = normalizeBotRecord({ name: '小助手' })
    const b = normalizeBotRecord({ name: '小助手' })
    expect(a.name).toBe(b.name)
    expect(a.workspacePath).not.toBe(b.workspacePath)
  })

  it('keeps the workspacePath stored on an older record instead of recomputing it', () => {
    const legacy = {
      id: 'e7e445bf-2247-4e61-963b-b3c0a84fa7b3',
      name: '小助手',
      workspacePath: path.join('/tmp', 'bots', '小助手'),
    }
    const patched = normalizeBotRecord({ ...legacy, thinkingLevel: 'high' }, legacy)
    expect(patched.workspacePath).toBe(legacy.workspacePath)
    expect(patched.memoryFile.endsWith(BOT_MEMORY_FILE)).toBe(true)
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
  let tmpDir
  let previousDataDir
  let previousHome
  let previousUserProfile
  let promptCalls

  beforeEach(() => {
    promptCalls = []
    vi.resetModules()
  })

  async function importBotRunner() {
    vi.doMock('../../server/agent-manager.mjs', () => ({
      agentEvents: { emit: () => {} },
      getSessionEventBus: () => null,
      isSessionFileRollbackBusy: () => false,
      runPrompt: vi.fn(async (_sessionId, _prompt, _history, _a, _b, meta) => {
        promptCalls.push(meta ?? null)
        return {}
      }),
    }))
    vi.doMock('../../server/bot-session.mjs', () => ({
      sessionExists: vi.fn(async () => true),
      ensureBotSession: vi.fn(async (bot) => bot),
    }))
    const { runBotHeartbeat } = await import('../../server/bot-runner.mjs')
    return runBotHeartbeat
  }

  /** 真实建一条 bot 记录并落盘，返回它。 */
  async function seedBot(name, heartbeatOverrides) {
    const { normalizeBotRecord, saveBotRecord } = await import('../../server/bots.mjs')
    const base = normalizeBotRecord({ name, heartbeat: heartbeatOverrides ?? {} })
    return saveBotRecord({ ...base, sessionId: `bot-${base.id}-stub` })
  }

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-wake-'))
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    previousHome = process.env.HOME
    previousUserProfile = process.env.USERPROFILE
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    process.env.HOME = tmpDir
    process.env.USERPROFILE = tmpDir
  })

  afterEach(async () => {
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    vi.resetModules()
    vi.doUnmock('../../server/agent-manager.mjs')
    vi.doUnmock('../../server/bot-session.mjs')
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('skips the work inspection and wakes anyway when alwaysWake is on', async () => {
    const runBotHeartbeat = await importBotRunner()
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const bot = await seedBot('alarm', { alwaysWake: true, lastWakeAt })
    const result = await runBotHeartbeat(bot)
    expect(result.woke).toBe(true)
    expect(result.reason).toBe('signal')
    expect(promptCalls).toHaveLength(1)
  })

  it('still marks the round idle without alwaysWake when there is nothing to do', async () => {
    const runBotHeartbeat = await importBotRunner()
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const bot = await seedBot('sleeper', { alwaysWake: false, lastWakeAt })
    const result = await runBotHeartbeat(bot)
    expect(result.woke).toBe(false)
    expect(result.reason).toBe('idle')
    expect(promptCalls).toHaveLength(0)
  })

  it('treats a legacy heartbeat without the field as off', async () => {
    const runBotHeartbeat = await importBotRunner()
    const lastWakeAt = new Date(Date.now() + 60_000).toISOString()
    const bot = await seedBot('legacy', { lastWakeAt })
    delete bot.heartbeat.alwaysWake
    const result = await runBotHeartbeat(bot)
    expect(result.woke).toBe(false)
    expect(result.reason).toBe('idle')
    expect(promptCalls).toHaveLength(0)
  })
})

describe('DELETE /api/bots/:id destroys the bot session', () => {
  let tmpDir
  let previousDataDir
  let previousHome
  let previousUserProfile
  let destroyAgentMock

  beforeEach(() => {
    destroyAgentMock = vi.fn(async () => {})
    vi.resetModules()
  })

  async function importBotsRoute() {
    vi.doMock('../../server/agent-manager.mjs', () => ({
      agentEvents: { emit: () => {} },
      getSessionEventBus: () => null,
      isSessionFileRollbackBusy: () => false,
      destroyAgent: destroyAgentMock,
      getSessionStatus: vi.fn(() => ({ status: 'idle' })),
      runPrompt: vi.fn(async () => ({})),
      updateSessionTitle: vi.fn(async () => ({})),
    }))
    vi.doMock('../../server/bot-session.mjs', () => ({
      sessionExists: vi.fn(async () => true),
      ensureBotSession: vi.fn(async (bot) => bot),
    }))
    return import('../../server/routes/bots.mjs')
  }

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-bot-del-'))
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    previousHome = process.env.HOME
    previousUserProfile = process.env.USERPROFILE
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    process.env.HOME = tmpDir
    process.env.USERPROFILE = tmpDir
  })

  afterEach(async () => {
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    vi.resetModules()
    vi.doUnmock('../../server/agent-manager.mjs')
    vi.doUnmock('../../server/bot-session.mjs')
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true })
  })

  function mockRes() {
    const chunks = []
    return {
      chunks,
      writeHead: vi.fn(() => {}),
      end: vi.fn((body) => { chunks.push(String(body ?? '')) }),
    }
  }

  async function deleteBotRequest() {
    const req = Readable.from([])
    req.method = 'DELETE'
    return req
  }

  /** 落一条真实 bot 记录（带 sessionId），再返回它。 */
  async function seedBotRecord(name, sessionId) {
    const { normalizeBotRecord, saveBotRecord } = await import('../../server/bots.mjs')
    const base = normalizeBotRecord({ name })
    return saveBotRecord({ ...base, sessionId: sessionId ?? `bot-${base.id}-stub` })
  }

  it('destroys the session exactly once for a bot that owns one', async () => {
    const { handleBotsApi } = await importBotsRoute()
    const bot = await seedBotRecord('doomed', 'sess-doomed')
    const res = mockRes()
    await handleBotsApi(await deleteBotRequest(), res, new URL(`http://localhost/api/bots/${bot.id}`), {})
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(JSON.parse(res.chunks[0])).toEqual({ ok: true })
    expect(destroyAgentMock).toHaveBeenCalledTimes(1)
    expect(destroyAgentMock).toHaveBeenCalledWith('sess-doomed')
    const res2 = mockRes()
    await expect(handleBotsApi(await deleteBotRequest(), res2, new URL(`http://localhost/api/bots/${bot.id}`), {}))
      .rejects.toMatchObject({ statusCode: 404, errorCode: 'BOT_NOT_FOUND' })
    expect(destroyAgentMock).toHaveBeenCalledTimes(1)
  })

  it('survives destroyAgent failures (record removal is still the source of truth)', async () => {
    const { handleBotsApi } = await importBotsRoute()
    destroyAgentMock.mockRejectedValue(new Error('destroy boom'))
    const bot = await seedBotRecord('stubborn', 'sess-stubborn')
    const res = mockRes()
    await handleBotsApi(await deleteBotRequest(), res, new URL(`http://localhost/api/bots/${bot.id}`), {})
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(JSON.parse(res.chunks[0])).toEqual({ ok: true })
    const res2 = mockRes()
    await expect(handleBotsApi(await deleteBotRequest(), res2, new URL(`http://localhost/api/bots/${bot.id}`), {}))
      .rejects.toMatchObject({ statusCode: 404, errorCode: 'BOT_NOT_FOUND' })
  })

  it('skips destroyAgent when the record never got a session', async () => {
    const { handleBotsApi } = await importBotsRoute()
    const { normalizeBotRecord, saveBotRecord } = await import('../../server/bots.mjs')
    const base = normalizeBotRecord({ name: 'no-session' })
    const bot = await saveBotRecord({ ...base, sessionId: null })
    const res = mockRes()
    await handleBotsApi(await deleteBotRequest(), res, new URL(`http://localhost/api/bots/${bot.id}`), {})
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(destroyAgentMock).not.toHaveBeenCalled()
  })
})
