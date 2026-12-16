import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ stores: new Map() }))
vi.mock('../../server/storage.mjs', () => ({
  readStore: vi.fn(async (name) => structuredClone(mocks.stores.get(name) ?? {})),
  atomicUpdate: vi.fn(async (name, updater) => {
    const next = await updater(structuredClone(mocks.stores.get(name) ?? {}))
    mocks.stores.set(name, structuredClone(next))
    return structuredClone(next)
  }),
}))

const { createDesktopBrowserMcpServer } = await import('../../desktop/browser/mcp-server.mjs')
const registry = await import('../../server/mcp/registry.mjs')

const TOKEN = 'registry-token'

function createFakeHost() {
  const calls = []
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args })
      if (name === 'snapshot') return { ok: true, text: '- button - Go [ref=e1@g2]', generation: 2, nodeCount: 1, truncated: false }
      if (name === 'navigate') return { ok: false, message: 'Blocked by the desktop browser policy: private address 127.0.0.1' }
      return { ok: true, message: name + ' ok' }
    },
  }
}

const host = createFakeHost()
let runtime = null

beforeAll(async () => {
  runtime = await createDesktopBrowserMcpServer({ host, token: TOKEN })
  vi.stubEnv('QUICKFORGE_DESKTOP_BROWSER_URL', runtime.url)
  vi.stubEnv('QUICKFORGE_DESKTOP_BROWSER_TOKEN', TOKEN)
})

afterAll(async () => {
  await registry.shutdownMcpConnections()
  await runtime?.close()
  vi.unstubAllEnvs()
})

describe('desktop browser MCP registry wiring', () => {
  it('exposes the built-in server tools under the canonical MCP naming', async () => {
    const definitions = await registry.createMcpToolDefinitions()
    const byName = Object.fromEntries(definitions.map((definition) => [definition.name, definition]))
    expect(Object.keys(byName).length).toBe(9)
    const snapshot = byName['mcp__desktop-browser__snapshot']
    expect(snapshot).toBeTruthy()
    expect(snapshot.description).toContain('[MCP:desktop-browser]')
    expect(snapshot.parameters).toMatchObject({ type: 'object' })
    expect(snapshot.mcp).toEqual({ serverName: 'desktop-browser', toolName: 'snapshot' })
    expect(snapshot.annotations).toMatchObject({ readOnlyHint: true })
    expect(registry.isMcpToolName('mcp__desktop-browser__snapshot')).toBe(true)
  })

  it('drives the approval exemption from live annotations', async () => {
    for (const readOnly of ['snapshot', 'screenshot', 'wait_for']) {
      expect(registry.isReadOnlyMcpTool('mcp__desktop-browser__' + readOnly)).toBe(true)
    }
    for (const mutating of ['navigate', 'click', 'type', 'press_key', 'scroll', 'evaluate']) {
      expect(registry.isReadOnlyMcpTool('mcp__desktop-browser__' + mutating)).toBe(false)
    }
    expect(registry.isReadOnlyMcpTool('mcp__nope__snapshot')).toBe(false)
    expect(registry.isReadOnlyMcpTool('read_file')).toBe(false)
  })

  it('returns snapshot text and policy rejections through the registry call path', async () => {
    const snapshot = await registry.callMcpTool('mcp__desktop-browser__snapshot', {})
    expect(snapshot.isError).toBe(false)
    expect(snapshot.content).toContain('- button - Go [ref=e1@g2]')
    expect(snapshot.content).toContain('generation=g2')
    expect(snapshot.details).toMatchObject({ mcp: true, server: 'desktop-browser', tool: 'snapshot' })
    const blocked = await registry.callMcpTool('mcp__desktop-browser__navigate', { url: 'http://127.0.0.1:5177' })
    expect(blocked.isError).toBe(true)
    expect(blocked.content).toContain('Blocked by the desktop browser policy')
    expect(host.calls.map((call) => call.name)).toEqual(['snapshot', 'navigate'])
  })

  it('omits the desktop browser bearer token from getMcpStatus responses', async () => {
    const status = await registry.getMcpStatus()
    const desktop = status.find((server) => server.name === 'desktop-browser')
    expect(desktop).toMatchObject({
      name: 'desktop-browser',
      enabled: true,
      transport: 'http',
      status: 'connected',
      env: {},
    })
    expect(JSON.stringify(status)).not.toContain(TOKEN)
  })
})
