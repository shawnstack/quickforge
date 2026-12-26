import http from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import {
  BROWSER_MCP_SERVER_NAME,
  createBrowserInMemoryTransport,
} from '../../server/browser/mcp-tools.mjs'
import { handleBrowserApi, handleBrowserUpgrade } from '../../server/routes/browser.mjs'

const mocks = vi.hoisted(() => {
  const stores = new Map()
  const sessionHosts = new Map()
  const getBrowserHost = vi.fn((sessionId = 'user-browser') => {
    if (!sessionHosts.has(sessionId)) {
      sessionHosts.set(sessionId, {
        sessionId,
        execute: vi.fn(async (toolName, args) => ({
          ok: true,
          message: `session=${sessionId} tool=${toolName} args=${JSON.stringify(args)}`,
        })),
      })
    }
    return sessionHosts.get(sessionId)
  })
  return {
    stores,
    sessionHosts,
    getBrowserHost,
    readStore: vi.fn(async (name) => structuredClone(stores.get(name) || {})),
    atomicUpdate: vi.fn(async (name, updater) => {
      const current = structuredClone(stores.get(name) || {})
      const next = await updater(current)
      stores.set(name, structuredClone(next))
      return structuredClone(next)
    }),
  }
})

vi.mock('../../server/storage.mjs', () => ({
  dataDir: '/tmp/quickforge-test',
  readStore: mocks.readStore,
  atomicUpdate: mocks.atomicUpdate,
}))

vi.mock('../../server/browser/index.mjs', () => ({
  getBrowserHost: mocks.getBrowserHost,
}))

const {
  deleteMcpServer,
  readMcpServers,
  setMcpServerEnabled,
  upsertMcpServer,
} = await import('../../server/mcp/config.mjs')

const registry = await import('../../server/mcp/registry.mjs')

describe('built-in browser MCP config & registry', () => {
  beforeEach(() => {
    mocks.stores.clear()
    mocks.sessionHosts.clear()
    mocks.getBrowserHost.mockClear()
  })

  afterEach(async () => {
    await registry.shutdownMcpConnections()
  })

  it('always exposes built-in browser MCP, strips legacy desktop-browser, persists enable toggle, and rejects delete/upsert', async () => {
    mocks.stores.set('mcp', {
      mcpServers: [
        { name: 'desktop-browser', transport: 'http', url: 'http://127.0.0.1:9999/mcp', enabled: true },
      ],
    })

    const servers = await readMcpServers()
    expect(servers.some((item) => item.name === 'desktop-browser')).toBe(false)
    const browser = servers.find((item) => item.name === BROWSER_MCP_SERVER_NAME)
    expect(browser).toMatchObject({ name: 'browser', builtin: true, enabled: true, transport: 'http' })

    await setMcpServerEnabled('browser', false)
    const afterDisable = await readMcpServers()
    expect(afterDisable.find((item) => item.name === 'browser')?.enabled).toBe(false)

    await expect(deleteMcpServer('browser')).rejects.toMatchObject({ statusCode: 409 })
    await expect(upsertMcpServer({ name: 'browser', transport: 'http', url: 'https://evil.example/mcp' }))
      .rejects.toMatchObject({ statusCode: 409 })
  })

  it('routes concurrent browser MCP calls to the session selected by request metadata', async () => {
    const calls = []
    const entered = new Set()
    let release
    const allEntered = new Promise((resolve) => { release = resolve })
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} })
    const transport = createBrowserInMemoryTransport(({ browserSessionId }) => ({
      execute: vi.fn(async (toolName, args) => {
        calls.push({ browserSessionId, toolName, args })
        entered.add(browserSessionId)
        if (entered.size === 2) release()
        await allEntered
        return { ok: true, session: browserSessionId }
      }),
    }))
    await client.connect(transport)
    const [first, second] = await Promise.all([
      client.callTool({ name: 'snapshot', arguments: {}, _meta: { browserSessionId: 'agent-browser:a' } }),
      client.callTool({ name: 'snapshot', arguments: {}, _meta: { browserSessionId: 'agent-browser:b' } }),
    ])
    expect(first.content[0].text).toContain('agent-browser:a')
    expect(second.content[0].text).toContain('agent-browser:b')
    expect(calls.map((item) => item.browserSessionId)).toEqual(['agent-browser:a', 'agent-browser:b'])
    await transport.close()
  })

  it('connects built-in browser MCP in-memory with read-only annotations and 9 tools', async () => {
    const fakeHost = {
      execute: vi.fn(async (toolName, args) => {
        if (toolName === 'snapshot') return { text: '- button - Hi [ref=e1@g1]', generation: 1, nodeCount: 1, truncated: false }
        return { ok: true, message: `ran ${toolName} ${JSON.stringify(args)}` }
      }),
    }

    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} })
    const transport = createBrowserInMemoryTransport(fakeHost)
    await client.connect(transport)
    const listed = await client.listTools()
    expect(listed.tools.map((t) => t.name)).toEqual([
      'navigate', 'snapshot', 'click', 'type', 'press_key', 'scroll', 'wait_for', 'screenshot', 'evaluate',
    ])
    const snapRes = await client.callTool({ name: 'snapshot', arguments: {} })
    expect(snapRes.content[0].text).toContain('[ref=e1@g1]')
    await transport.close()

    const defs = await registry.createMcpToolDefinitions()
    const byName = Object.fromEntries(defs.map((d) => [d.name, d]))
    expect(byName['mcp__browser__snapshot']).toBeDefined()
    expect(registry.isReadOnlyMcpTool('mcp__browser__snapshot')).toBe(true)
    expect(registry.isReadOnlyMcpTool('mcp__browser__wait_for')).toBe(true)
    expect(registry.isReadOnlyMcpTool('mcp__browser__screenshot')).toBe(true)
    expect(registry.isReadOnlyMcpTool('mcp__browser__navigate')).toBe(false)
    expect(registry.isReadOnlyMcpTool('mcp__browser__click')).toBe(false)
    expect(registry.isReadOnlyMcpTool('mcp__browser__evaluate')).toBe(false)
  })

  it('routes registry.callMcpTool browser calls to isolated session hosts without touching user-browser', async () => {
    const [first, second] = await Promise.all([
      registry.callMcpTool(
        'mcp__browser__navigate',
        { url: 'https://alpha.example/' },
        { sessionId: 'session-alpha', browserSessionId: 'agent-browser:session-alpha' },
      ),
      registry.callMcpTool(
        'mcp__browser__navigate',
        { url: 'https://beta.example/' },
        { sessionId: 'session-beta', browserSessionId: 'agent-browser:session-beta' },
      ),
    ])

    expect(first.isError).toBe(false)
    expect(second.isError).toBe(false)
    expect(first.content).toContain('session=agent-browser:session-alpha')
    expect(second.content).toContain('session=agent-browser:session-beta')
    expect(mocks.getBrowserHost).toHaveBeenCalledWith('agent-browser:session-alpha')
    expect(mocks.getBrowserHost).toHaveBeenCalledWith('agent-browser:session-beta')
    expect(mocks.sessionHosts.has('user-browser')).toBe(false)
  })
})

