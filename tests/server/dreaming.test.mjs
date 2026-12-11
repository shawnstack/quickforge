import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import { createDreamingRepository } from '../../server/sqlite/dreaming-repository.mjs'
import {
  MAX_BOT_CHAR_RATIO,
  collectSessionEntries,
  collectTranscript,
  detectContentLanguage,
  isBotSession,
} from '../../server/dreaming/collect.mjs'

let directory
let databasePath
let storage
let repository

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'qf-dreaming-test-'))
  databasePath = path.join(directory, 'quickforge.sqlite3')
  storage = await initializeSqliteStorage({ dataDir: directory, databasePath })
  repository = createDreamingRepository(storage)
})

afterEach(async () => {
  await closeSqliteStorage()
  await rm(directory, { recursive: true, force: true })
})

function insertSession({ sessionId = 's1', projectId = 'p1', messages = [], updatedAtMs = 1000 }) {
  storage.prepare(`INSERT INTO sessions (
      scope, project_id, session_id, title, created_at, updated_at, message_count,
      state_version, body_json, meta_json, revision, updated_at_ms
    ) VALUES ('project', ?, ?, 'test session', '2026-10-26T00:00:00.000Z', '2026-10-26T00:10:00.000Z', ?, 1, '{"split":true}', '{}', 1, ?)`)
    .run(projectId, sessionId, messages.length, updatedAtMs)
  messages.forEach((message, index) => {
    storage.prepare(`INSERT INTO session_messages (scope, project_id, session_id, seq, message_id, message_json, message_digest)
      VALUES ('project', ?, ?, ?, ?, ?, ?)`)
      .run(projectId, sessionId, index, `${sessionId}-m${index}`, JSON.stringify(message), 'a'.repeat(64))
  })
}

describe('dreaming schema', () => {
  it('keeps only the run log', () => {
    const tables = storage.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all().map((row) => row.name)
    expect(tables).toContain('dreaming_runs')
    for (const dropped of ['memories', 'memories_fts', 'memory_events', 'memory_embeddings']) {
      expect(tables).not.toContain(dropped)
    }
  })

  it('records a run with its window and its per-session report', () => {
    const run = repository.createRun({ trigger: 'manual', periodFrom: 0, periodTo: 1000, startedAt: 1000 })
    expect(run).toMatchObject({ trigger: 'manual', status: 'running', periodFrom: 0, periodTo: 1000 })
    const finished = repository.finishRun(run.id, {
      status: 'succeeded',
      sessionCount: 2,
      createdCount: 3,
      retiredCount: 1,
      operations: {
        sessions: [{ ok: true, sessionId: 's1', toolCalls: 2, actions: [], durationMs: 10 }],
        actions: [{ kind: 'write', scope: 'working', name: '一.md', title: '一' }],
        snapshot: '/tmp/snap/run',
        snapshotFiles: { workingMemory: 1, experiences: 0 },
        stopped: null,
      },
      finishedAt: 2000,
      durationMs: 1000,
    })
    expect(finished).toMatchObject({ status: 'succeeded', sessionCount: 2, createdCount: 3, retiredCount: 1 })
    expect(finished.operations).toMatchObject({
      sessions: [{ sessionId: 's1' }],
      actions: [{ kind: 'write', name: '一.md' }],
      snapshot: '/tmp/snap/run',
      stopped: null,
    })
    expect(repository.latestSucceededPeriodTo()).toBe(1000)
    expect(repository.countRuns()).toBe(1)
    expect(repository.listRuns()).toHaveLength(1)
  })

  it('rejects an unknown trigger or status', () => {
    expect(() => repository.createRun({ trigger: 'nope', periodFrom: 0, periodTo: 1, startedAt: 1 })).toThrow(/trigger/)
    const run = repository.createRun({ trigger: 'schedule', periodFrom: 0, periodTo: 1, startedAt: 1 })
    expect(() => repository.finishRun(run.id, { status: 'nope' })).toThrow(/status/)
  })
})

