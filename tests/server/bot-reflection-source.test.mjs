import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectReflectionSource } from '../../server/bot-reflection-source.mjs'
import { readSessionStateTail } from '../../server/session-state-service.mjs'

vi.mock('../../server/session-state-service.mjs', () => ({ readSessionStateTail: vi.fn() }))
vi.mock('../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: vi.fn() }))

let dir
let root
let bot

beforeEach(async () => {
  dir = await fs.mkdtemp(path.resolve('.reflection-source-test-'))
  root = path.join(dir, 'bot')
  await fs.mkdir(path.join(root, '.bot', 'scripts'), { recursive: true })
  await fs.mkdir(path.join(root, 'scripts'))
  bot = { workspacePath: root, sessionId: 'bot-example' }
  readSessionStateTail.mockReset().mockResolvedValue({ messages: [] })
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

const write = (file, value) => fs.writeFile(path.join(root, file), value)

describe('collectReflectionSource', () => {
  it('preserves exact UTF-8 memory, including BOM, CRLF, trailing whitespace and empty files', async () => {
    for (const raw of ['\uFEFF  记忆\r\n\r\n  ', '', 'a'.repeat(16 * 1024)]) {
      await write('MEMORY.md', raw)
      const result = await collectReflectionSource(bot)
      expect(result.memory).toBe(raw)
      expect(result.limited).toEqual([])
    }
  })

  it('never substitutes partial or unsafe memory, even if the configured memoryFile points elsewhere', async () => {
    await write('../external.md', 'outside')
    bot.memoryFile = path.join(dir, 'external.md')
    for (const raw of [null, '界'.repeat(5462), Buffer.from([0xff]), 'bad\0data', 'password: example-only-value']) {
      if (raw !== null) await write('MEMORY.md', raw)
      const result = await collectReflectionSource(bot)
      expect(result.memory).toBeNull()
      expect(result.limited).toContain('memory')
    }
  })

  it('reads bounded UTF-8 tails and excludes sensitive documents and failure details', async () => {
    await write('.bot/worklog.md', `old${'字'.repeat(4000)}new`)
    await write('.bot/heartbeat.md', `start${'y'.repeat(9000)}end`)
    const result = await collectReflectionSource(bot)
    expect(result.worklog).toBe(`${'字'.repeat(2729)}new`)
    expect(result.heartbeat.endsWith('end')).toBe(true)
    expect(result.heartbeat).toHaveLength(8192)
    expect(result.limited).toEqual(['heartbeat', 'memory', 'worklog'])
    await write('.bot/worklog.md', 'Cookie: dummy')
    await write('.bot/heartbeat.md', 'Authorization: Bearer placeholder')
    bot.heartbeat = { lastError: 'password = example-only-value', consecutiveFailures: 1 }
    expect(await collectReflectionSource(bot)).toMatchObject({
      worklog: '', heartbeat: '', heartbeatState: { lastError: null, consecutiveFailures: 1 }, limited: result.limited,
    })
  })

  it('sorts a private nonrecursive inventory, reports exact duplicates but never code, digests or sensitive names', async () => {
    const code = 'throw new Error("never execute")'
    for (const file of ['scripts/rerun.py', 'task.js', '.bot/scripts/job.ps1']) await write(file, code)
    await write('scripts/not-duplicate.sh', code + '\n')
    await write('token.js', 'private')
    await write('scripts/unsafe.mjs', 'const password = "example-only-value"')
    await write('scripts/huge.sh', 'z'.repeat(70_000))
    await write('.bot/ignored.js', code)
    const result = await collectReflectionSource(bot)
    expect(result.scripts).toEqual([
      { path: '.bot/scripts/job.ps1' },
      { path: 'scripts/not-duplicate.sh' },
      { path: 'scripts/rerun.py', duplicateOf: '.bot/scripts/job.ps1' },
      { path: 'task.js', duplicateOf: '.bot/scripts/job.ps1' },
    ])
    expect(JSON.stringify(result)).not.toContain(code)
    expect(result.limited).toContain('scripts')
    expect(JSON.stringify(await collectReflectionSource(bot))).toEqual(JSON.stringify(result))
    await write('scripts/not-duplicate.sh', 'changed')
    const changed = await collectReflectionSource(bot)
    expect(changed.scripts).toEqual(result.scripts)
    expect(changed.scriptVersion).not.toBe(result.scriptVersion)
  })

  it('marks inventory truncation and makes the chosen subset independent of creation order', async () => {
    for (let i = 50; i >= 0; i--) await write(`scripts/s${100 + i}.js`, `log(${i})`)
    const result = await collectReflectionSource(bot)
    expect(result.scripts).toHaveLength(48)
    expect(result.scripts.at(-1)).toEqual({ path: 'scripts/s147.js' })
    expect(result.limited).toContain('scripts')
  })

  it('rejects redirected roots, intermediate directory links and hardlinks to other files', async () => {
    await write('../external.md', 'outside')
    await fs.link(path.join(dir, 'external.md'), path.join(root, 'MEMORY.md'))
    await fs.mkdir(path.join(dir, 'other'))
    await write('../other/heartbeat.md', 'outside')
    await write('../other/task.js', 'outside')
    for (const name of ['.bot', 'scripts']) {
      await fs.rm(path.join(root, name), { recursive: true })
      await fs.symlink(path.join(dir, 'other'), path.join(root, name), 'junction')
    }
    await fs.symlink(root, path.join(dir, 'redirect'), 'junction')
    for (const workspacePath of [root, path.join(dir, 'redirect')]) {
      const result = await collectReflectionSource({ ...bot, workspacePath })
      expect(result).toMatchObject({ memory: null, scripts: [], heartbeat: '', worklog: '', limited: ['heartbeat', 'memory', 'scripts', 'worklog'] })
    }
  })

  it('projects actual wakes, failures and final text only, independent of idle checks and future schedules', async () => {
    const timestamp = '2026-11-21T12:34:56.000Z'
    bot.heartbeat = { lastWakeAt: timestamp, lastError: 'quota exceeded', consecutiveFailures: 2 }
    readSessionStateTail.mockResolvedValue({ messages: [
      { role: 'user', content: 'actual task' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'actual answer' }] },
      { role: 'user', content: '[心跳] hidden' },
      { role: 'user', timestamp, details: { quickforgeBotHeartbeat: { wakeReason: 'manual' } }, content: 'hidden'.repeat(1000) },
      { role: 'assistant', content: [{ type: 'text', text: 'hidden' }, { type: 'toolCall', arguments: 'hidden' }] },
      { role: 'toolResult', content: 'hidden' },
      { role: 'user', content: 'password=hidden-example' },
      { role: 'assistant', content: '<think>hidden</think>' },
      { role: 'assistant', content: 'hidden', stopReason: 'error', errorMessage: 'timeout' },
      { role: 'assistant', content: '[报告] task finished' },
    ] })
    const result = await collectReflectionSource(bot)
    expect(readSessionStateTail).toHaveBeenCalledWith('bot-example', 100)
    expect(result.messages).toEqual([
      { role: 'user', text: 'actual task', timestamp: null },
      { role: 'assistant', text: 'actual answer', timestamp: null },
      { role: 'heartbeat', timestamp: null, reason: null },
      { role: 'heartbeat', timestamp, reason: 'manual' },
      { role: 'failure', timestamp: null, text: 'timeout' },
      { role: 'assistant', text: '[报告] task finished', timestamp: null },
    ])
    expect(result.heartbeatState).toEqual(bot.heartbeat)
    expect(result.limited).toContain('messages')
    Object.assign(bot.heartbeat, { nextRunAt: timestamp, lastIdleReason: 'busy' })
    expect(JSON.stringify(await collectReflectionSource(bot))).toEqual(JSON.stringify(result))
  })

  it('retains the latest bounded window, never querying a non-bot session or leaking storage failures', async () => {
    await collectReflectionSource({ ...bot, sessionId: 'ordinary-session' })
    expect(readSessionStateTail).not.toHaveBeenCalled()
    readSessionStateTail.mockRejectedValueOnce(new Error('hidden storage error'))
    expect(await collectReflectionSource(bot)).toMatchObject({ messages: [], limited: ['memory', 'messages'] })
    readSessionStateTail.mockResolvedValue({ messages: Array.from({ length: 150 }, (_, i) => ({ role: 'user', content: String(i) })) })
    const result = await collectReflectionSource(bot)
    expect(result.messages).toHaveLength(24)
    expect(result.messages[0].text).toBe('126')
    expect(result.messages.at(-1).text).toBe('149')
    expect(result.limited).toContain('messages')
  })
})
