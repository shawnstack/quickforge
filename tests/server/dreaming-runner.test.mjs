import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import { createDreamingRepository } from '../../server/sqlite/dreaming-repository.mjs'
import {
  QUIET_HOUSEKEEPING_COOLDOWN_MS,
  isDreamingRunning,
  nextScheduledRunAt,
  resolveDreamingModel,
  runDreaming,
} from '../../server/dreaming/runner.mjs'
import { normalizeDreamingSettings } from '../../server/dreaming/settings.mjs'

const settingsState = { current: normalizeDreamingSettings(null) }
vi.mock('../../server/dreaming/settings.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readDreamingSettings: async () => settingsState.current,
    saveDreamingSettings: async (patch) => {
      settingsState.current = actual.normalizeDreamingSettings({ ...settingsState.current, ...patch })
      return settingsState.current
    },
  }
})

const modelState = { catalog: null, active: null, explicit: null, bindingThrows: false }
vi.mock('../../server/model-catalog.mjs', () => ({
  resolveModelBinding: async () => {
    if (modelState.bindingThrows) throw new Error('model_not_configured')
    return modelState.explicit ? { model: modelState.explicit, modelRef: null } : null
  },
  resolveImplicitModelPreference: async (value) => (value ? modelState.active : modelState.catalog),
}))
vi.mock('../../server/storage.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readStore: async () => (modelState.active ? { 'active-model': { modelSnapshot: modelState.active } } : {}),
  }
})

const workingMemoryState = { enabled: true }
vi.mock('../../server/working-memory.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    isWorkingMemoryEnabled: async () => workingMemoryState.enabled,
  }
})

const snapshotCalls = []
const snapshotState = { fail: null }
vi.mock('../../server/dreaming/snapshot.mjs', () => ({
  MAX_SNAPSHOTS: 10,
  snapshotMemory: async ({ runId }) => {
    if (snapshotState.fail) throw new Error(snapshotState.fail)
    snapshotCalls.push(runId)
    return { dir: `/tmp/snap/${runId}`, workingMemoryFiles: 2, experienceFiles: 1 }
  },
  restoreMemorySnapshot: async () => ({ workingMemoryFiles: 0, experienceFiles: 0 }),
  pruneSnapshots: async () => ({ removed: 0 }),
  snapshotDirOf: (runId) => `/tmp/snap/${runId}`,
}))
const indexRefreshes = []
vi.mock('../../server/experiences.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readExperienceIndex: async () => {
      indexRefreshes.push(Date.now())
      return { markdown: '', entries: [], changed: false, file: '/tmp/index.md' }
    },
  }
})

let directory
let storage
let repository

const MODEL = { provider: 'mock', id: 'mock-model', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }

function insertSession({ sessionId = 's1', projectId = 'p1', updatedAtMs = 5000, messages }) {
  storage.prepare(`INSERT INTO sessions (
      scope, project_id, session_id, title, created_at, updated_at, message_count,
      state_version, body_json, meta_json, revision, updated_at_ms
    ) VALUES ('project', ?, ?, 'work', '2026-10-26T00:00:00.000Z', '2026-10-26T00:10:00.000Z', ?, 1, '{"split":true}', '{}', 1, ?)`)
    .run(projectId, sessionId, messages.length, updatedAtMs)
  messages.forEach((message, index) => {
    storage.prepare(`INSERT INTO session_messages (scope, project_id, session_id, seq, message_id, message_json, message_digest)
      VALUES ('project', ?, ?, ?, ?, ?, ?)`)
      .run(projectId, sessionId, index, `${sessionId}-m${index}`, JSON.stringify(message), 'a'.repeat(64))
  })
}

const MESSAGES = [
  { role: 'user', content: [{ type: 'text', text: '发布一个小版本' }] },
  { role: 'assistant', content: [{ type: 'toolCall', name: 'run_command', arguments: { command: 'npm run build' } }] },
  { role: 'toolResult', toolName: 'run_command', content: [{ type: 'text', text: 'built in 6.36s' }] },
  { role: 'assistant', content: [{ type: 'text', text: '已经发好了。' }] },
]

/** Records each curator turn so tests can assert order, count and inputs. */
function createCuratorStub(results = []) {
  const calls = []
  const stub = async (input) => {
    calls.push(input)
    const next = results[calls.length - 1]
    return next ?? {
      ok: true,
      sessionId: input.session.sessionId,
      reply: '整理完了。',
      toolCalls: 3,
      blockedCalls: [],
      actions: [],
      durationMs: 5,
    }
  }
  stub.calls = calls
  return stub
}

