import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setupBotEnvSandbox } from './helpers/bots-test-helpers.mjs'

setupBotEnvSandbox('qf-bot-reflection-memory-')

let bots
let memory
let bot

beforeEach(async () => {
  bots = await import('../../server/bots.mjs')
  memory = await import('../../server/global-memory.mjs')
  bot = bots.normalizeBotRecord({ name: 'helper' })
})

const conflict = { statusCode: 409, errorCode: 'BOT_MEMORY_CONFLICT' }
const digest = (text) => createHash('sha256').update(text).digest('hex')

function toolWrite(markdown, options) {
  return memory.writeWorkspaceMemory({ markdown }, bot.workspacePath, options)
}

describe('bot memory versions', () => {
  it('distinguishes an absent file from an empty one and hashes the unmodified UTF-8 bytes', async () => {
    expect(await bots.readBotMemoryVersion(bot)).toEqual({ content: '', revision: null })
    expect(await bots.writeBotMemory(bot, null, { expectedRevision: null })).toBe(bot.memoryFile)
    expect(await bots.readBotMemoryVersion(bot)).toEqual({ content: '', revision: digest('') })
    await expect(toolWrite('too late', { expectedRevision: null })).rejects.toMatchObject(conflict)
    const content = '\uFEFF# 记忆\r\n  保留空格  \r\n'
    await toolWrite(content, { expectedRevision: digest('') })
    expect(await bots.readBotMemoryVersion(bot)).toEqual({ content, revision: digest(content) })
    expect(await memory.getWorkspaceMemoryRevision(bot.workspacePath)).toBe(digest(content))
    await fs.unlink(bot.memoryFile)
    await expect(bots.writeBotMemory(bot, 'stale', { expectedRevision: digest(content) })).rejects.toMatchObject(conflict)
    expect(await fs.readdir(bot.workspacePath)).toEqual([])
  })

  it('derives content and revision from the same bytes even when another writer immediately replaces the file', async () => {
    await bots.writeBotMemory(bot, 'snapshot')
    const originalRead = fs.readFile
    const read = vi.spyOn(fs, 'readFile').mockImplementationOnce(async (...args) => {
      const bytes = await originalRead(...args)
      await fs.writeFile(bot.memoryFile, 'changed')
      return bytes
    })
    try {
      expect(await bots.readBotMemoryVersion(bot)).toEqual({ content: 'snapshot', revision: digest('snapshot') })
      expect(await originalRead(bot.memoryFile, 'utf8')).toBe('changed')
    } finally {
      read.mockRestore()
    }
  })

  it.each(['ui', 'tool'])('serializes both writers when %s queues first and checks the revision inside the lock', async (first) => {
    await bots.writeBotMemory(bot, 'old')
    const beforeCommit = vi.fn()
    const options = { expectedRevision: digest('old'), beforeCommit }
    const ui = () => bots.writeBotMemory(bot, 'ui', options)
    const tool = () => toolWrite('tool', options)
    const [winner, loser] = await Promise.allSettled(first === 'ui' ? [ui(), tool()] : [tool(), ui()])
    expect(winner.status).toBe('fulfilled')
    expect(loser).toMatchObject({ status: 'rejected', reason: conflict })
    expect(beforeCommit).toHaveBeenCalledTimes(1)
    expect(await fs.readFile(bot.memoryFile, 'utf8')).toBe(first)
    expect(await fs.readdir(bot.workspacePath)).toEqual(['MEMORY.md'])
  })

  it('rejects a late reflection after a newer unversioned UI edit without imposing tool limits on the UI', async () => {
    await toolWrite('old')
    const { revision } = await bots.readBotMemoryVersion(bot)
    const edited = '文'.repeat(6000)
    await expect(toolWrite(edited)).rejects.toMatchObject({ statusCode: 400 })
    expect(await bots.writeBotMemory(bot, edited)).toBe(bot.memoryFile)
    await expect(toolWrite('late result', { expectedRevision: revision })).rejects.toMatchObject(conflict)
    expect(await bots.readBotMemory(bot)).toBe(edited)
  })

  it('allows a synchronous veto only after staging and removes the temporary file without poisoning the queue', async () => {
    await toolWrite('original')
    const veto = new Error('cancelled')
    const beforeCommit = () => {
      const staged = readdirSync(bot.workspacePath).filter((name) => name.endsWith('.tmp'))
      expect(staged).toHaveLength(1)
      expect(readFileSync(path.join(bot.workspacePath, staged[0]), 'utf8')).toBe('pending')
      expect(readFileSync(bot.memoryFile, 'utf8')).toBe('original')
      throw veto
    }
    await expect(bots.writeBotMemory(bot, 'pending', { beforeCommit })).rejects.toBe(veto)
    expect(await fs.readdir(bot.workspacePath)).toEqual(['MEMORY.md'])
    await toolWrite('retried', { expectedRevision: digest('original') })
    expect(await bots.readBotMemory(bot)).toBe('retried')
  })

  it('does not overwrite a new edit that arrives as the workspace template is seeded', async () => {
    const exists = vi.spyOn(memory, 'workspaceMemoryFileExists').mockImplementationOnce(async () => {
      await toolWrite('first user edit')
      return false
    })
    try {
      await bots.ensureBotWorkspace(bot)
      expect(exists).toHaveBeenCalledWith(bot.memoryFile)
      expect(await bots.readBotMemory(bot)).toBe('first user edit')
    } finally {
      exists.mockRestore()
    }
  })

  it('does not mistake an invalid file type for a missing document', async () => {
    await fs.mkdir(bot.memoryFile, { recursive: true })
    await expect(bots.readBotMemoryVersion(bot)).rejects.toThrow()
    await expect(toolWrite('bad')).rejects.toThrow()
    expect(await fs.readdir(bot.workspacePath)).toEqual(['MEMORY.md'])
  })

  it.each(['workspace', 'file'])('refuses to follow a %s symlink on reads or either write path', async (kind) => {
    const target = path.join(path.dirname(bot.workspacePath), 'target')
    const targetFile = path.join(target, 'MEMORY.md')
    await fs.mkdir(target, { recursive: true })
    await fs.writeFile(targetFile, 'untouched')
    if (kind === 'workspace') {
      await fs.symlink(target, bot.workspacePath, 'junction')
    } else {
      await fs.mkdir(bot.workspacePath)
      try {
        await fs.symlink(targetFile, bot.memoryFile, 'file')
      } catch (error) {
        if (process.platform !== 'win32' || error.code !== 'EPERM') throw error
        await fs.symlink(target, bot.memoryFile, 'junction')
      }
    }
    await expect(bots.readBotMemoryVersion(bot)).rejects.toThrow()
    await expect(bots.ensureBotWorkspace(bot)).rejects.toThrow()
    await expect(toolWrite('bad')).rejects.toThrow()
    await expect(bots.writeBotMemory(bot, 'bad')).rejects.toThrow()
    expect(await fs.readFile(targetFile, 'utf8')).toBe('untouched')
    expect(await fs.readdir(target)).toEqual(['MEMORY.md'])
  })
})

