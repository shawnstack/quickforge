import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

let tmpDir
let previousDataDir
let databaseModule

function request(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = {}
  req.socket = { remoteAddress: '127.0.0.1' }
  return req
}

function response() {
  return {
    status: undefined,
    body: '',
    headers: {},
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value },
    writeHead(status, headers = {}) {
      this.status = status
      for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
    },
    end(body = '') { this.body += body },
  }
}

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-shares-route-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
  databaseModule = await import('../../../server/sqlite/database.mjs')
  await databaseModule.initializeSqliteStorage()
})

afterEach(async () => {
  await databaseModule?.closeSqliteStorage().catch(() => {})
  const { flushLogger } = await import('../../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  await rm(tmpDir, { recursive: true, force: true })
})

describe('share management routes', () => {
  it('lists, disables, restores and permanently deletes a share', async () => {
    const { writeSessionValue } = await import('../../../server/storage.mjs')
    const { handleSharesApi } = await import('../../../server/routes/shares.mjs')
    await writeSessionValue('route-session', {
      id: 'route-session',
      title: 'Route share',
      scope: 'global',
      messages: [],
    })

    const createRes = response()
    await handleSharesApi(
      request('POST', { sessionId: 'route-session', permission: 'read', expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      createRes,
      new URL('http://localhost/api/shares'),
      { port: 5176 },
    )
    expect(createRes.status).toBe(201)
    const created = JSON.parse(createRes.body).share

    const listRes = response()
    await handleSharesApi(request('GET'), listRes, new URL('http://localhost/api/shares'), { port: 5176 })
    expect(JSON.parse(listRes.body).shares).toHaveLength(1)

    const expirationRes = response()
    await handleSharesApi(
      request('POST', { expiresAt: undefined }),
      expirationRes,
      new URL(`http://localhost/api/shares/${created.id}/expiration`),
      { port: 5176 },
    )
    expect(JSON.parse(expirationRes.body).share.expiresAt).toBeUndefined()

    const updateRes = response()
    await handleSharesApi(
      request('POST', { permission: 'operate', password: 'secret123' }),
      updateRes,
      new URL(`http://localhost/api/shares/${created.id}/update`),
      { port: 5176 },
    )
    expect(JSON.parse(updateRes.body).share).toMatchObject({ permission: 'operate', hasPassword: true })

    await expect(handleSharesApi(
      request('POST', { permission: 'operate', password: '' }),
      response(),
      new URL(`http://localhost/api/shares/${created.id}/update`),
      { port: 5176 },
    )).rejects.toMatchObject({ statusCode: 400 })

    const disableRes = response()
    await handleSharesApi(request('POST'), disableRes, new URL(`http://localhost/api/shares/${created.id}/disable`), { port: 5176 })
    expect(JSON.parse(disableRes.body).share.revokedAt).toBeTruthy()

    const restoreRes = response()
    await handleSharesApi(
      request('POST', { expiresAt: new Date(Date.now() + 120_000).toISOString() }),
      restoreRes,
      new URL(`http://localhost/api/shares/${created.id}/restore`),
      { port: 5176 },
    )
    expect(JSON.parse(restoreRes.body).share.revokedAt).toBeUndefined()

    const deleteRes = response()
    await handleSharesApi(request('DELETE'), deleteRes, new URL(`http://localhost/api/shares/${created.id}/permanent`), { port: 5176 })
    expect(JSON.parse(deleteRes.body).ok).toBe(true)

    const finalListRes = response()
    await handleSharesApi(request('GET'), finalListRes, new URL('http://localhost/api/shares'), { port: 5176 })
    expect(JSON.parse(finalListRes.body).shares).toEqual([])
  })
})

function sseRequest() {
  const req = new EventEmitter()
  req.method = 'GET'
  req.headers = {}
  req.socket = { remoteAddress: '127.0.0.1' }
  req.destroyed = false
  return req
}

function sseResponse() {
  const res = new EventEmitter()
  res.status = undefined
  res.headers = {}
  res.destroyed = false
  res.closed = false
  res.writableEnded = false
  res.setHeader = vi.fn((name, value) => { res.headers[String(name).toLowerCase()] = value })
  res.writeHead = vi.fn((status, headers = {}) => {
    res.status = status
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
  })
  res.write = vi.fn()
  res.end = vi.fn(() => { res.writableEnded = true })
  return res
}

describe('shared conversation SSE lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.doUnmock('../../../server/agent-manager.mjs')
  })

  it('aborts setup without subscribing or starting keepalive when client disconnects during restoreAgent', async () => {
    vi.useFakeTimers()
    const eventBus = new EventEmitter()
    let resolveRestore
    let markRestoreStarted
    const restoreStarted = new Promise((resolve) => {
      markRestoreStarted = resolve
    })
    const restoreAgent = vi.fn(() => {
      markRestoreStarted()
      return new Promise((resolve) => {
        resolveRestore = resolve
      })
    })
    vi.doMock('../../../server/agent-manager.mjs', () => ({
      abortRun: vi.fn(),
      restoreAgent,
      runPrompt: vi.fn(),
      getSessionState: vi.fn(() => ({ id: 'share-sse-1', title: 'Shared', scope: 'global', messages: [] })),
      getSessionEventBus: vi.fn(() => eventBus),
      updateSessionModel: vi.fn(),
      updateSessionThinkingLevel: vi.fn(),
    }))

    const { writeSessionValue } = await import('../../../server/storage.mjs')
    const { createConversationShare, revokeConversationShare } = await import('../../../server/share-store.mjs')
    const { handleSharedConversationApi } = await import('../../../server/routes/shared-conversation.mjs')
    await writeSessionValue('share-sse-1', { id: 'share-sse-1', title: 'Shared', scope: 'global', messages: [] })
    const share = await createConversationShare({ sessionId: 'share-sse-1', permission: 'read', scope: 'global' })

    const req = sseRequest()
    const res = sseResponse()
    const pending = handleSharedConversationApi(req, res, new URL(`http://localhost/api/shared/${share.id}/events`))
    await restoreStarted

    req.destroyed = true
    res.destroyed = true
    req.emit('close')
    res.emit('close')
    resolveRestore({ eventBus })
    await pending

    expect(res.writeHead).not.toHaveBeenCalled()
    expect(res.write).not.toHaveBeenCalled()
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    vi.advanceTimersByTime(15_000)
    expect(res.write).not.toHaveBeenCalled()

    await revokeConversationShare(share.id)
    expect(res.end).not.toHaveBeenCalled()
  })

  it('rejects and avoids establishing stream when share is revoked during restoreAgent', async () => {
    vi.useFakeTimers()
    const eventBus = new EventEmitter()
    let resolveRestore
    let markRestoreStarted
    const restoreStarted = new Promise((resolve) => {
      markRestoreStarted = resolve
    })
    const restoreAgent = vi.fn(() => {
      markRestoreStarted()
      return new Promise((resolve) => {
        resolveRestore = resolve
      })
    })
    vi.doMock('../../../server/agent-manager.mjs', () => ({
      abortRun: vi.fn(),
      restoreAgent,
      runPrompt: vi.fn(),
      getSessionState: vi.fn(() => ({ id: 'share-sse-2', title: 'Shared', scope: 'global', messages: [] })),
      getSessionEventBus: vi.fn(() => eventBus),
      updateSessionModel: vi.fn(),
      updateSessionThinkingLevel: vi.fn(),
    }))

    const { writeSessionValue } = await import('../../../server/storage.mjs')
    const { createConversationShare, revokeConversationShare } = await import('../../../server/share-store.mjs')
    const { handleSharedConversationApi } = await import('../../../server/routes/shared-conversation.mjs')
    await writeSessionValue('share-sse-2', { id: 'share-sse-2', title: 'Shared', scope: 'global', messages: [] })
    const share = await createConversationShare({ sessionId: 'share-sse-2', permission: 'read', scope: 'global' })

    const req = sseRequest()
    const res = sseResponse()
    const pending = handleSharedConversationApi(req, res, new URL(`http://localhost/api/shared/${share.id}/events`))
    await restoreStarted

    await revokeConversationShare(share.id)
    resolveRestore({ eventBus })
    await expect(pending).rejects.toMatchObject({ statusCode: 410 })

    expect(res.writeHead).not.toHaveBeenCalled()
    expect(res.write).not.toHaveBeenCalled()
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    vi.advanceTimersByTime(15_000)
    expect(res.write).not.toHaveBeenCalled()
  })

  it('cleans up listeners and keepalive timer when res closes on active shared SSE stream', async () => {
    vi.useFakeTimers()
    const eventBus = new EventEmitter()
    vi.doMock('../../../server/agent-manager.mjs', () => ({
      abortRun: vi.fn(),
      restoreAgent: vi.fn(async () => ({ eventBus })),
      runPrompt: vi.fn(),
      getSessionState: vi.fn(() => ({ id: 'share-sse-3', title: 'Shared', scope: 'global', messages: [] })),
      getSessionEventBus: vi.fn(() => eventBus),
      updateSessionModel: vi.fn(),
      updateSessionThinkingLevel: vi.fn(),
    }))

    const { writeSessionValue } = await import('../../../server/storage.mjs')
    const { createConversationShare } = await import('../../../server/share-store.mjs')
    const { handleSharedConversationApi } = await import('../../../server/routes/shared-conversation.mjs')
    await writeSessionValue('share-sse-3', { id: 'share-sse-3', title: 'Shared', scope: 'global', messages: [] })
    const share = await createConversationShare({ sessionId: 'share-sse-3', permission: 'read', scope: 'global' })

    const req = sseRequest()
    const res = sseResponse()
    await handleSharedConversationApi(req, res, new URL(`http://localhost/api/shared/${share.id}/events`))
    expect(eventBus.listenerCount('agent_event')).toBe(1)

    const writesBeforeClose = res.write.mock.calls.length
    res.emit('close')
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    expect(res.end).toHaveBeenCalledTimes(1)
    req.emit('close')
    expect(res.end).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(15_000)
    expect(res.write).toHaveBeenCalledTimes(writesBeforeClose)
  })
})