describe('transcript projection', () => {
  it('projects only user turns and assistant final answers', () => {
    insertSession({
      messages: [
        { role: 'user', content: [{ type: 'text', text: '实现 dreaming 功能' }] },
        { role: 'assistant', content: [{ type: 'toolCall', name: 'run_command', arguments: { command: 'npm run test' } }] },
        { role: 'toolResult', toolName: 'run_command', content: [{ type: 'text', text: `RESULT_START${'x'.repeat(2000)}RESULT_END` }] },
        { role: 'assistant', content: [{ type: 'text', text: '测试全部通过，接下来改 schema。' }] },
        { role: 'user', content: [{ type: 'text', text: '好' }] },
        { role: 'assistant', content: [{ type: 'text', text: '已按方案改完。' }], stopReason: 'stop' },
      ],
      updatedAtMs: 5000,
    })
    const collected = collectTranscript({ from: 0, to: 10_000 })
    expect(collected.sessionCount).toBe(1)
    expect(collected.transcript).toContain('user: 实现 dreaming 功能')
    expect(collected.transcript).toContain('assistant: 测试全部通过')
    expect(collected.transcript).toContain('assistant: 已按方案改完')
    expect(collected.transcript).not.toContain('tool(run_command)')
    expect(collected.transcript).not.toContain('RESULT_START')
    expect(collected.sessions[0].preview.length).toBeLessThanOrEqual(1300)
  })

  it('keeps compaction summaries and drops tool-only and aborted answers', () => {
    insertSession({
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: '<compact_summary>之前做完了 dreaming 的存储层</compact_summary>' }],
          details: { quickforgeCompaction: { version: 1, kind: 'summary' } },
        },
        { role: 'assistant', content: [{ type: 'toolCall', name: 'read_file', arguments: { path: 'a.mjs' } }] },
        { role: 'assistant', content: [{ type: 'text', text: '被中断的中间推理' }], stopReason: 'aborted' },
        { role: 'assistant', content: [{ type: 'text', text: '最终结论：用 FTS5。' }] },
      ],
      updatedAtMs: 5000,
    })
    const collected = collectTranscript({ from: 0, to: 10_000 })
    expect(collected.transcript).toContain('history(compacted): 之前做完了 dreaming 的存储层')
    expect(collected.transcript).toContain('assistant: 最终结论：用 FTS5。')
    expect(collected.transcript).not.toContain('被中断的中间推理')
    expect(collected.transcript).not.toContain('read_file')
  })

  it('only reads sessions inside the window', () => {
    insertSession({ sessionId: 'inside', messages: [{ role: 'user', content: 'a' }], updatedAtMs: 5000 })
    insertSession({ sessionId: 'outside', messages: [{ role: 'user', content: 'b' }], updatedAtMs: 90_000 })
    const collected = collectTranscript({ from: 0, to: 10_000 })
    expect(collected.transcript).toContain('session:inside')
    expect(collected.transcript).not.toContain('session:outside')
  })
})

describe('per-session collection for the curator', () => {
  it('returns one unmerged entry per session, oldest first', () => {
    insertSession({ sessionId: 'b', messages: [{ role: 'user', content: '后来' }], updatedAtMs: 9000 })
    insertSession({ sessionId: 'a', messages: [{ role: 'user', content: '先' }], updatedAtMs: 3000 })
    const collected = collectSessionEntries({ from: 0, to: 10_000 })
    expect(collected.sessions.map((session) => session.sessionId)).toEqual(['a', 'b'])
    expect(collected.sessions[0].transcript).toContain('user: 先')
    expect(collected.sessions[1].transcript).toContain('user: 后来')
  })

  it('does not drop a session just because earlier ones were long', () => {
    for (let index = 0; index < 5; index += 1) {
      insertSession({
        sessionId: `long-${index}`,
        messages: [{ role: 'user', content: 'x'.repeat(20_000) }],
        updatedAtMs: 1000 + index,
      })
    }
    const collected = collectSessionEntries({ from: 0, to: 10_000 })
    expect(collected.sessions).toHaveLength(5)
  })

  it('counts correction signals so the run page can explain why a session mattered', () => {
    insertSession({ sessionId: 'corrected', messages: [{ role: 'user', content: '这个实现不对，应该先跑测试' }], updatedAtMs: 2000 })
    const collected = collectSessionEntries({ from: 0, to: 10_000 })
    expect(collected.sessions[0].correctionSignals).toBe(1)
  })
})

