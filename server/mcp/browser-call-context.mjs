import { BROWSER_MCP_SERVER_NAME } from '../browser/mcp-tools.mjs'

export function browserCallMeta(serverName, context = {}) {
  if (serverName !== BROWSER_MCP_SERVER_NAME) return undefined
  return {
    browserSessionId: context.browserSessionId || 'user-browser',
    quickforgeSessionId: context.sessionId || null,
  }
}
