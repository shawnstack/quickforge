import { describe, it, expect, afterEach, afterAll, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  BOT_HEARTBEAT_TEMPLATE_FILE,
  BOT_MEMORY_FILE,
  BOT_STORE,
  ensureBotWorkspace,
  isBotOwnedSessionId,
  normalizeBotName,
  getBotRecord,
  normalizeBotRecord,
  recordBotManagedProject,
} from '../../server/bots.mjs'
import { stores } from '../../server/storage.mjs'
import {
  cleanupIsolatedDataDir,
  loadFindBotBySessionId,
  unmockStorage,
  withTempWorkspace,
} from './helpers/bots-test-helpers.mjs'

const { isolatedDataDir, originalDataDir } = vi.hoisted(() => {
  const originalDataDir = process.env.QUICKFORGE_DATA_DIR
  const base = (process.env.TEMP || process.env.TMPDIR || process.env.TMP || '/tmp').replace(/[\\/]+$/, '')
  const isolatedDataDir = `${base}/qf-bots-unit-${process.pid}-${Date.now()}`
  process.env.QUICKFORGE_DATA_DIR = isolatedDataDir
  return { isolatedDataDir, originalDataDir }
})

afterAll(async () => {
  await cleanupIsolatedDataDir(isolatedDataDir, originalDataDir)
})

describe('test isolation (never touch the user data dir)', () => {
  it('points the storage layer at the throwaway data dir', async () => {
    const { dataDir } = await import('../../server/storage.mjs')
    expect(process.env.QUICKFORGE_DATA_DIR).toBe(isolatedDataDir)
    expect(dataDir).toBe(path.resolve(isolatedDataDir))
  })

  it('writes seeded bot records into that dir, not into the user data dir', async () => {
    const { normalizeBotRecord: normalizeRecord, saveBotRecord } = await import('../../server/bots.mjs')
    const saved = await saveBotRecord(normalizeRecord({ name: 'isolation-probe' }))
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
    unmockStorage()
  })

  it('finds the bot that owns the session id', async () => {
    const { findBotBySessionId } = await loadFindBotBySessionId({
      a: { id: 'bot-a', name: '质检bot', sessionId: 'bot-9f3c1a2b-7d6e5f40', heartbeat: { lastSessionId: null } },
      b: { id: 'bot-b', name: '小跟班', sessionId: 'bot-other-0000', heartbeat: { lastSessionId: null } },
    })

    expect((await findBotBySessionId('bot-9f3c1a2b-7d6e5f40'))?.id).toBe('bot-a')
  })

  it('falls back to heartbeat.lastSessionId when the session was rebuilt', async () => {
    const { findBotBySessionId } = await loadFindBotBySessionId({
      a: { id: 'bot-a', name: '质检bot', sessionId: 'bot-new-0000', heartbeat: { lastSessionId: 'bot-old-1111' } },
    })

    expect((await findBotBySessionId('bot-old-1111'))?.id).toBe('bot-a')
  })

  it('returns null for bot sessions without a record', async () => {
    const { findBotBySessionId } = await loadFindBotBySessionId({})

    expect(await findBotBySessionId('bot-9f3c1a2b-7d6e5f40')).toBeNull()
  })

  it('does not even read the store for non-bot session ids', async () => {
    const { findBotBySessionId, readStore } = await loadFindBotBySessionId({})

    expect(await findBotBySessionId('scheduled-task-1-lx2f')).toBeNull()
    expect(await findBotBySessionId('session-1')).toBeNull()
    expect(await findBotBySessionId(undefined)).toBeNull()
    expect(readStore).not.toHaveBeenCalled()
  })
})

describe('bot heartbeat template seeding', () => {
  it('plants the editable template once at workspace creation, never overwriting', async () => {
    await withTempWorkspace('qf-bot-hb-seed-', async (dir) => {
      const bot = {
        ...normalizeBotRecord({ name: '小助手' }),
        workspacePath: dir,
        memoryFile: path.join(dir, BOT_MEMORY_FILE),
      }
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
    })
  })

  it('backfills the template for legacy bots that predate it, without touching their memory', async () => {
    await withTempWorkspace('qf-bot-hb-legacy-', async (dir) => {
      const bot = {
        ...normalizeBotRecord({ name: 'old-timer' }),
        workspacePath: dir,
        memoryFile: path.join(dir, BOT_MEMORY_FILE),
      }
      await fs.writeFile(bot.memoryFile, '# 我自己演化过的记忆\n', 'utf8')
      await ensureBotWorkspace(bot)
      const template = await fs.readFile(path.join(dir, BOT_HEARTBEAT_TEMPLATE_FILE), 'utf8')
      expect(template).toContain('我的心跳操作模板')
      expect(await fs.readFile(bot.memoryFile, 'utf8')).toBe('# 我自己演化过的记忆\n')
    })
  })
})

describe('bot memory template (seed, not schema)', () => {
  it('seeds a self-owned structure with progressive disclosure pact', async () => {
    await withTempWorkspace('qf-bot-memory-', async (dir) => {
      const bot = {
        ...normalizeBotRecord({ name: '小助手' }),
        workspacePath: dir,
        memoryFile: path.join(dir, BOT_MEMORY_FILE),
      }
      await ensureBotWorkspace(bot)
      const memory = await fs.readFile(path.join(dir, BOT_MEMORY_FILE), 'utf8')
      expect(memory).toContain('结构由我定')
      expect(memory).toContain('在做的事')
      expect(memory).toContain('等用户')
      expect(memory).toContain('踩过的坑')
      expect(memory).toContain('一屏读完')
      expect(memory).not.toContain('不确定的时候先问')
    })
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

describe('bot managed projects', () => {
  it('atomically retains projects from concurrent spawn records', async () => {
    const { saveBotRecord } = await import('../../server/bots.mjs')
    const bot = await saveBotRecord({
      ...normalizeBotRecord({ name: 'dispatcher' }),
      sessionId: 'bot-dispatcher',
      managedProjectIds: ['project-a'],
    })
    await Promise.all([
      recordBotManagedProject(bot.sessionId, 'project-b'),
      recordBotManagedProject(bot.sessionId, 'project-c'),
    ])
    const stored = await getBotRecord(bot.id)
    expect(stored.managedProjectIds).toEqual(['project-a', 'project-b', 'project-c'])
  })

  it('does not create a record for an unknown caller', async () => {
    expect(await recordBotManagedProject('not-a-bot', 'project-a')).toBeNull()
  })
})
