import { EventEmitter } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { applySqliteMigrations } from '../../server/sqlite/migrations.mjs'
import {
  MAX_INSPECTOR_STATE_BYTES,
  MAX_PERSISTED_SIDE_CHAT_MESSAGES,
  deleteSessionInspectorState,
  deleteSessionSideChat,
  readSessionInspectorState,
  readSessionSideChat,
  writeSessionInspectorState,
  writeSessionSideChat,
} from '../../server/sqlite/side-panel-store.mjs'
import { handleInspectorStateApi } from '../../server/routes/inspector-state.mjs'

function createMemorySqlite() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  applySqliteMigrations(db)
  return db
}

function insertSession(db, { scope = 'global', projectId = '', sessionId }) {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO sessions (
      scope, project_id, session_id, title, title_source, created_at, updated_at,
      message_count, state_version, task_status, archived_at, pinned_at,
      body_json, meta_json, revision, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    scope, projectId, sessionId, 'Test session', null, now, now,
    0, 1, null, null, null, '{}', '{}', 1, Date.now(),
  )
}

function httpRequest(method, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = Readable.from(chunks)
  req.method = method
  req.headers = body === undefined ? {} : { 'content-type': 'application/json' }
  return req
}

function httpResponse() {
  const res = {
    status: undefined,
    headers: {},
    body: '',
    destroyed: false,
    writableEnded: false,
    writeHead(status, headers = {}) {
      this.status = status
      this.headers = headers
    },
    end(chunk = '') {
      this.body += chunk
      this.writableEnded = true
    },
  }
  Object.setPrototypeOf(res, new EventEmitter())
  return res
}

