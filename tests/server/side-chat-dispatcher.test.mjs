import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../server/index.mjs', import.meta.url), 'utf8')

describe('side chat dispatcher', () => {
  it('registers the narrow side-chat and inspector-state routes before Agent dispatch', () => {
    expect(source).toContain("import { handleSideChatApi } from './routes/side-chat.mjs'")
    expect(source).toContain("import { handleInspectorStateApi } from './routes/inspector-state.mjs'")
    const routeIndex = source.indexOf("if (pathname === '/api/side-chat/stream' || pathname === '/api/side-chat/history')")
    const inspectorIndex = source.indexOf("if (pathname === '/api/inspector-state')")
    const agentIndex = source.indexOf("if (parts[0] === 'api' && parts[1] === 'agents')")
    expect(routeIndex).toBeGreaterThan(0)
    expect(inspectorIndex).toBeGreaterThan(routeIndex)
    expect(inspectorIndex).toBeLessThan(agentIndex)
    expect(source.slice(routeIndex, agentIndex)).toContain('await handleSideChatApi(req, res, url, requestContext)')
    expect(source.slice(inspectorIndex, agentIndex)).toContain('await handleInspectorStateApi(req, res, url)')
  })
})