const defaults = {
  enabled: false, time: '03:00', mode: 'review', nextRunAt: null, lastRunAt: null,
  lastStatus: null, revision: 0, fingerprint: null, lastDeepAt: null,
}

describe('bot reflection settings', () => {
  it('opts in strictly and only accepts a 24-hour HH:mm time and known fields', () => {
    expect(bot.reflection).toEqual(defaults)
    expect(bots.normalizeReflection(null)).toEqual(defaults)
    for (const time of ['3:00', '24:00', '12:60', '03:00:00', ['13:00']]) {
      expect(bots.normalizeReflection({
        enabled: 'true', time, mode: 'auto', nextRunAt: 1, lastRunAt: {}, lastStatus: 'running',
        revision: -1, fingerprint: false, lastDeepAt: [], extra: true,
      })).toEqual(defaults)
    }
    const reflection = {
      enabled: true, time: '23:59', mode: 'safe', nextRunAt: '2026-12-22T23:59:00Z',
      lastRunAt: '2026-12-21T23:59:00Z', lastStatus: 'unchanged', revision: 3,
      fingerprint: 'hash', lastDeepAt: '2026-12-20T23:59:00Z',
    }
    const previous = bots.normalizeBotRecord({ reflection }, bot)
    expect(bots.normalizeBotRecord({ reflection: { nextRunAt: null } }, previous).reflection)
      .toEqual({ ...reflection, nextRunAt: null })
  })

  it('provides defaults on historical records and preserves concurrent partial updates to settings, results and heartbeat', async () => {
    const { atomicUpdate } = await import('../../server/storage.mjs')
    const legacy = { ...bot, sessionId: 'bot-legacy' }
    delete legacy.reflection
    await atomicUpdate(bots.BOT_STORE, () => ({ [bot.id]: legacy }))
    expect((await bots.getBotRecord(bot.id)).reflection).toEqual(defaults)
    expect((await bots.listBotRecords())[0].reflection).toEqual(defaults)
    expect((await bots.findBotBySessionId('bot-legacy')).reflection).toEqual(defaults)
    const result = { lastStatus: 'done', lastRunAt: '2026-12-21T03:00:00Z', fingerprint: 'saved' }
    await Promise.all([
      bots.patchBotRecord(bot.id, ({ reflection }) => ({ reflection: { enabled: true, revision: reflection.revision + 1 } })),
      bots.patchBotRecord(bot.id, { reflection: result }),
      bots.patchBotRecord(bot.id, { heartbeat: { intervalMinutes: 42 } }),
      bots.patchBotRecord(bot.id, ({ reflection }) => ({ reflection: { time: '00:00', revision: reflection.revision + 1 } })),
    ])
    const saved = await bots.getBotRecord(bot.id)
    expect(saved.reflection).toEqual({ ...defaults, ...result, enabled: true, time: '00:00', revision: 2 })
    expect(saved.heartbeat.intervalMinutes).toBe(42)
    const reset = await bots.patchBotRecord(bot.id, { reflection: { lastStatus: 'failed', fingerprint: null } })
    expect(reset.reflection).toEqual({ ...saved.reflection, lastStatus: 'failed', fingerprint: null })
  })
})
