import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeSqliteStorage, getSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import { readSessionAsset } from '../../server/session-assets.mjs'
import { createBrowserHost } from '../../server/browser/browser-host.mjs'
import { peekBrowserHost } from '../../server/browser/index.mjs'
import {
  clearSessionBrowserHistory,
  getSessionBrowserHistory,
  parseMainAgentBrowserSessionId,
  recordBrowserUseAction,
  resetPendingBrowserHistoryForTests,
  updateSessionBrowserState,
} from '../../server/browser/history-repository.mjs'
import { handleBrowserApi } from '../../server/routes/browser.mjs'

const SAMPLE_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082', 'hex')
const SAMPLE_JPEG = Buffer.from('ffd8ffe000104a46494600010101004800480000ffdb0043000302020302020303030304030304050805050404050a070706080c0a0c0c0b0a0b0b0d0e12100d0e110e0b0b1016101113141515150c0f171816141812141514ffc9000b080001000101011100ffcc000600101005ffda0008010100003f00d2cf20ffd9', 'hex')

function insertTestSession(db, { scope = 'project', projectId = 'proj-browser', sessionId }) {
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  db.prepare(
    `INSERT INTO sessions (
      scope, project_id, session_id, title, created_at, updated_at,
      message_count, state_version, body_json, meta_json, revision, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, '{}', '{}', 1, ?)`,
  ).run(scope, scope === 'project' ? projectId : '', sessionId, `Session ${sessionId}`, now, now, nowMs)
}

function createFakeCdp() {
  const emitter = new EventEmitter()
  let currentUrl = 'about:blank'
  let currentTitle = ''
  const client = Object.assign(emitter, {
    attached: false,
    attach: async () => {
      client.attached = true
      return true
    },
    detach: async () => {
      client.attached = false
      return true
    },
    send: async (method, params = {}) => {
      if (method === 'Page.navigate') {
        currentUrl = params.url
        currentTitle = 'Example Page'
        return { frameId: 'f1' }
      }
      if (method === 'Page.getNavigationHistory') {
        return { currentIndex: 0, entries: [{ id: 1, url: currentUrl, title: currentTitle }] }
      }
      if (method === 'Runtime.evaluate') {
        return { result: { value: { url: currentUrl, title: currentTitle, readyState: 'complete' } } }
      }
      if (method === 'Accessibility.getFullAXTree') {
        return {
          nodes: [
            { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: currentTitle }, childIds: ['2'] },
            { nodeId: '2', parentId: '1', backendDOMNodeId: 10, role: { value: 'button' }, name: { value: 'Submit' } },
          ],
        }
      }
      if (method === 'DOM.getContentQuads') {
        return { quads: [[100, 100, 200, 100, 200, 140, 100, 140]] }
      }
      if (method === 'Page.captureScreenshot') {
        return { data: (params.format === 'jpeg' ? SAMPLE_JPEG : SAMPLE_PNG).toString('base64') }
      }
      return {}
    },
    waitForEvent: () => {
      const promise = Promise.resolve({})
      promise.cancel = () => {}
      return promise
    },
  })
  return client
}