describe('layered session quota', () => {
  // Long filler, so a session's transcript block can be made bigger than the bot
  // character budget without touching the message-count caps.
  function fillerMessages(count) {
    return Array.from({ length: count }, () => ({ role: 'user', content: 'x'.repeat(1400) }))
  }

  it('does not let bot heartbeats take over the session window', () => {
    for (let index = 0; index < 5; index += 1) {
      insertSession({
        sessionId: `bot-${index}-abc`,
        messages: [{ role: 'user', content: `心跳 ${index}` }],
        updatedAtMs: 9000 + index,
      })
    }
    insertSession({ sessionId: 'scheduled-task-1-xyz', messages: [{ role: 'user', content: '定时任务' }], updatedAtMs: 9005 })
    insertSession({ sessionId: 'user-a', messages: [{ role: 'user', content: '先问的' }], updatedAtMs: 1000 })
    insertSession({ sessionId: 'user-b', messages: [{ role: 'user', content: '后问的' }], updatedAtMs: 2000 })

    const collected = collectTranscript({ from: 0, to: 10_000 })
    const ids = collected.sessions.map((session) => session.sessionId)
    expect(ids).toContain('user-a')
    expect(ids).toContain('user-b')
    expect(ids.filter(isBotSession)).toEqual(['scheduled-task-1-xyz', 'bot-4-abc'])
    expect(collected.totalSessions).toBe(4)
  })

  it('gives the whole window to the user when no bot session exists', () => {
    for (let index = 0; index < 5; index += 1) {
      insertSession({ sessionId: `user-${index}`, messages: [{ role: 'user', content: `第 ${index} 件事` }], updatedAtMs: 1000 + index })
    }
    const collected = collectTranscript({ from: 0, to: 10_000 })
    expect(collected.sessionCount).toBe(5)
    expect(collected.sessions.every((session) => !isBotSession(session.sessionId))).toBe(true)
  })

  it('applies the same cap to the per-session curator collection', () => {
    for (let index = 0; index < 5; index += 1) {
      insertSession({ sessionId: `bot-${index}-cur`, messages: [{ role: 'user', content: `心跳 ${index}` }], updatedAtMs: 9000 + index })
    }
    insertSession({ sessionId: 'user-cur', messages: [{ role: 'user', content: '用户的活' }], updatedAtMs: 1000 })

    const collected = collectSessionEntries({ from: 0, to: 10_000 })
    const ids = collected.sessions.map((session) => session.sessionId)
    expect(ids).toContain('user-cur')
    expect(ids.filter(isBotSession)).toHaveLength(2)
  })

  it('caps bot sessions at a fifth of the transcript budget', () => {
    insertSession({ sessionId: 'user-tiny', messages: [{ role: 'user', content: '一句话' }], updatedAtMs: 9000 })
    insertSession({ sessionId: 'bot-a', messages: fillerMessages(6), updatedAtMs: 8000 })
    insertSession({ sessionId: 'bot-b', messages: fillerMessages(6), updatedAtMs: 7000 })

    const collected = collectTranscript({ from: 0, to: 10_000, maxSessions: 40, maxTotalChars: 100_000 })
    const botChars = collected.sessions
      .filter((session) => isBotSession(session.sessionId))
      .reduce((total, session) => total + session.chars, 0)
    expect(botChars).toBeLessThanOrEqual(100_000 * MAX_BOT_CHAR_RATIO)
    expect(collected.sessions.filter((session) => isBotSession(session.sessionId))).toHaveLength(2)

    const squeezed = collectTranscript({ from: 0, to: 10_000, maxSessions: 40, maxTotalChars: 20_000 })
    expect(squeezed.sessions.filter((session) => isBotSession(session.sessionId))).toHaveLength(0)
    expect(squeezed.sessionCount).toBe(1)
  })

  it('redacts sensitive tokens, headers, URL credentials, JWTs, JSON secrets, and keys when allowSensitive is false', () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
    insertSession({
      sessionId: 'sensitive-1',
      messages: [
        {
          role: 'user',
          content: `使用 sk-1234567890abcdef123456、Authorization: Bearer supersecrettoken99、https://admin:dbSecret99@db.internal:5432/app、${fakeJwt} 以及 {"apiKey": "myjsonapikey1234", "clientSecret": "myclientsecret99"} 登录，提交号 a1b2c3d4e5f6 正常。`,
        },
        { role: 'assistant', content: '收到，不要把 OPENAI_API_KEY=abcdefgh12345678 或 password=mysecretpass123 存盘，普通链接 https://example.com/docs 保留。' },
      ],
      updatedAtMs: 5000,
    })

    const filtered = collectSessionEntries({ from: 0, to: 10_000, allowSensitive: false })
    const transcript = filtered.sessions[0].transcript
    expect(transcript).not.toContain('sk-1234567890abcdef123456')
    expect(transcript).not.toContain('supersecrettoken99')
    expect(transcript).not.toContain('dbSecret99')
    expect(transcript).not.toContain(fakeJwt)
    expect(transcript).not.toContain('myjsonapikey1234')
    expect(transcript).not.toContain('myclientsecret99')
    expect(transcript).not.toContain('mysecretpass123')
    expect(transcript).not.toContain('abcdefgh12345678')
    expect(transcript).toContain('https://admin:[REDACTED]@db.internal:5432/app')
    expect(transcript).toContain('[REDACTED_JWT]')
    expect(transcript).toContain('a1b2c3d4e5f6')
    expect(transcript).toContain('https://example.com/docs')

    const raw = collectSessionEntries({ from: 0, to: 10_000, allowSensitive: true })
    expect(raw.sessions[0].transcript).toContain('sk-1234567890abcdef123456')
  })

  it('keeps experience usage counters synced across rename, delete, and snapshot prune', async () => {
    const { createExperienceUsageRepository } = await import('../../server/sqlite/experience-usage-repository.mjs')
    const usage = createExperienceUsageRepository(storage)
    usage.recordRead('旧经验.md', 1000)
    usage.recordRead('旧经验.md', 2000)
    usage.recordRead('孤儿经验.md', 3000)

    expect(usage.renameEntry('旧经验.md', '新经验.md')).toBe(true)
    const afterRename = usage.listUsage()
    expect(afterRename.has('旧经验.md')).toBe(false)
    expect(afterRename.get('新经验.md')).toEqual({ readCount: 2, lastReadAt: 2000 })

    expect(usage.pruneMissing(['新经验.md'])).toBe(1)
    expect(usage.listUsage().has('孤儿经验.md')).toBe(false)

    expect(usage.deleteEntry('新经验.md')).toBe(true)
    expect(usage.listUsage().size).toBe(0)
  })
})

describe('content language', () => {
  it('detects Chinese from the user turns', () => {
    expect(detectContentLanguage(['帮我改一下这个接口', '顺便跑下 npm run test'])).toBe('zh')
    expect(detectContentLanguage(['please refactor this module', 'and run the tests'])).toBe('en')
    expect(detectContentLanguage([''])).toBeNull()
    expect(detectContentLanguage(['ok'])).toBeNull()
  })
})