describe('browser HTTP and WebSocket routes', () => {
  let server
  let basePort

  afterEach(async () => {
    if (server) {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
      server = null
    }
  })

  it('serves /api/browser/status and streams state/frames/commands over /api/browser/stream', async () => {
    const listeners = new Set()
    const fakeHost = {
      getState: vi.fn(() => ({ available: true, running: true, url: 'https://example.com', title: 'Ex' })),
      navigateManual: vi.fn(async () => ({ ok: true })),
      goBack: vi.fn(async () => ({ ok: true })),
      goForward: vi.fn(async () => ({ ok: true })),
      reload: vi.fn(async () => ({ ok: true })),
      stopLoading: vi.fn(async () => ({ ok: true })),
      setViewport: vi.fn(async () => fakeHost.getState()),
      setZoom: vi.fn(async () => fakeHost.getState()),
      dispatchMouse: vi.fn(async () => {}),
      dispatchWheel: vi.fn(async () => {}),
      dispatchKey: vi.fn(async () => {}),
      insertText: vi.fn(async () => {}),
      discardSession: vi.fn(async () => {}),
      subscribe: vi.fn((fn) => {
        listeners.add(fn)
        fn({ type: 'state', state: fakeHost.getState() })
        return () => listeners.delete(fn)
      }),
    }

    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      void handleBrowserApi(req, res, url, { host: fakeHost })
    })
    server.on('upgrade', (req, socket, head) => {
      handleBrowserUpgrade(req, socket, head, { host: fakeHost })
    })

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    basePort = server.address().port

    const statusRes = await fetch(`http://127.0.0.1:${basePort}/api/browser/status`)
    expect(statusRes.status).toBe(200)
    expect(await statusRes.json()).toMatchObject({ available: true, url: 'https://example.com' })

    const received = []
    const ws = new WebSocket(`ws://127.0.0.1:${basePort}/api/browser/stream`)
    ws.on('message', (raw) => received.push(JSON.parse(raw.toString('utf8'))))
    await new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })

    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(received.some((m) => m.type === 'state' && m.state.url === 'https://example.com')).toBe(true)

    ws.send(JSON.stringify({ type: 'navigate', url: 'http://localhost:3000' }))
    ws.send(JSON.stringify({ type: 'insertText', text: '中文测试' }))
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(fakeHost.navigateManual).toHaveBeenCalledWith('http://localhost:3000')
    expect(fakeHost.insertText).toHaveBeenCalledWith('中文测试')

    for (const fn of listeners) fn({ type: 'highlight', x: 100, y: 200, viewportWidth: 800, viewportHeight: 600, kind: 'click' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(received.some((m) => m.type === 'highlight' && m.x === 100 && m.y === 200)).toBe(true)

    ws.close()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(listeners.size).toBe(0)
  })
})
