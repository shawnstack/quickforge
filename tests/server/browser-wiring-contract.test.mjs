import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (relativePath) => readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')

const policy = read('server/browser/policy.mjs')
const host = read('server/browser/browser-host.mjs')
const cdp = read('server/browser/cdp-client.mjs')
const mcpTools = read('server/browser/mcp-tools.mjs')
const serverIndex = read('server/index.mjs')
const httpAccess = read('server/bootstrap/http-access.mjs')
const startupServices = read('server/bootstrap/startup-services.mjs')
const registry = read('server/mcp/registry.mjs')
const agentManager = read('server/agent-session-lifecycle.mjs')
const bridges = read('src/hooks/useAppEventBridges.ts')
const inspector = read('src/components/workspace/WorkspaceInspector.tsx')

describe('unified full-stack browser security and wiring contract', () => {
  it('keeps a single source of truth for private ranges and blocked hostnames, and protects QuickForge own ports', () => {
    expect(policy.match(/const PRIVATE_IPV4_RANGES/g) ?? []).toHaveLength(1)
    expect(policy.match(/const BLOCKED_HOSTNAMES/g) ?? []).toHaveLength(1)
    expect(policy).toContain('isBlockedSelfPort')
    expect(policy).toContain('isCloudMetadataHost')
    expect(host).toContain('Fetch.enable')
    expect(host).toContain('shouldBlockSubresource')
    expect(host).toContain('Fetch.failRequest')
    expect(serverIndex).toContain('configureBrowserHost({ blockedPorts:')
  })

  it('guards /api/browser/stream WebSocket upgrade with loopback and LAN auth checks', () => {
    expect(httpAccess).toContain("url.pathname === '/api/browser/stream'")
    expect(httpAccess).toContain('isAuthorizedRemoteRequest(req)')
    expect(httpAccess).toContain('handleBrowserUpgrade')
  })

  it('keeps dead sessions from being reused and shuts down browser host on server exit', () => {
    expect(cdp).toContain('class CdpTimeoutError')
    expect(cdp).toMatch(/CdpTimeoutError[\s\S]*this\.detach\(\)/)
    expect(host).toContain('discardSession')
    expect(host).toContain('CdpTimeoutError')
    expect(startupServices).toContain('await shutdownBrowserHost()')
  })

  it('publishes read-only annotations so the approval layer stays quiet for read-only browser tools', () => {
    expect(mcpTools).toContain('readOnlyHint: true')
    expect(mcpTools).toContain('destructiveHint: true')
    expect(registry).toContain('createBrowserInMemoryTransport')
    expect(registry).not.toContain('createBrowserInMemoryTransport(getBrowserHost())')
    expect(registry).toContain('getBrowserHost(browserSessionId)')
    expect(registry).toContain('export function isReadOnlyMcpTool')
    expect(agentManager).toContain('isReadOnlyMcpTool(toolName)')
  })

  it('removes legacy Electron-only browser code and routes mcp__browser__* to the unified browser tab', () => {
    expect(existsSync(new URL('../../desktop/browser', import.meta.url))).toBe(false)
    expect(existsSync(new URL('../../src/components/browser/AgentBrowserPanel.tsx', import.meta.url))).toBe(false)
    expect(existsSync(new URL('../../src/lib/desktop-browser-bridge.ts', import.meta.url))).toBe(false)

    const offenders = []
    const walk = (relativeDir) => {
      for (const entry of readdirSync(new URL(`../../${relativeDir}`, import.meta.url), { withFileTypes: true })) {
        const child = relativeDir + entry.name
        if (entry.isDirectory()) walk(`${child}/`)
        else if (/\.(mjs|cjs|js)$/.test(entry.name) && read(child).includes('.debugger.')) offenders.push(child)
      }
    }
    walk('desktop/')
    expect(offenders).toEqual([])

    const inspectorHeader = read('src/components/workspace/WorkspaceInspectorHeader.tsx')
    const inspectorLanding = read('src/components/workspace/WorkspacePanelLanding.tsx')

    expect(bridges).toContain("toolName.startsWith('mcp__browser__')")
    expect(bridges).toContain("kind: 'browser'")
    expect(inspector).not.toContain('AgentBrowserPanel')
    expect(inspector).not.toContain("'agent-browser'")
    expect(inspectorHeader).not.toContain('data-open-agent-browser-menu-item')
    expect(inspectorLanding).not.toContain('data-open-agent-browser-landing')
  })
})