describe('SQLite side-panel persistence', () => {
  it('persists and reads side chat messages per session, enforces the 40-message cap, and preserves error/aborted terminals', () => {
    const db = createMemorySqlite()
    insertSession(db, { sessionId: 'sess-a' })
    insertSession(db, { scope: 'project', projectId: 'proj-1', sessionId: 'sess-b' })

    const many = Array.from({ length: 45 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `msg-${index}`,
      timestamp: 1000 + index,
      ...(index === 43 ? { stopReason: 'aborted', errorMessage: 'Request aborted' } : {}),
    }))
    const savedA = writeSessionSideChat('sess-a', many, { storage: db, now: () => 5000 })
    expect(savedA.messages).toHaveLength(MAX_PERSISTED_SIDE_CHAT_MESSAGES)
    expect(savedA.messages[0].content).toBe('msg-5')
    expect(savedA.messages.at(-2)).toMatchObject({ role: 'assistant', stopReason: 'aborted', errorMessage: 'Request aborted' })

    writeSessionSideChat('sess-b', [
      { role: 'user', content: 'project question', timestamp: 2000 },
      { role: 'assistant', content: '', timestamp: 2001, stopReason: 'error', errorMessage: 'Upstream timeout' },
    ], { storage: db, now: () => 6000 })

    expect(readSessionSideChat('sess-a', { storage: db }).messages).toHaveLength(40)
    expect(readSessionSideChat('sess-b', { storage: db })).toEqual({
      messages: [
        { role: 'user', content: 'project question', timestamp: 2000 },
        { role: 'assistant', content: '', timestamp: 2001, stopReason: 'error', errorMessage: 'Upstream timeout' },
      ],
      updatedAt: 6000,
    })

    // Non-existent session safely returns null instead of throwing a foreign-key error.
    expect(writeSessionSideChat('missing-session', [{ role: 'user', content: 'x', timestamp: 1 }], { storage: db })).toBeNull()

    expect(deleteSessionSideChat('sess-a', { storage: db })).toBe(true)
    expect(readSessionSideChat('sess-a', { storage: db })).toBeNull()
    expect(readSessionSideChat('sess-b', { storage: db })).not.toBeNull()
  })

  it('persists full inspector state including all tab kinds and compacts oversized payloads within budget', () => {
    const db = createMemorySqlite()
    insertSession(db, { scope: 'project', projectId: 'proj-1', sessionId: 'sess-1' })

    const state = {
      open: true,
      activePanelTabId: 'side-chat-1',
      readerNavigationVisible: false,
      tabs: [
        { id: 'side-chat-1', kind: 'side-chat' },
        { id: 'background-tasks-2', kind: 'background-tasks' },
        { id: 'goal-3', kind: 'goal', goal: { sessionId: 'sess-1', goalId: 'g-1', view: 'progress' } },
        { id: 'bot-process-4', kind: 'bot-process', botProcess: { turnKey: 'turn-1', anchorMessageIndex: 2, turnNumber: 1 } },
        { id: 'reader-5', kind: 'reader', reader: { mode: 'file', path: '/tmp/cmd.log', source: 'command-log', sessionId: 'sess-1', label: 'npm test' } },
      ],
    }

    const saved = writeSessionInspectorState('sess-1', state, { storage: db, now: () => 9000 })
    expect(saved).toEqual({ state, updatedAt: 9000 })
    expect(readSessionInspectorState('sess-1', { storage: db })).toEqual({ state, updatedAt: 9000 })

    // Oversized subagent trace payload is compacted to stay under MAX_INSPECTOR_STATE_BYTES.
    const hugeTrace = Array.from({ length: 60 }, (_, idx) => ({
      role: 'assistant',
      content: [{ type: 'text', text: `${idx}:${'x'.repeat(50_000)}` }],
    }))
    const compacted = writeSessionInspectorState('sess-1', {
      open: true,
      activePanelTabId: 'subagent-1',
      readerNavigationVisible: true,
      tabs: [
        { id: 'side-chat-1', kind: 'side-chat' },
        { id: 'subagent-1', kind: 'subagent', subagentRun: { runId: 'r-1', traceMessages: hugeTrace } },
      ],
    }, { storage: db })
    expect(Buffer.byteLength(JSON.stringify(compacted.state), 'utf8')).toBeLessThanOrEqual(MAX_INSPECTOR_STATE_BYTES)
    expect(deleteSessionInspectorState('sess-1', { storage: db })).toBe(true)
    expect(readSessionInspectorState('sess-1', { storage: db })).toBeNull()
  })

  it('cascades deletion of both side-chat and inspector-state rows when the parent session is deleted', () => {
    const db = createMemorySqlite()
    insertSession(db, { sessionId: 'sess-cascade' })
    writeSessionSideChat('sess-cascade', [{ role: 'user', content: 'hi', timestamp: 1 }], { storage: db })
    writeSessionInspectorState('sess-cascade', {
      open: true,
      tabs: [{ id: 'side-chat-1', kind: 'side-chat' }],
      activePanelTabId: 'side-chat-1',
      readerNavigationVisible: true,
    }, { storage: db })

    expect(readSessionSideChat('sess-cascade', { storage: db })).not.toBeNull()
    expect(readSessionInspectorState('sess-cascade', { storage: db })).not.toBeNull()

    db.prepare('DELETE FROM sessions WHERE session_id = ?').run('sess-cascade')

    expect(readSessionSideChat('sess-cascade', { storage: db })).toBeNull()
    expect(readSessionInspectorState('sess-cascade', { storage: db })).toBeNull()
  })

  it('serves /api/inspector-state GET, PUT, and DELETE against SQLite', async () => {
    const db = createMemorySqlite()
    insertSession(db, { sessionId: 'sess-http' })

    const emptyRes = httpResponse()
    await handleInspectorStateApi(
      httpRequest('GET'),
      emptyRes,
      new URL('http://localhost/api/inspector-state?sessionId=sess-http'),
      { storage: db },
    )
    expect(emptyRes.status).toBe(200)
    expect(JSON.parse(emptyRes.body)).toEqual({ sessionId: 'sess-http', state: null, updatedAt: null })

    const putRes = httpResponse()
    await handleInspectorStateApi(
      httpRequest('PUT', {
        sessionId: 'sess-http',
        open: true,
        activePanelTabId: 'side-chat-1',
        readerNavigationVisible: true,
        tabs: [{ id: 'side-chat-1', kind: 'side-chat' }],
      }),
      putRes,
      new URL('http://localhost/api/inspector-state'),
      { storage: db },
    )
    expect(putRes.status).toBe(200)
    expect(JSON.parse(putRes.body)).toMatchObject({ ok: true, sessionId: 'sess-http', persisted: true })

    const getRes = httpResponse()
    await handleInspectorStateApi(
      httpRequest('GET'),
      getRes,
      new URL('http://localhost/api/inspector-state?sessionId=sess-http'),
      { storage: db },
    )
    expect(JSON.parse(getRes.body).state).toEqual({
      open: true,
      activePanelTabId: 'side-chat-1',
      readerNavigationVisible: true,
      tabs: [{ id: 'side-chat-1', kind: 'side-chat' }],
    })

    const delRes = httpResponse()
    await handleInspectorStateApi(
      httpRequest('DELETE'),
      delRes,
      new URL('http://localhost/api/inspector-state?sessionId=sess-http'),
      { storage: db },
    )
    expect(delRes.status).toBe(200)
    expect(readSessionInspectorState('sess-http', { storage: db })).toBeNull()
  })

  it('auto-persists side-chat history during stream and exposes GET/DELETE /api/side-chat/history', async () => {
    vi.resetModules()
    const db = createMemorySqlite()
    insertSession(db, { sessionId: 'sess-stream' })

    const model = {
      id: 'qf-model',
      provider: 'custom',
      api: 'openai-completions',
      baseUrl: 'https://example.test/v1',
      reasoning: false,
    }
    vi.doMock('../../server/agent-manager.mjs', () => ({
      getSessionState: (id) => id === 'sess-stream' ? { sessionId: id, messages: [], model } : null,
    }))
    vi.doMock('../../server/model-catalog.mjs', () => ({
      resolveModelBinding: async () => ({ model }),
    }))
    vi.doMock('../../server/ai-http-logger.mjs', () => ({
      streamSimpleWithAiHttpLogging: () => ({
        result: async () => ({
          role: 'assistant',
          content: [{ type: 'text', text: 'Persisted reply' }],
          stopReason: 'stop',
        }),
        async *[Symbol.asyncIterator]() {
          yield { type: 'text_delta', delta: 'Persisted ' }
          yield { type: 'text_delta', delta: 'reply' }
        },
      }),
    }))
    vi.doMock('../../server/storage.mjs', () => ({
      cacheDir: path.join(os.tmpdir(), 'quickforge-side-panel-test-cache'),
      readStore: async () => ({}),
    }))

    const { handleSideChatApi } = await import('../../server/routes/side-chat.mjs')

    const streamRes = httpResponse()
    streamRes.write = function write(chunk) { this.body += chunk }
    await handleSideChatApi(
      httpRequest('POST', {
        sessionId: 'sess-stream',
        messages: [{ role: 'user', content: 'Remember this side question', timestamp: 1234 }],
      }),
      streamRes,
      new URL('http://localhost/api/side-chat/stream'),
      { storage: db },
    )
    expect(streamRes.status).toBe(200)

    const getRes = httpResponse()
    await handleSideChatApi(
      httpRequest('GET'),
      getRes,
      new URL('http://localhost/api/side-chat/history?sessionId=sess-stream'),
      { storage: db },
    )
    expect(getRes.status).toBe(200)
    const history = JSON.parse(getRes.body)
    expect(history.messages).toHaveLength(2)
    expect(history.messages[0]).toMatchObject({ role: 'user', content: 'Remember this side question', timestamp: 1234 })
    expect(history.messages[1]).toMatchObject({ role: 'assistant', content: 'Persisted reply', stopReason: 'stop' })

    const delRes = httpResponse()
    await handleSideChatApi(
      httpRequest('DELETE'),
      delRes,
      new URL('http://localhost/api/side-chat/history?sessionId=sess-stream'),
      { storage: db },
    )
    expect(delRes.status).toBe(200)
    expect(readSessionSideChat('sess-stream', { storage: db })).toBeNull()
  })
})
