import { afterEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tempDirs = []

function mockResponse() {
  return {
    status: null,
    headers: {},
    body: null,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers || {}
    },
    end(body) {
      this.body = body
    },
  }
}

/**
 * 只读会话视图端点（`GET /api/sessions/:id/view`）的契约。
 *
 * 这个端点的存在理由就是「不重建 agent 运行时」，所以每个用例都显式断言
 * `restoreAgent` / `createAgent` **没有被调用**——如果哪天有人给它加了一条
 * fallback，这里必须先红。
 */
async function withTempModules(testFn) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-session-view-test-'))
  tempDirs.push(tmpDir)
  const previous = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = tmpDir
  vi.resetModules()
  const database = await import('../../../server/sqlite/database.mjs')
  try {
    await database.closeSqliteStorage().catch(() => {})
    await database.initializeSqliteStorage()
    const storage = await import('../../../server/storage.mjs')
    await storage.ensureStorage()
    const agentManager = await import('../../../server/agent-manager.mjs')
    const routes = await import('../../../server/routes/session-view.mjs')
    await testFn({ storage, agentManager, routes, client: { get: (path) => getView(routes, path) } })
  } finally {
    await database.closeSqliteStorage().catch(() => {})
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previous === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previous
    vi.resetModules()
  }
}

