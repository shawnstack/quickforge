import { afterEach, beforeEach, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const mocks = vi.hoisted(() => {
  const logger = { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
  logger.child = vi.fn(() => logger)
  return {
    logger,
    streamSimpleWithAiHttpLogging: vi.fn(),
  }
})

export { mocks }

export class MockAgent {
  static instances = []
  static hangPrompts = false
  static hangAfterProgress = false
  static failAfterProgress = false
  static failNextConstruction = false
  static promptStarted = null
  static resolvePromptStarted = null

  static reset() {
    for (const instance of MockAgent.instances) instance.resolvePrompt?.()
    MockAgent.instances = []
    MockAgent.hangPrompts = false
    MockAgent.hangAfterProgress = false
    MockAgent.failAfterProgress = false
    MockAgent.failNextConstruction = false
    MockAgent.promptStarted = null
    MockAgent.resolvePromptStarted = null
  }

  static configureHangingPrompts() {
    MockAgent.hangPrompts = true
    MockAgent.hangAfterProgress = false
    MockAgent.failAfterProgress = false
    MockAgent.promptStarted = new Promise((resolve) => {
      MockAgent.resolvePromptStarted = resolve
    })
  }

  /** Emit assistant text and a pending toolCall before hanging to drive timeout progress summaries. */
  static configureHangingWithProgress() {
    MockAgent.hangPrompts = true
    MockAgent.hangAfterProgress = true
    MockAgent.failAfterProgress = false
    MockAgent.promptStarted = new Promise((resolve) => {
      MockAgent.resolvePromptStarted = resolve
    })
  }

  /** Emit progress then reject prompt() to verify terminal details on generic runtime failures. */
  static configureFailingAfterProgress() {
    MockAgent.hangPrompts = false
    MockAgent.hangAfterProgress = false
    MockAgent.failAfterProgress = true
    MockAgent.promptStarted = new Promise((resolve) => {
      MockAgent.resolvePromptStarted = resolve
    })
  }

  async pushProgress() {
    await this.options.beforeToolCall?.({ toolCall: { id: 'sub-tool-1', name: 'read_file' }, args: { path: 'a.ts' } })
    const assistant = {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Inspecting repository structure so far' },
        { type: 'toolCall', id: 'sub-tool-1', name: 'read_file', arguments: { path: 'a.ts' } },
      ],
      timestamp: Date.now(),
    }
    this.state.messages.push(assistant)
    this.state.pendingToolCalls = new Set(['sub-tool-1'])
    await this.emit({ type: 'message_end', message: assistant })
  }

  constructor(options = {}) {
    if (MockAgent.failNextConstruction) {
      MockAgent.failNextConstruction = false
      throw new TypeError('controlled agent construction failure')
    }
    MockAgent.instances.push(this)
    this.options = options
    this.state = {
      ...(options.initialState || {}),
      messages: options.initialState?.messages ? [...options.initialState.messages] : [],
      pendingToolCalls: new Set(),
      isStreaming: false,
    }
    this.signal = new AbortController().signal
    this.listeners = new Set()
    this.abortCount = 0
    this.resolvePrompt = null
    this.streamFnInvoked = false
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async emit(event) {
    for (const listener of this.listeners) await listener(event)
  }

  async prompt() {
    if (!this.streamFnInvoked) {
      this.streamFnInvoked = true
      await this.options.streamFn?.(
        this.state.model,
        { systemPrompt: this.state.systemPrompt, messages: this.state.messages },
        { signal: this.signal },
      )
    }
    if (MockAgent.failAfterProgress) {
      await this.pushProgress()
      MockAgent.resolvePromptStarted?.(this)
      throw new Error('controlled subagent stream failure')
    }
    if (MockAgent.hangPrompts) {
      if (MockAgent.hangAfterProgress) await this.pushProgress()
      MockAgent.resolvePromptStarted?.(this)
      return new Promise((resolve) => {
        this.resolvePrompt = resolve
      })
    }

    const message = {
      role: 'assistant',
      content: [{ type: 'text', text: 'mock subagent completed' }],
      timestamp: Date.now(),
    }
    this.state.messages.push(message)
    for (const listener of this.listeners) listener({ type: 'message_end', message })
    for (const listener of this.listeners) listener({ type: 'agent_end', messages: this.state.messages })
  }

  abort() {
    this.abortCount += 1
    const resolvePrompt = this.resolvePrompt
    this.resolvePrompt = null
    resolvePrompt?.()
  }
}

vi.mock('@earendil-works/pi-agent-core', () => ({
  Agent: MockAgent,
  estimateContextTokens: vi.fn(() => 0),
  estimateTokens: vi.fn(() => 0),
  shouldCompact: vi.fn(() => false),
}))
vi.mock('../../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: mocks.streamSimpleWithAiHttpLogging }))
vi.mock('../../../server/utils/logger.mjs', () => ({ logger: mocks.logger }))
vi.mock('../../../server/mcp/registry.mjs', () => ({
  createMcpToolDefinitions: vi.fn(async () => [{
    name: 'mcp__parent__visible',
    label: 'Visible MCP',
    description: 'Parent MCP tool',
    parameters: { type: 'object', properties: {} },
  }, {
    name: 'mcp__global__extra',
    label: 'Extra MCP',
    description: 'Not present in the parent session',
    parameters: { type: 'object', properties: {} },
  }]),
  isMcpToolName: vi.fn((name) => typeof name === 'string' && name.startsWith('mcp__')),
  subscribeMcpToolsetChanged: vi.fn(() => () => {}),
}))
vi.mock('../../../server/plugins/registry.mjs', () => ({
  callPluginTool: vi.fn(),
  createPluginToolDefinitions: vi.fn(async () => []),
  getEnabledPluginCommandSources: vi.fn(async () => []),
  getEnabledPluginSkillSources: vi.fn(async () => []),
  isPluginToolName: vi.fn(() => false),
}))

/** Register shared temp-dir, SQLite storage, and mock lifecycle hooks for subagent tests. */
export function setupSubagentTestEnvironment() {
  let tmpDir
  let previousDataDir
  let databaseModule

  beforeEach(async () => {
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-agent-manager-'))
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    vi.resetModules()
    databaseModule = await import('../../../server/sqlite/database.mjs')
    await databaseModule.initializeSqliteStorage()
    MockAgent.reset()
    for (const method of [mocks.logger.debug, mocks.logger.error, mocks.logger.info, mocks.logger.warn, mocks.logger.child]) method.mockReset()
    mocks.logger.child.mockImplementation(() => mocks.logger)
    mocks.streamSimpleWithAiHttpLogging.mockReset()
    mocks.streamSimpleWithAiHttpLogging.mockResolvedValue({})
  })

  afterEach(async () => {
    await databaseModule?.closeSqliteStorage().catch(() => {})
    vi.useRealTimers()
    MockAgent.reset()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  return {
    get tmpDir() {
      return tmpDir
    },
  }
}