beforeEach(async () => {
  settingsState.current = normalizeDreamingSettings({ enabled: true })
  workingMemoryState.enabled = true
  modelState.catalog = MODEL
  modelState.active = MODEL
  modelState.explicit = null
  modelState.bindingThrows = false
  snapshotCalls.length = 0
  snapshotState.fail = null
  indexRefreshes.length = 0
  directory = await mkdtemp(path.join(os.tmpdir(), 'qf-dreaming-runner-'))
  storage = await initializeSqliteStorage({ dataDir: directory, databasePath: path.join(directory, 'quickforge.sqlite3') })
  repository = createDreamingRepository(storage)
})

afterEach(async () => {
  await closeSqliteStorage()
  await rm(directory, { recursive: true, force: true })
})

describe('runDreaming', () => {
  it('does nothing when dreaming is disabled', async () => {
    settingsState.current = normalizeDreamingSettings({ enabled: false })
    insertSession({ messages: MESSAGES })
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository })
    expect(result).toMatchObject({ skipped: true, reason: 'disabled' })
  })

  it('skips without touching memory when the window holds no sessions', async () => {
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository })
    expect(result).toMatchObject({ skipped: true, reason: 'no_sessions' })
    expect(snapshotCalls).toEqual([])
  })

  it('processes every session, one curator turn each, oldest first', async () => {
    insertSession({ sessionId: 'later', updatedAtMs: 8000, messages: MESSAGES })
    insertSession({ sessionId: 'earlier', updatedAtMs: 4000, messages: MESSAGES })
    const curator = createCuratorStub()
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })

    expect(curator.calls.map((call) => call.session.sessionId)).toEqual(['earlier', 'later'])
    expect(result.run).toMatchObject({ status: 'succeeded', sessionCount: 2 })
    expect(result.run.operations.sessions).toHaveLength(2)
  })

  it('takes the memory snapshot before the first curator turn', async () => {
    insertSession({ messages: MESSAGES })
    const order = []
    const curator = async (input) => {
      order.push('curator')
      return { ok: true, sessionId: input.session.sessionId, reply: '', toolCalls: 0, actions: [], durationMs: 1 }
    }
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    order.push(...snapshotCalls.map(() => 'snapshot'))
    expect(snapshotCalls).toHaveLength(1)
    expect(snapshotCalls[0]).toBe(result.run.id)
    expect(order).toContain('curator')
    expect(result.run.operations.snapshotFiles).toEqual({ workingMemory: 2, experiences: 1 })
  })

  it('refuses to run when the snapshot cannot be taken', async () => {
    insertSession({ messages: MESSAGES })
    snapshotState.fail = 'disk full'
    const curator = createCuratorStub()
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    expect(curator.calls).toEqual([])
    expect(result.run.status).toBe('failed')
    expect(result.run.error).toContain('disk full')
  })

  it('summarises what the sessions wrote, promoted and archived', async () => {
    insertSession({ messages: MESSAGES })
    const curator = createCuratorStub([{
      ok: true,
      sessionId: 's1',
      reply: '写了两篇。',
      toolCalls: 4,
      actions: [
        { kind: 'write', scope: 'working', name: '一.md', title: '一', chars: 20 },
        { kind: 'write', scope: 'working', name: '二.md', title: '二', chars: 20 },
        { kind: 'write', scope: 'experience', name: '经验.md', title: '经验', chars: 30 },
        { kind: 'rename', scope: 'working', from: '旧.md', name: '新.md' },
        { kind: 'archive', scope: 'working', from: '过时.md', name: '过时.md' },
      ],
    }])
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    expect(result.run.createdCount).toBe(3)
    expect(result.run.updatedCount).toBe(1)
    expect(result.run.retiredCount).toBe(1)
    expect(result.run.summary).toContain('写工作记忆 2 篇')
    expect(result.run.summary).toContain('沉淀经验 1 条')
    expect(result.run.operations.actions).toHaveLength(5)
    expect(result.run.operations.actions.every((action) => action.sessionId === 's1')).toBe(true)
  })

  it('keeps going when one session fails, and only fails the run if every session did', async () => {
    insertSession({ sessionId: 'a', updatedAtMs: 4000, messages: MESSAGES })
    insertSession({ sessionId: 'b', updatedAtMs: 5000, messages: MESSAGES })
    insertSession({ sessionId: 'c', updatedAtMs: 6000, messages: MESSAGES })
    const mixed = createCuratorStub([
      { ok: false, sessionId: 'a', error: '模型超时', toolCalls: 0, actions: [], durationMs: 1 },
      { ok: true, sessionId: 'b', reply: '好了', toolCalls: 2, actions: [], durationMs: 1 },
      { ok: false, sessionId: 'c', error: '模型超时', toolCalls: 0, actions: [], durationMs: 1 },
    ])
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: mixed })
    expect(result.run.status).toBe('succeeded')
    expect(result.run.error).toContain('2 个会话处理失败')
  })

  it('fails the run when every session failed', async () => {
    insertSession({ sessionId: 'a', updatedAtMs: 4000, messages: MESSAGES })
    insertSession({ sessionId: 'b', updatedAtMs: 5000, messages: MESSAGES })
    const allFail = createCuratorStub([
      { ok: false, sessionId: 'a', error: 'x', toolCalls: 0, actions: [], durationMs: 1 },
      { ok: false, sessionId: 'b', error: 'x', toolCalls: 0, actions: [], durationMs: 1 },
    ])
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: allFail })
    expect(result.run.status).toBe('failed')
  })

  it('stops at a session boundary when the wall-clock budget runs out', async () => {
    insertSession({ sessionId: 'a', updatedAtMs: 4000, messages: MESSAGES })
    insertSession({ sessionId: 'b', updatedAtMs: 5000, messages: MESSAGES })
    const curator = createCuratorStub()
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator, maxRunMs: -1 })
    expect(curator.calls).toEqual([])
    expect(result.run.operations.stopped).toContain('时间预算用尽')
    expect(result.run.status).toBe('skipped')
  })

  it('rebuilds the experience index once at the end', async () => {
    insertSession({ sessionId: 'a', updatedAtMs: 4000, messages: MESSAGES })
    insertSession({ sessionId: 'b', updatedAtMs: 5000, messages: MESSAGES })
    await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: createCuratorStub() })
    expect(indexRefreshes).toHaveLength(1)
  })

  it('guards against concurrent runs', async () => {
    insertSession({ messages: MESSAGES })
    const curator = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { ok: true, sessionId: input.session.sessionId, reply: '', toolCalls: 0, actions: [], durationMs: 1 }
    }
    const first = runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    await vi.waitFor(() => expect(isDreamingRunning()).toBe(true))
    const second = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    expect(second).toMatchObject({ skipped: true, reason: 'already_running' })
    await first
    expect(isDreamingRunning()).toBe(false)
  })

  it('passes the detected language down to the curator', async () => {
    insertSession({
      messages: [
        { role: 'user', content: [{ type: 'text', text: '帮我把这个接口改成支持分页，然后跑一下测试' }] },
        { role: 'assistant', content: [{ type: 'text', text: '已经改成支持分页了，测试也通过了。' }] },
      ],
    })
    const curator = createCuratorStub()
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    expect(result.run.contentLanguage).toBe('zh')
    expect(curator.calls[0].contentLanguage).toBe('zh')
  })

  it('lets an explicit language setting override detection', async () => {
    insertSession({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'please refactor this module and run the tests' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Refactored, tests pass.' }] },
      ],
    })
    settingsState.current.contentLanguage = 'zh'
    const curator = createCuratorStub()
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    expect(result.run.contentLanguage).toBe('zh')
    expect(curator.calls[0].contentLanguage).toBe('zh')
  })

  it('pins the model chosen in settings and records which one ran', async () => {
    insertSession({ messages: MESSAGES })
    const pinned = { provider: 'zhipu', id: 'glm-4-plus', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }
    modelState.explicit = pinned
    settingsState.current.modelRef = { version: 1, source: 'custom', providerId: 'prov-1', modelId: 'glm-4-plus' }
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: createCuratorStub() })
    expect(result.run.modelLabel).toBe('zhipu/glm-4-plus')
  })

  it('falls back to the model last used in chat instead of the first catalog entry', async () => {
    insertSession({ messages: MESSAGES })
    const chatModel = { provider: 'deepseek', id: 'deepseek-chat', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }
    modelState.catalog = { provider: 'zhipu', id: 'glm-4.6v', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }
    modelState.active = chatModel
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: createCuratorStub() })
    expect(result.run.modelLabel).toBe('deepseek/deepseek-chat')
  })

  it('falls back when the pinned model was deleted', async () => {
    insertSession({ messages: MESSAGES })
    settingsState.current.modelRef = { version: 1, source: 'custom', providerId: 'gone', modelId: 'gone' }
    modelState.bindingThrows = true
    modelState.active = { provider: 'deepseek', id: 'deepseek-chat', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: createCuratorStub() })
    expect(result.run.status).toBe('succeeded')
    expect(result.run.modelLabel).toBe('deepseek/deepseek-chat')
  })

  it('fails cleanly when no model is configured', async () => {
    insertSession({ messages: MESSAGES })
    modelState.catalog = null
    modelState.active = null
    const curator = createCuratorStub()
    const result = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator })
    expect(result).toMatchObject({ skipped: false, reason: 'no_model' })
    expect(curator.calls).toEqual([])
    expect(snapshotCalls).toEqual([])
  })

  it('runs Phase 2 housekeeping on quiet windows with zero sessions when notes exist on disk', async () => {
    const { writeWorkingMemoryNote } = await import('../../server/working-memory.mjs')
    await writeWorkingMemoryNote({ dataDir: directory }, '旧状态笔记', '# 旧状态笔记\n\n已发布完成。')

    const curator = createCuratorStub()
    const housekeepingCalls = []
    const housekeeper = async (input) => {
      housekeepingCalls.push(input)
      return {
        ok: true,
        sessionId: 'housekeeping',
        reply: '归档了 1 篇过期笔记。',
        toolCalls: 2,
        actions: [{ kind: 'archive', scope: 'working', from: '旧状态笔记.md', name: '旧状态笔记.md' }],
        durationMs: 5,
      }
    }

    const result = await runDreaming({
      trigger: 'schedule',
      now: 10_000,
      repository,
      curator,
      housekeeper,
      dataDir: directory,
    })

    expect(result.skipped).toBe(false)
    expect(curator.calls).toEqual([])
    expect(housekeepingCalls).toHaveLength(1)
    expect(housekeepingCalls[0].sessionsProcessed).toBe(0)
    expect(result.run.status).toBe('succeeded')
    expect(result.run.retiredCount).toBe(1)
    expect(result.run.operations.housekeeping.sessionId).toBe('housekeeping')
    expect(result.run.summary).toContain('目录巡检完成')
  })

  it('runs Phase 2 housekeeping once at the end after processing multiple sessions', async () => {
    insertSession({ sessionId: 's1', updatedAtMs: 4000, messages: MESSAGES })
    insertSession({ sessionId: 's2', updatedAtMs: 5000, messages: MESSAGES })
    const curator = createCuratorStub()
    const housekeepingCalls = []
    const housekeeper = async (input) => {
      housekeepingCalls.push(input)
      return {
        ok: true,
        sessionId: 'housekeeping',
        reply: '晋升 1 条高频笔记。',
        toolCalls: 3,
        actions: [{ kind: 'write', scope: 'experience', name: '高频经验.md', title: '高频经验', chars: 40 }],
        durationMs: 4,
      }
    }

    const result = await runDreaming({
      trigger: 'manual',
      now: 10_000,
      repository,
      curator,
      housekeeper,
      dataDir: directory,
    })

    expect(curator.calls).toHaveLength(2)
    expect(housekeepingCalls).toHaveLength(1)
    expect(housekeepingCalls[0].sessionsProcessed).toBe(2)
    expect(result.run.createdCount).toBe(1)
    expect(result.run.operations.actions).toEqual([
      expect.objectContaining({ sessionId: 'housekeeping', scope: 'experience', name: '高频经验.md' }),
    ])
  })

  it('skips Phase 2 housekeeping and preserves the watermark when every Phase 1 session fails', async () => {
    insertSession({ sessionId: 'f1', updatedAtMs: 4000, messages: MESSAGES })
    insertSession({ sessionId: 'f2', updatedAtMs: 5000, messages: MESSAGES })
    const allFail = createCuratorStub([
      { ok: false, sessionId: 'f1', error: 'timeout', toolCalls: 0, actions: [], durationMs: 1 },
      { ok: false, sessionId: 'f2', error: 'timeout', toolCalls: 0, actions: [], durationMs: 1 },
    ])
    const housekeepingCalls = []
    const housekeeper = async (input) => {
      housekeepingCalls.push(input)
      return { ok: true, sessionId: 'housekeeping', reply: 'ok', toolCalls: 1, actions: [], durationMs: 1 }
    }
    const result = await runDreaming({ trigger: 'schedule', now: 10_000, repository, curator: allFail, housekeeper, dataDir: directory })
    expect(housekeepingCalls).toEqual([])
    expect(result.run.status).toBe('failed')
    expect(repository.latestSucceededPeriodTo()).toBeNull()
  })

  it('skips when working memory is disabled and no experiences exist, and restricts scope to experience when experiences exist', async () => {
    workingMemoryState.enabled = false
    insertSession({ sessionId: 's-disabled', updatedAtMs: 4000, messages: MESSAGES })
    const skipped = await runDreaming({ trigger: 'manual', now: 10_000, repository, curator: createCuratorStub(), dataDir: directory })
    expect(skipped).toMatchObject({ skipped: true, reason: 'memory_disabled' })

    const { writeExperience } = await import('../../server/experiences.mjs')
    await writeExperience({ dataDir: directory }, '已有经验', '# 已有经验\n\n- 怎么做：复用。\n')
    const curator = createCuratorStub()
    const housekeepingCalls = []
    const housekeeper = async (input) => {
      housekeepingCalls.push(input)
      return { ok: true, sessionId: 'housekeeping', reply: '只巡检经验库。', toolCalls: 1, actions: [], durationMs: 2 }
    }
    const allowed = await runDreaming({ trigger: 'manual', now: 20_000, repository, curator, housekeeper, dataDir: directory })
    expect(allowed.skipped).toBe(false)
    expect(curator.calls).toHaveLength(1)
    expect(curator.calls[0]).toMatchObject({ allowWorkingMemoryScope: false, dataDir: directory })
    expect(housekeepingCalls).toHaveLength(1)
    expect(housekeepingCalls[0]).toMatchObject({ allowWorkingMemoryScope: false, dataDir: directory })
  })

  it('throttles scheduled quiet-window housekeeping by cooldown while allowing manual runs', async () => {
    const { writeWorkingMemoryNote } = await import('../../server/working-memory.mjs')
    await writeWorkingMemoryNote({ dataDir: directory }, '冷笔记', '# 冷笔记\n\n内容。')
    const housekeepingCalls = []
    const housekeeper = async (input) => {
      housekeepingCalls.push(input)
      return { ok: true, sessionId: 'housekeeping', reply: '巡检完成。', toolCalls: 1, actions: [], durationMs: 2 }
    }
    const t0 = 1_000_000
    const first = await runDreaming({ trigger: 'schedule', now: t0, repository, curator: createCuratorStub(), housekeeper, dataDir: directory })
    expect(first.skipped).toBe(false)
    expect(housekeepingCalls).toHaveLength(1)

    const duringCooldown = await runDreaming({ trigger: 'schedule', now: t0 + QUIET_HOUSEKEEPING_COOLDOWN_MS - 1_000, repository, curator: createCuratorStub(), housekeeper, dataDir: directory })
    expect(duringCooldown).toMatchObject({ skipped: true, reason: 'no_sessions' })
    expect(duringCooldown.run.summary).toContain('冷却期内')
    expect(housekeepingCalls).toHaveLength(1)

    const manualDuringCooldown = await runDreaming({ trigger: 'manual', now: t0 + 60_000, repository, curator: createCuratorStub(), housekeeper, dataDir: directory })
    expect(manualDuringCooldown.skipped).toBe(false)
    expect(housekeepingCalls).toHaveLength(2)

    const afterCooldown = await runDreaming({ trigger: 'schedule', now: t0 + 60_000 + QUIET_HOUSEKEEPING_COOLDOWN_MS, repository, curator: createCuratorStub(), housekeeper, dataDir: directory })
    expect(afterCooldown.skipped).toBe(false)
    expect(housekeepingCalls).toHaveLength(3)
  })
})