async function writeSession(storage, sessionId, state) {
  await storage.writeSessionValue(sessionId, {
    scope: 'global',
    projectId: null,
    title: 'View contract',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastModified: '2026-01-01T00:00:01.000Z',
    model: { provider: 'openai', id: 'gpt-4o', name: 'GPT-4o' },
    thinkingLevel: 'off',
    accessMode: 'default',
    ...state,
  })
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

async function getView(routes, url, headers, method = 'GET') {
  const res = mockResponse()
  await routes.handleSessionViewApi({ method, ...(headers && { headers }) }, res, new URL(url, 'http://localhost'))
  expect(res.status).toBe(200)
  return JSON.parse(res.body)
}

describe('GET /api/sessions/:sessionId/view', () => {
  const user = { role: 'user', timestamp: 10, content: 'question' }
  const notice = { ...user, timestamp: 30, details: { quickforgeBackgroundCommand: { taskId: 'job' } } }

  async function attachmentFixture() {
    const { restoreAgentWith } = await import('../../../server/session-lifecycle/storage-sync.mjs')
    const { createSessionRecord } = await import('../../../server/session-lifecycle/runtime-init.mjs')
    const { agentSessions } = await import('../../../server/agent-session-store.mjs')
    const attach = (sessionId, config) => {
      const session = createSessionRecord({ ...config, sessionId, config, resolvedBinding: {}, skillsContext: {},
        agent: { state: { messages: config.messages, tools: [], isStreaming: false } } })
      agentSessions.set(sessionId, session)
      return session
    }
    return { restoreAgentWith, agentSessions, attach }
  }

  it('returns persisted messages without restoring an agent runtime', async () => {
    await withTempModules(async ({ storage, agentManager, routes }) => {
      const restore = vi.spyOn(agentManager, 'restoreAgent')
      const messages = [
        { role: 'user', content: 'hello', timestamp: 1 },
        { role: 'assistant', content: 'hi', timestamp: 2 },
      ]
      await writeSession(storage, 'view-session', { messages })

      const body = await getView(routes, '/api/sessions/view-session/view', {})
      expect(body.sessionId).toBe('view-session')
      expect(body.title).toBe('View contract')
      expect(body.messages).toHaveLength(2)
      expect(body.messages[0].content).toBe('hello')
      expect(body.readonly).toBe(true)
      expect(restore).not.toHaveBeenCalled()
    })
  })

  it('late cold result cannot report old success after a newer live read', async () => {
    await withTempModules(async ({ agentManager, client }) => {
      const storage = await import('../../../server/session-state-service.mjs')
      const cold = Promise.withResolvers()
      const read = vi.spyOn(storage, 'readSessionStateTail').mockReturnValueOnce(cold.promise)
      const live = vi.spyOn(agentManager, 'getSessionState').mockReturnValueOnce(null).mockReturnValue({
        sessionId: 'child', status: 'running', isStreaming: true,
        messages: [{ role: 'user', timestamp: 30, content: 'new' }],
      })
      const restore = vi.spyOn(agentManager, 'restoreAgent')
      try {
        const path = '/api/sessions/child/view?tail=2'
        const earlier = client.get(path)
        const later = await client.get(path)
        expect(later.status).toBe('running')
        cold.resolve({ state: { taskStatus: 'idle' }, messages: [{ role: 'assistant', content: 'old' }], total: 1 })
        const late = await earlier
        expect(late.status).toBe('running')
        expect(late.messages).toEqual(later.messages)
        expect(restore).not.toHaveBeenCalled()
      } finally {
        read.mockRestore()
        live.mockRestore()
        restore.mockRestore()
      }
    })
  })

  async function resultReader(client, name) {
    const { commandResult, commandWait } = await import('../../../skills/quickforge-api/scripts/lib/session-commands.mjs')
    return (sessionId) => name === 'result' ? commandResult(client, [sessionId], {}) : commandWait(client, { sessionId })
  }

  it.each(['result', 'wait'])('gap A: %s binds session-only outcomes to the pre-notice turn', async (name) => {
    await withTempModules(async ({ storage, client }) => {
      const query = await resultReader(client, name)
      const answer = { role: 'assistant', timestamp: 20, content: 'delivery', stopReason: 'stop' }
      const ack = { ...answer, timestamp: 40, content: 'ack' }
      for (const [taskStatus, outcome] of [['error', 'failed'], ['aborted', 'cancelled'], ['idle', 'completed']]) {
        const sessionId = `observed-${taskStatus}`
        const read = () => query(sessionId)
        const expected = { turnId: '0:10', outcome, terminal: true, delivery: outcome === 'completed' ? 'available' : 'unavailable',
          summary: outcome === 'completed' ? 'delivery' : null }
        const messages = [user, answer]
        await writeSession(storage, sessionId, { messages, taskStatus })
        expect(await read()).toMatchObject(expected)
        for (const extra of [[notice], [ack], [notice, ack]]) {
          messages.push(...extra)
          await writeSession(storage, sessionId, { messages, taskStatus: 'idle' })
          expect.soft(await read(), taskStatus).toMatchObject(expected)
        }
        expect.soft(await read(), taskStatus).toMatchObject(expected)
        await writeSession(storage, sessionId, { messages: [...messages, { ...user, timestamp: 50 }, { ...answer, timestamp: 60, content: 'next' }], taskStatus: 'idle' })
        expect(await read()).toMatchObject({ turnId: '6:50', outcome: 'completed', summary: 'next', error: null })
      }
    })
  })

  it.each(['result', 'wait'])('terminal B: %s preserves observed tool failures and session-only limits across notices', async (name) => {
    await withTempModules(async ({ storage, client, agentManager }) => {
      const query = await resultReader(client, name)
      const { restoreAgentWith, agentSessions, attach } = await attachmentFixture()
      const call = { role: 'assistant', timestamp: 18, stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'c', name: 'run_command', arguments: {} }] }
      const tool = { role: 'toolResult', toolName: 'run_command', toolCallId: 'c', timestamp: 19, content: 'PRIVATE', details: { code: 7 } }
      const done = { role: 'assistant', timestamp: 20, stopReason: 'stop', content: 'original' }
      const ack = { ...done, timestamp: 40, content: 'other' }
      const snapshot = (id) => client.get(`/api/sessions/${id}/view`)
      for (const [id, taskStatus, errorMessage, type, retryable] of [
        ['tool-error', 'error', null, 'generation_error', null],
        ['tool-cancel', 'aborted', null, 'cancelled', false],
        ['limit-text', 'error', 'PRIVATE 429', 'rate_limited', true],
        ['limit-object', 'error', { status: 429, message: 'PRIVATE' }, 'rate_limited', true],
      ]) {
        const messages = errorMessage ? [user, done] : [user, call, tool]
        const expected = { turnId: '0:10', outcome: type === 'cancelled' ? 'cancelled' : 'failed', delivery: 'unavailable',
          terminal: true, summary: null, error: { type, retryable }, verification: errorMessage ? [] : [{ seq: 2, exitCode: 7 }],
          ...(name === 'wait' ? { timedOut: false } : {}) }
        const check = async (phase) => {
          const value = await query(id)
          expect.soft(value, `${id} ${phase}`).toMatchObject(expected)
          expect.soft(JSON.stringify(value)).not.toContain('PRIVATE')
        }
        const paired = `${id}-paired`
        const original = { messages, taskStatus, taskStartedAt: 11, taskFinishedAt: 25 }
        for (const target of errorMessage ? [id] : [id, paired]) await writeSession(storage, target, original)
        const base = await snapshot(id)
        const live = errorMessage && vi.spyOn(agentManager, 'getSessionState').mockReturnValue({ ...base, sessionId: paired, errorMessage })
        try {
          expect(await query(paired)).toMatchObject(expected)
          const history = [...messages]
          for (let count = 1; count <= 2; count++) {
            history.push(notice, ack)
            if (live) live.mockReturnValue({ ...base, sessionId: paired, messages: history, status: 'idle', startedAt: 31, finishedAt: 45 })
            else await writeSession(storage, paired, { messages: history, taskStatus: 'idle', taskStartedAt: 31, taskFinishedAt: 45 })
            const value = await query(paired)
            expect.soft([value.outcome, value.delivery, value.summary === null, value.error?.type, value.error?.retryable], `${paired} ${count}`)
              .toEqual([expected.outcome, 'unavailable', true, type, retryable])
            expect.soft(value).toMatchObject(expected)
          }
          if (live) {
            live.mockReturnValue({ ...base, errorMessage })
            await check('live')
            expect.soft(JSON.stringify(await snapshot(id))).not.toContain('PRIVATE')
          }
        } finally {
          if (live) live.mockRestore()
        }
        try {
          await check('cold')
          expect(agentSessions.has(id)).toBe(false)
          const session = await restoreAgentWith(id, attach)
          await check('restored')
          Object.assign(session, { status: 'idle', startedAt: 31, finishedAt: 45 })
          session.agent.state.messages.push(notice, ack)
          await check('attached ack')
          agentSessions.delete(id)
          for (let count = 1; count <= 2; count++) {
            messages.push(notice, ack)
            await writeSession(storage, id, { messages, taskStatus: 'idle', taskStartedAt: 31, taskFinishedAt: 45 })
            await check(`cold ack ${count}`)
            const prior = (await snapshot(id)).beforeNotice
            expect.soft(prior, id).toMatchObject({ status: taskStatus, finishedAt: 25 })
            expect.soft(JSON.stringify(prior ?? {})).not.toContain('PRIVATE')
          }
          await restoreAgentWith(id, attach)
          await check('restored ack')
          agentSessions.delete(id)
          await writeSession(storage, id, { messages: [...messages, { ...user, timestamp: 50 }, { ...done, timestamp: 60, content: 'next' }], taskStatus: 'idle' })
          expect.soft(await query(id), `${id} new user`).toMatchObject({ outcome: 'completed', summary: 'next', error: null, verification: [] })
        } finally {
          agentSessions.delete(id)
        }
      }
    })
  })

  it.each(['result', 'wait'])('gap B: %s discards an older cold read that resolves last', async (name) => {
    await withTempModules(async ({ storage, agentManager, client }) => {
      const service = await import('../../../server/session-state-service.mjs')
      const sessionId = 'two-cold'
      const query = await resultReader(client, name)
      const read = () => query(sessionId)
      const user = { role: 'user', timestamp: 10, content: 'one' }
      const answer = { role: 'assistant', timestamp: 20, content: 'old', stopReason: 'stop' }
      await writeSession(storage, sessionId, { messages: [user, answer], taskStatus: 'idle' })
      const old = await service.readSessionStateTail(sessionId, 32)
      const delayed = Promise.withResolvers()
      const tail = vi.spyOn(service, 'readSessionStateTail').mockReturnValueOnce(delayed.promise)
      const restore = vi.spyOn(agentManager, 'restoreAgent')
      try {
        const earlier = read()
        expect(tail).toHaveBeenCalledTimes(1)
        await writeSession(storage, sessionId, { taskStatus: 'error', messages: [user, answer,
          { ...user, timestamp: 50, content: 'two' }, { ...answer, timestamp: 60, stopReason: 'error', errorMessage: '429' }] })
        const later = await read()
        expect(later).toMatchObject({ turnId: '2:50', outcome: 'failed', summary: null, error: { type: 'rate_limited' } })
        delayed.resolve(old)
        const late = await earlier
        expect.soft(late.turnId).toBe(later.turnId)
        expect.soft(late.outcome).toBe(later.outcome)
        expect(late).toEqual(later)
        expect(agentManager.getSessionState(sessionId)).toBeFalsy()
        expect(restore).not.toHaveBeenCalled()
      } finally {
        delayed.resolve(old)
        tail.mockRestore()
        restore.mockRestore()
      }
    })
  })

  it('replays the last turn from persisted storage without restoring', async () => {
    await withTempModules(async ({ storage, agentManager, routes }) => {
      const restore = vi.spyOn(agentManager, 'restoreAgent')
      const { commandWait } = await import('../../../skills/quickforge-api/scripts/lib/session-commands.mjs')
      await writeSession(storage, 'history', {
        taskStatus: 'idle', taskFinishedAt: '2026-01-01T00:00:01.000Z',
        messages: [{ role: 'user', content: 'first', timestamp: 1 }, { role: 'assistant', content: 'legacy result', timestamp: 2 }],
      })
      const client = { get: async (path) => {
        expect(path).toMatch(/^\/api\/sessions\/history\/view\?tail=/)
        return getView(routes, path)
      } }
      const result = await commandWait(client, { sessionId: 'history' })
      expect(result).toMatchObject({ outcome: 'completed', summary: 'legacy result', turnId: '0:1' })
      expect(await commandWait(client, { sessionId: 'history' })).toEqual(result)
      expect(restore).not.toHaveBeenCalled()
    })
  })

  it('rework: cold, attached and repeated result/wait preserve the same terminal evidence', async () => {
    await withTempModules(async ({ storage, client }) => {
      const { commandResult, commandWait } = await import('../../../skills/quickforge-api/scripts/lib/session-commands.mjs')
      const { restoreAgentWith, agentSessions, attach } = await attachmentFixture()
      const answer = { role: 'assistant', timestamp: 20, content: 'answer', stopReason: 'stop' }
      const startedAt = '2026-01-01T00:00:00.000Z'
      const finishedAt = '2026-01-01T00:00:01.000Z'
      for (const [sessionId, taskStatus, messages, outcome] of [
        ['cancel', 'aborted', [user, answer], 'cancelled'],
        ['error', 'error', [user, answer], 'failed'],
        ['legacy', 'idle', [user, { ...answer, stopReason: undefined }], 'completed'],
        ['notice', 'idle', [user, answer, notice, { ...answer, timestamp: 40, content: 'later' }], 'completed'],
      ]) {
        if (sessionId === 'notice') {
          await writeSession(storage, sessionId, { messages: [user, answer], taskStatus, taskFinishedAt: finishedAt })
          expect(await commandResult(client, [sessionId], {})).toMatchObject({ outcome: 'completed', summary: 'answer' })
        }
        await writeSession(storage, sessionId, { messages, taskStatus, taskStartedAt: startedAt, taskFinishedAt: finishedAt })
        const check = async () => {
          const options = { sessionId, turn: '0:10' }
          const expected = { outcome, summary: outcome === 'completed' ? 'answer' : null }
          expect.soft(await commandResult(client, [sessionId], options), sessionId).toMatchObject(expected)
          expect.soft(await commandWait(client, options), sessionId).toMatchObject(expected)
          const snapshot = await client.get(`/api/sessions/${sessionId}/view`)
          expect.soft(snapshot.startedAt, sessionId).toBe(startedAt)
          expect.soft(snapshot.finishedAt, sessionId).toBe(finishedAt)
        }
        try {
          await check()
          const session = await restoreAgentWith(sessionId, attach)
          await check()
          await check()
          const original = session.agent.state.messages[0]
          for (const changed of [{ ...user, timestamp: 11 }, { ...user, content: 'different' }]) {
            session.agent.state.messages[0] = changed
            const snapshot = await client.get(`/api/sessions/${sessionId}/view`)
            expect.soft(snapshot.status, sessionId).toBe('idle')
            expect.soft(snapshot.startedAt, sessionId).toBeNull()
            expect.soft(snapshot.finishedAt, sessionId).toBeNull()
            const fresh = { turnId: `0:${changed.timestamp}`, outcome: 'unknown', terminal: null, summary: null, delivery: 'unavailable' }
            expect.soft(await commandResult(client, [sessionId], {}), sessionId).toMatchObject(fresh)
            expect.soft(await commandWait(client, { sessionId }), sessionId).toMatchObject(fresh)
          }
          session.agent.state.messages[0] = original
          const tail = session.agent.state.messages.at(-1)
          session.agent.state.messages[session.agent.state.messages.length - 1] = { ...answer, timestamp: 55 }
          expect((await client.get(`/api/sessions/${sessionId}/view`)).finishedAt).toBeNull()
          session.agent.state.messages[session.agent.state.messages.length - 1] = tail
          session.agent.state.messages.push({ ...user, timestamp: 60 })
          expect((await client.get(`/api/sessions/${sessionId}/view`)).finishedAt).toBeNull()
          session.status = 'running'
          expect((await client.get(`/api/sessions/${sessionId}/view`)).status).toBe('running')
        } finally {
          agentSessions.delete(sessionId)
        }
      }
      await writeSession(storage, 'stale', { messages: [user], taskStatus: 'running' })
      try {
        await restoreAgentWith('stale', attach)
        expect((await client.get('/api/sessions/stale/view')).status).not.toBe('running')
      } finally {
        agentSessions.delete('stale')
      }
    })
  })

  it('keeps the response shape aligned with the live session state', async () => {
    await withTempModules(async ({ storage, routes }) => {
      await writeSession(storage, 'shape-session', {
        messages: [{ role: 'user', content: 'x', timestamp: 1 }],
      })

      const body = await getView(routes, '/api/sessions/shape-session/view', {})
      for (const field of [
        'sessionId', 'scope', 'projectId', 'accessMode', 'yoloMode', 'model',
        'thinkingLevel', 'title', 'createdAt', 'lastModified', 'stateVersion',
        'messages', 'tools', 'pendingToolCalls', 'contextCompaction', 'goal',
      ]) {
        expect(body).toHaveProperty(field)
      }
      expect(Array.isArray(body.messages)).toBe(true)
      expect(Array.isArray(body.tools)).toBe(true)
      expect(Array.isArray(body.pendingToolCalls)).toBe(true)
      expect(body.systemPrompt).toBe('')
    })
  })

  it('returns a tail window instead of the whole transcript', async () => {
    await withTempModules(async ({ storage, routes }) => {
      const messages = Array.from({ length: 30 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `m${index}`,
        timestamp: index,
      }))
      await writeSession(storage, 'tail-session', { messages })

      const body = await getView(routes, '/api/sessions/tail-session/view?tail=10', {})
      expect(body.messages).toHaveLength(10)
      expect(body.messages[0].content).toBe('m20')
      expect(body.messages[9].content).toBe('m29')
      expect(body.messagesSummary).toEqual({ count: 30, logVersion: 0 })
      expect(body.messagesAfter).toBe(20)
    })
  })

  it('omits messagesSummary when the whole conversation fits the window', async () => {
    await withTempModules(async ({ storage, routes }) => {
      await writeSession(storage, 'short-session', {
        messages: [
          { role: 'user', content: 'only q', timestamp: 1 },
          { role: 'assistant', content: 'only a', timestamp: 2 },
        ],
      })

      const body = await getView(routes, '/api/sessions/short-session/view', {})
      expect(body.messages).toHaveLength(2)
      expect(body.messagesSummary).toBeUndefined()
    })
  })

  it('serves an ACTIVE session through the same tail window', async () => {
    await withTempModules(async ({ agentManager, routes }) => {
      const messages = Array.from({ length: 300 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `live-${index}`,
        timestamp: index,
      }))
      vi.spyOn(agentManager, 'getSessionState').mockReturnValue({
        sessionId: 'live-session',
        title: 'Live',
        stateVersion: 9,
        messages,
        tools: [{ name: 'read_file' }],
        isStreaming: false,
        pendingToolApprovals: [],
      })

      const body = await getView(routes, '/api/sessions/live-session/view?tail=50', {})
      expect(body.messages).toHaveLength(50)
      expect(body.messages[49].content).toBe('live-299')
      expect(body.messagesSummary).toEqual({ count: 300, logVersion: 0 })
      expect(body.messagesAfter).toBe(250)
      expect(body.tools).toEqual([{ name: 'read_file' }])
    })
  })

  it('returns an active session unchanged when it fits the window', async () => {
    await withTempModules(async ({ agentManager, routes }) => {
      vi.spyOn(agentManager, 'getSessionState').mockReturnValue({
        sessionId: 'small-live',
        title: 'Small',
        stateVersion: 1,
        messages: [{ role: 'user', content: 'only', timestamp: 1 }],
        tools: [],
        isStreaming: false,
      })

      const body = await getView(routes, '/api/sessions/small-live/view', {})
      expect(body.messages).toHaveLength(1)
      expect(body.messagesSummary).toBeUndefined()
    })
  })

  it('reports 404 for an unknown session instead of create-on-read', async () => {
    await withTempModules(async ({ agentManager, routes }) => {
      const restore = vi.spyOn(agentManager, 'restoreAgent')
      await expect(getView(routes, '/api/sessions/missing-session/view', {})).rejects.toMatchObject({ statusCode: 404 })

      expect(restore).not.toHaveBeenCalled()
    })
  })

  it('rejects non-GET methods', async () => {
    await withTempModules(async ({ routes }) => {
      await expect(getView(routes, '/api/sessions/any/view', {}, 'POST')).rejects.toMatchObject({ statusCode: 405 })
    })
  })

  it('rejects an unknown action suffix', async () => {
    await withTempModules(async ({ routes }) => {
      await expect(getView(routes, '/api/sessions/any/other', {})).rejects.toMatchObject({ statusCode: 404 })
      await expect(getView(routes, '/api/sessions/any', {})).rejects.toMatchObject({ statusCode: 404 })
    })
  })
})