describe('browser use history persistence and API', () => {
  const createdSessionIds = []

  beforeAll(async () => {
    await initializeSqliteStorage()
  })

  afterAll(() => {
    closeSqliteStorage()
  })

  beforeEach(() => {
    resetPendingBrowserHistoryForTests()
  })

  afterEach(async () => {
    resetPendingBrowserHistoryForTests()
    const db = getSqliteStorage()
    for (const sessionId of createdSessionIds.splice(0, createdSessionIds.length)) {
      await clearSessionBrowserHistory(sessionId).catch(() => {})
      db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId)
    }
  })

  it('parses only main agent-browser session ids and excludes subagent contexts', () => {
    expect(parseMainAgentBrowserSessionId('agent-browser:sess_123')).toBe('sess_123')
    expect(parseMainAgentBrowserSessionId('agent-browser:sess_123:subagent:explore:uuid-1')).toBeNull()
    expect(parseMainAgentBrowserSessionId('user-browser')).toBeNull()
    expect(parseMainAgentBrowserSessionId('')).toBeNull()
  })

  it('persists latest state, screenshot assets, action timeline, and preserves last screenshot across read-only actions', async () => {
    const db = getSqliteStorage()
    const sessionId = `sess_browser_hist_${Date.now()}`
    createdSessionIds.push(sessionId)
    insertTestSession(db, { scope: 'project', projectId: 'proj-browser', sessionId })

    const nav = await recordBrowserUseAction({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      toolName: 'navigate',
      args: { url: 'https://example.com/docs' },
      status: 'ok',
      resultSummary: 'Opened https://example.com/docs',
      url: 'https://example.com/docs',
      title: 'Docs',
      screenshotBuffer: SAMPLE_JPEG,
      screenshotMimeType: 'image/jpeg',
      durationMs: 210,
      createdAt: 1000,
    })

    expect(nav.state.lastUrl).toBe('https://example.com/docs')
    expect(nav.state.lastTitle).toBe('Docs')
    expect(nav.state.lastScreenshotAssetId).toMatch(/\.jpg$/)
    expect(nav.action.seq).toBe(1)

    const snap = await recordBrowserUseAction({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      toolName: 'snapshot',
      args: {},
      status: 'ok',
      resultSummary: 'Snapshot (g1, 20 nodes)',
      url: '',
      title: '',
      screenshotBuffer: null,
      durationMs: 45,
      createdAt: 2000,
    })

    expect(snap.state.lastUrl).toBe('https://example.com/docs')
    expect(snap.state.lastScreenshotAssetId).toBe(nav.state.lastScreenshotAssetId)
    expect(snap.state.stepCount).toBe(2)

    const click = await recordBrowserUseAction({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      toolName: 'click',
      args: { ref: 'e2@g1' },
      status: 'ok',
      resultSummary: 'Clicked e2@g1 at 150,120.',
      url: 'https://example.com/docs',
      title: 'Docs',
      screenshotBuffer: SAMPLE_PNG,
      screenshotMimeType: 'image/png',
      highlight: { x: 150, y: 120, viewportWidth: 1024, viewportHeight: 768, kind: 'click' },
      durationMs: 95,
      createdAt: 3000,
    })

    expect(click.action.seq).toBe(3)
    expect(click.action.highlight).toEqual({ x: 150, y: 120, viewportWidth: 1024, viewportHeight: 768, kind: 'click' })
    expect(click.state.lastScreenshotAssetId).toMatch(/\.png$/)

    const history = await getSessionBrowserHistory(sessionId)
    expect(history.totalActions).toBe(3)
    expect(history.actions.map((item) => item.seq)).toEqual([3, 2, 1])
    expect(history.state.lastScreenshotUrl).toBe(`/api/session-assets/${encodeURIComponent(sessionId)}/${encodeURIComponent(click.state.lastScreenshotAssetId)}`)

    const storedAsset = await readSessionAsset({ scope: 'project', projectId: 'proj-browser' }, sessionId, click.state.lastScreenshotAssetId)
    expect(storedAsset.mimeType).toBe('image/png')
    expect(storedAsset.data.equals(SAMPLE_PNG)).toBe(true)
  })

  it('buffers actions created before the session row exists and flushes them without loss once persisted', async () => {
    const db = getSqliteStorage()
    const sessionId = `sess_pending_flush_${Date.now()}`
    createdSessionIds.push(sessionId)

    const buffered = await recordBrowserUseAction({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      toolName: 'navigate',
      args: { url: 'https://early.example/' },
      status: 'ok',
      resultSummary: 'Early nav',
      url: 'https://early.example/',
      title: 'Early',
      screenshotBuffer: SAMPLE_JPEG,
      screenshotMimeType: 'image/jpeg',
      createdAt: 1000,
    })

    expect(buffered.action.seq).toBe(1)
    const preview = await getSessionBrowserHistory(sessionId)
    expect(preview.totalActions).toBe(1)
    expect(preview.state.lastUrl).toBe('https://early.example/')

    insertTestSession(db, { scope: 'global', sessionId })

    await recordBrowserUseAction({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      toolName: 'click',
      args: { ref: 'e1@g1' },
      status: 'ok',
      resultSummary: 'Clicked after persist',
      url: 'https://early.example/next',
      title: 'Next',
      createdAt: 2000,
    })

    const persisted = await getSessionBrowserHistory(sessionId)
    expect(persisted.totalActions).toBe(2)
    expect(persisted.actions.map((item) => item.toolName)).toEqual(['click', 'navigate'])
    expect(persisted.state.stepCount).toBe(2)
  })

  it('preserves every concurrent action without overwriting and prunes only oldest entries above maxActions', async () => {
    const db = getSqliteStorage()
    const sessionId = `sess_concurrent_${Date.now()}`
    createdSessionIds.push(sessionId)
    insertTestSession(db, { scope: 'global', sessionId })

    await Promise.all([
      recordBrowserUseAction({ sessionId, browserSessionId: `agent-browser:${sessionId}`, toolName: 'navigate', url: 'https://a.example', createdAt: 1001, maxActions: 3 }),
      recordBrowserUseAction({ sessionId, browserSessionId: `agent-browser:${sessionId}`, toolName: 'click', url: 'https://a.example', createdAt: 1002, maxActions: 3 }),
      recordBrowserUseAction({ sessionId, browserSessionId: `agent-browser:${sessionId}`, toolName: 'type', url: 'https://a.example', createdAt: 1003, maxActions: 3 }),
      recordBrowserUseAction({ sessionId, browserSessionId: `agent-browser:${sessionId}`, toolName: 'scroll', url: 'https://a.example', createdAt: 1004, maxActions: 3 }),
    ])

    const history = await getSessionBrowserHistory(sessionId)
    expect(history.state.stepCount).toBe(4)
    expect(history.totalActions).toBe(3)
    expect(history.actions.map((item) => item.seq)).toEqual([4, 3, 2])
  })

  it('cascades deletion when session row is removed and supports manual state updates', async () => {
    const db = getSqliteStorage()
    const sessionId = `sess_cascade_${Date.now()}`
    createdSessionIds.push(sessionId)
    insertTestSession(db, { scope: 'global', sessionId })

    await recordBrowserUseAction({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      toolName: 'navigate',
      url: 'https://first.example',
      createdAt: 1000,
    })
    await updateSessionBrowserState({
      sessionId,
      browserSessionId: `agent-browser:${sessionId}`,
      url: 'https://manual.example',
      title: 'Manual Page',
      updatedAt: 2000,
    })

    const beforeDelete = await getSessionBrowserHistory(sessionId)
    expect(beforeDelete.state.lastUrl).toBe('https://manual.example')
    expect(beforeDelete.state.stepCount).toBe(1)

    db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId)
    const stateRow = db.prepare('SELECT * FROM session_browser_states WHERE session_id = ?').get(sessionId)
    const actionRows = db.prepare('SELECT * FROM session_browser_actions WHERE session_id = ?').all(sessionId)
    expect(stateRow).toBeUndefined()
    expect(actionRows).toEqual([])
  })

  it('records action highlights and screenshots from BrowserHost and serves GET/DELETE /api/browser/history without creating a host', async () => {
    const db = getSqliteStorage()
    const sessionId = `sess_route_${Date.now()}`
    createdSessionIds.push(sessionId)
    insertTestSession(db, { scope: 'global', sessionId })
    const screenshotDir = await mkdtemp(path.join(os.tmpdir(), 'qf-browser-hist-'))

    try {
      const recorded = []
      const fakeCdp = createFakeCdp()
      const host = createBrowserHost({
        sessionId: `agent-browser:${sessionId}`,
        screenshotDir,
        detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/fake/chrome' }),
        launchBrowser: async () => ({ wsUrl: 'ws://127.0.0.1:9222/page', close: async () => {}, onExit: () => () => {} }),
        createCdpClient: () => fakeCdp,
        resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
        onActionRecorded: async (entry) => {
          recorded.push(entry)
          await recordBrowserUseAction({
            sessionId,
            browserSessionId: entry.browserSessionId,
            toolName: entry.toolName,
            args: entry.args,
            status: entry.status,
            resultSummary: entry.result?.message || '',
            url: entry.url,
            title: entry.title,
            highlight: entry.highlight,
            durationMs: entry.durationMs,
            createdAt: entry.createdAt,
            screenshotBuffer: entry.screenshotBuffer,
            screenshotMimeType: entry.screenshotMimeType,
          })
        },
      })

      await host.execute('navigate', { url: 'https://example.com/' })
      const snap = await host.execute('snapshot', {})
      const refMatch = String(snap?.text || '').match(/e\d+@g\d+/)
      expect(refMatch).not.toBeNull()
      await host.execute('click', { ref: refMatch[0] })
      await host.execute('screenshot', {})

      expect(recorded).toHaveLength(4)
      expect(recorded[0].screenshotMimeType).toBe('image/jpeg')
      expect(recorded[2].highlight).toMatchObject({ x: 150, y: 120, kind: 'click' })
      expect(recorded[3].screenshotMimeType).toBe('image/png')
      expect(Buffer.isBuffer(recorded[3].screenshotBuffer)).toBe(true)

      await host.dispose()

      const server = http.createServer(async (req, res) => {
        try {
          const url = new URL(req.url, 'http://127.0.0.1')
          await handleBrowserApi(req, res, url)
        } catch (error) {
          res.writeHead(error.statusCode || 500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: error.message }))
        }
      })

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address()
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/browser/history?browserSessionId=${encodeURIComponent(`agent-browser:${sessionId}`)}`)
        expect(res.status).toBe(200)
        const payload = await res.json()
        expect(payload.liveRunning).toBe(false)
        expect(payload.totalActions).toBe(4)
        expect(payload.state.lastUrl).toBe('https://example.com/')
        expect(peekBrowserHost(`agent-browser:${sessionId}`)).toBeNull()

        const del = await fetch(`http://127.0.0.1:${port}/api/browser/history?browserSessionId=${encodeURIComponent(`agent-browser:${sessionId}`)}`, { method: 'DELETE' })
        expect(del.status).toBe(200)

        const afterDel = await fetch(`http://127.0.0.1:${port}/api/browser/history?browserSessionId=${encodeURIComponent(`agent-browser:${sessionId}`)}`)
        const afterPayload = await afterDel.json()
        expect(afterPayload.totalActions).toBe(0)
        expect(afterPayload.state).toBeNull()
      } finally {
        await new Promise((resolve) => server.close(resolve))
      }
    } finally {
      await rm(screenshotDir, { recursive: true, force: true })
    }
  })
})