describe('model resolution', () => {
  it('reports the resolution source so the settings page can explain it', async () => {
    const pinned = { provider: 'zhipu', id: 'glm-4-plus', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }
    modelState.explicit = pinned
    settingsState.current.modelRef = { version: 1, source: 'custom', providerId: 'p', modelId: 'glm-4-plus' }
    await expect(resolveDreamingModel(settingsState.current)).resolves.toMatchObject({ source: 'explicit' })

    modelState.explicit = null
    modelState.active = pinned
    await expect(resolveDreamingModel({ ...settingsState.current, modelRef: null })).resolves.toMatchObject({ source: 'active' })

    modelState.active = null
    modelState.catalog = pinned
    await expect(resolveDreamingModel({ ...settingsState.current, modelRef: null })).resolves.toMatchObject({ source: 'catalog' })

    modelState.catalog = null
    await expect(resolveDreamingModel({ ...settingsState.current, modelRef: null })).resolves.toMatchObject({ model: null, source: 'none' })
  })

  it('schedules forward from the configured time', () => {
    const base = new Date('2026-10-27T03:00:00')
    const next = new Date(nextScheduledRunAt('03:00', base))
    expect(next.getTime()).toBeGreaterThan(base.getTime())
    expect(next.getDate()).toBe(28)
  })
})