describe('GET /api/sessions/:sessionId/attachments/:attachmentId', () => {
  const attachment = {
    id: 'image.png_1_0.5',
    type: 'image',
    fileName: 'pixel.png',
    mimeType: 'image/png',
    size: 3,
    content: Buffer.from([1, 2, 3]).toString('base64'),
    preview: 'AQID',
  }

  async function writeAttachmentSession(storage, sessionId) {
    await writeSession(storage, sessionId, {
      messages: [
        { role: 'user-with-attachments', content: 'see image', attachments: [attachment] },
      ],
    })
  }

  it('projects the view to an asset URL and serves the stored bytes', async () => {
    await withTempModules(async ({ storage, routes }) => {
      await writeAttachmentSession(storage, 'attachment-session')

      const view = await getView(routes, '/api/sessions/attachment-session/view', {})
      expect(view.messages[0].attachments[0]).toMatchObject({
        id: attachment.id,
        assetUrl: `/api/sessions/attachment-session/attachments/${attachment.id}`,
      })
      expect(view.messages[0].attachments[0]).not.toHaveProperty('content')

      const rawRes = mockResponse()
      const rawUrl = new URL(`http://localhost/api/sessions/attachment-session/attachments/${attachment.id}?raw=1`)
      await routes.handleSessionViewApi(
        { method: 'GET', headers: {}, url: rawUrl.pathname + rawUrl.search },
        rawRes,
        rawUrl,
      )
      expect(rawRes.status).toBe(200)
      expect(rawRes.headers['content-type']).toBe('image/png')
      expect(Buffer.from(rawRes.body).toString('base64')).toBe(attachment.content)

      const json = await getView(routes, `/api/sessions/attachment-session/attachments/${attachment.id}`, {})
      expect(json.content).toBe(attachment.content)
    })
  })

  it('returns 404 for unknown attachments', async () => {
    await withTempModules(async ({ storage, routes }) => {
      await writeAttachmentSession(storage, 'attachment-session')
      await expect(getView(routes, '/api/sessions/attachment-session/attachments/missing-id', {})).rejects.toMatchObject({ statusCode: 404 })
    })
  })
})
