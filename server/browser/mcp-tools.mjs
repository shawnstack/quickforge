import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

export const BROWSER_MCP_SERVER_NAME = 'browser'
export const BROWSER_MCP_BUILTIN_URL = 'http://127.0.0.1/builtin/browser'

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
const MUTATING = { readOnlyHint: false, destructiveHint: false, openWorldHint: true }

export const BROWSER_TOOL_DEFINITIONS = [
  {
    name: 'navigate',
    title: 'Open a URL',
    description: 'Open an http(s) URL in the built-in QuickForge browser (supports public web pages and localhost dev servers; QuickForge own service ports, cloud metadata hosts, private LAN ranges and file:// URLs are blocked by policy). Returns the final URL, title and load state.',
    annotations: MUTATING,
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Absolute http(s) URL or localhost:<port> address.' } },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'snapshot',
    title: 'Read the page',
    description: 'Return an accessibility-tree snapshot of the page with stable refs like e12@g3. Always call this before click/type: refs from an older snapshot are rejected. Prefer this over evaluate for reading.',
    annotations: READ_ONLY,
    inputSchema: {
      type: 'object',
      properties: { maxChars: { type: 'number', description: 'Optional character budget for the returned text.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'click',
    title: 'Click an element',
    description: 'Click the element identified by a ref from the latest snapshot.',
    annotations: MUTATING,
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Ref from the latest snapshot, e.g. e7@g3.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        clickCount: { type: 'number', description: '1 for a single click, 2 for a double click.' },
      },
      required: ['ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'type',
    title: 'Type into an element',
    description: 'Focus the element identified by a ref and insert text. Set submit to press Enter afterwards.',
    annotations: MUTATING,
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Ref from the latest snapshot.' },
        text: { type: 'string' },
        submit: { type: 'boolean' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'press_key',
    title: 'Press a key',
    description: 'Press a single key, optionally with modifiers (Alt, Control, Meta, Shift).',
    annotations: MUTATING,
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Enter, Tab, Escape, Backspace, Delete, ArrowUp/Down/Left/Right, Home, End, PageUp, PageDown, Space, or a single character.' },
        modifiers: { type: 'array', items: { type: 'string' } },
      },
      required: ['key'],
      additionalProperties: false,
    },
  },
  {
    name: 'scroll',
    title: 'Scroll the page',
    description: 'Scroll the viewport vertically. Positive deltaY scrolls down.',
    annotations: MUTATING,
    inputSchema: {
      type: 'object',
      properties: { deltaY: { type: 'number' } },
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for',
    title: 'Wait for text',
    description: 'Wait until the given visible text appears on the page. Use after navigation on single-page apps instead of assuming the page is ready.',
    annotations: READ_ONLY,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text expected to appear in the page body.' },
        timeoutMs: { type: 'number' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'screenshot',
    title: 'Capture a screenshot',
    description: 'Save a PNG screenshot of the current page for the user to review and return its file path. Only intended for human review: image bytes are not sent to the model, so use snapshot to read content.',
    annotations: READ_ONLY,
    inputSchema: {
      type: 'object',
      properties: { fullPage: { type: 'boolean' } },
      additionalProperties: false,
    },
  },
  {
    name: 'evaluate',
    title: 'Run JavaScript',
    description: 'Evaluate a JavaScript expression in the page and return its value. Runs with the page origin only (no Node or Electron APIs). Prefer snapshot for reading.',
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string' },
        awaitPromise: { type: 'boolean' },
      },
      required: ['expression'],
      additionalProperties: false,
    },
  },
]

function formatToolResult(toolName, result) {
  if (!result) return 'No result.'
  if (toolName === 'snapshot' && result.text) {
    const notes = [`generation=g${result.generation}`, `nodes=${result.nodeCount}`]
    if (result.truncated) notes.push('truncated=true')
    return `${result.text}\n\n[${notes.join(' ')}]`
  }
  if (typeof result.message === 'string') {
    return result.path ? `${result.message}\npath: ${result.path}` : result.message
  }
  return JSON.stringify(result)
}

/** 创建挂载在内置浏览器宿主上的标准 MCP Server 实例。 */
export function createBrowserMcpServer(hostOrResolver) {
  const server = new Server(
    { name: 'quickforge-browser', version: '1.0.0' },
    { capabilities: { tools: {} } },
  )

  const resolveHost = typeof hostOrResolver === 'function'
    ? hostOrResolver
    : () => hostOrResolver

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: BROWSER_TOOL_DEFINITIONS }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request?.params?.name
    const args = request?.params?.arguments || {}
    const meta = request?.params?._meta || {}
    const host = resolveHost({
      browserSessionId: typeof meta.browserSessionId === 'string' ? meta.browserSessionId : 'user-browser',
      sessionId: typeof meta.quickforgeSessionId === 'string' ? meta.quickforgeSessionId : null,
    })
    if (!BROWSER_TOOL_DEFINITIONS.some((tool) => tool.name === toolName)) {
      return { content: [{ type: 'text', text: `Unknown tool: ${toolName}` }], isError: true }
    }
    try {
      const result = await host.execute(toolName, args)
      return {
        content: [{ type: 'text', text: formatToolResult(toolName, result) }],
        isError: result?.ok === false,
      }
    } catch (error) {
      return {
        content: [{ type: 'text', text: `Browser tool failed: ${error instanceof Error ? error.message : String(error)}` }],
        isError: true,
      }
    }
  })

  return server
}

/** 为进程内 MCP Client 创建免端口、零 token 的内存直连传输通道。 */
export function createBrowserInMemoryTransport(hostOrResolver) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createBrowserMcpServer(hostOrResolver)
  const originalStart = clientTransport.start.bind(clientTransport)
  const originalClose = clientTransport.close.bind(clientTransport)
  let connected = false

  clientTransport.start = async () => {
    if (!connected) {
      connected = true
      await server.connect(serverTransport)
    }
    await originalStart()
  }

  clientTransport.close = async () => {
    try {
      await originalClose()
    } finally {
      await server.close().catch(() => {})
    }
  }

  return clientTransport
}
