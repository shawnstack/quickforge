import { afterAll, afterEach, beforeAll, expect, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export class MockAgent {
  static onPrompt = null
  static onTurn = null

  constructor(options = {}) {
    this.state = {
      ...options.initialState,
      messages: [...(options.initialState?.messages || [])],
      pendingToolCalls: new Set(),
      isStreaming: false,
    }
    this.controller = new AbortController()
    this.signal = this.controller.signal
    this.idle = Promise.resolve()
    this.listeners = new Set()
    this.prompts = []
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async emit(event) {
    for (const listener of this.listeners) await listener(event)
  }

  async prompt(input) {
    this.prompts.push(input)
    MockAgent.onPrompt?.(this)
    this.controller = new AbortController()
    this.signal = this.controller.signal
    this.idle = new Promise((resolve) => { this.resolveIdle = resolve })
    this.state.isStreaming = true
    await this.emit({ type: 'agent_start' })
    this.state.messages.push(input)
    await this.emit({ type: 'message_end', message: input })
    await MockAgent.onTurn?.(this)
    const message = { role: 'assistant', content: [{ type: 'text', text: 'mock completion' }], timestamp: Date.now() }
    this.state.messages.push(message)
    await this.emit({ type: 'message_end', message })
    this.state.isStreaming = false
    await this.emit({ type: 'agent_end', messages: this.state.messages })
    this.resolveIdle()
  }

  abort() { this.controller.abort() }
  async waitForIdle() { await this.idle }
}

vi.mock('@earendil-works/pi-agent-core', () => ({
  Agent: MockAgent,
  estimateContextTokens: vi.fn(() => 0),
  estimateTokens: vi.fn(() => 0),
  shouldCompact: vi.fn(() => false),
}))
vi.mock('../../../server/ai-http-logger.mjs', () => ({
  streamSimpleWithAiHttpLogging: vi.fn(() => { throw new Error('Unexpected model request') }),
}))
vi.mock('../../../server/mcp/registry.mjs', () => ({
  createMcpToolDefinitions: vi.fn(async () => []),
  isMcpToolName: vi.fn(() => false),
  subscribeMcpToolsetChanged: vi.fn(() => () => {}),
}))
vi.mock('../../../server/plugins/registry.mjs', () => ({
  callPluginTool: vi.fn(),
  createPluginToolDefinitions: vi.fn(async () => []),
  getEnabledPluginCommandSources: vi.fn(async () => []),
  getEnabledPluginSkillSources: vi.fn(async () => []),
  isPluginToolName: vi.fn(() => false),
}))
vi.mock('../../../server/utils/logger.mjs', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  logger.child = () => logger
  return { logger }
})

export const model = {
  id: 'scheduled-test-model',
  provider: 'scheduled-test',
  api: 'openai-completions',
  baseUrl: 'http://model.invalid/v1',
  contextWindow: 32000,
  maxTokens: 1000,
}

export const PLAN = {
  action: 'plan',
  summary: 'Verify report',
  criteria: [{ description: 'Report verified', required: true }],
  scope: ['server/'],
}

const environment = ['QUICKFORGE_DATA_DIR', 'HOME', 'USERPROFILE']

export const harness = {
  manager: null,
  sessions: null,
  storage: null,
  database: null,
  runsRepoModule: null,
  scheduledRunsRepository: null,
  routes: null,
}

let nextTaskId = 0

/** Sets up an isolated SQLite/storage fixture and lifecycle hooks for scheduled command integration tests. */
export function setupScheduledTasksCommandsHarness() {
  let fixtureRoot
  const previousEnvironment = new Map()

  beforeAll(async () => {
    fixtureRoot = await mkdtemp(path.join(process.cwd(), '.tmp-scheduled-commands-'))
    for (const name of environment) previousEnvironment.set(name, process.env[name])
    process.env.QUICKFORGE_DATA_DIR = path.join(fixtureRoot, 'data')
    process.env.HOME = fixtureRoot
    process.env.USERPROFILE = fixtureRoot
    vi.spyOn(os, 'homedir').mockReturnValue(fixtureRoot)
    vi.resetModules()
    harness.scheduledRunsRepository = null
    harness.storage = await import('../../../server/storage.mjs')
    await harness.storage.ensureStorage()
    harness.database = await import('../../../server/sqlite/database.mjs')
    await harness.database.initializeSqliteStorage()
    harness.runsRepoModule = await import('../../../server/sqlite/scheduled-task-runs-repository.mjs')
    const { setDefaultWorkspaceRoot } = await import('../../../server/project-config.mjs')
    setDefaultWorkspaceRoot(path.join(fixtureRoot, 'data', 'workspace'))
    await harness.storage.atomicUpdate('custom-providers', () => ({
      'scheduled-test': { id: 'scheduled-test', models: [model] },
    }))
    await harness.storage.atomicUpdate('settings', () => ({ language: 'en', 'yolo-mode': true }))
    await mkdir(harness.storage.userCommandsDir, { recursive: true })
    await writeFile(path.join(harness.storage.userCommandsDir, 'scheduled-report.md'), `---
name: scheduled-report
description: Isolated report command
allow_edit: false
allow_commands: true
---
Report target: $ARGUMENTS
`, 'utf8')
    const skillDir = path.join(harness.storage.dataDir, 'skills', 'scheduled-skill')
    await mkdir(skillDir, { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), `---
name: scheduled-skill
description: Isolated scheduled skill
---
Summarize the requested report.
`, 'utf8')
    await harness.storage.atomicProjectConfigUpdate((config) => ({ ...config, globalSkills: ['scheduled-skill'] }))
    harness.manager = await import('../../../server/agent-manager.mjs')
    harness.sessions = (await import('../../../server/agent-session-store.mjs')).agentSessions
    harness.routes = await import('../../../server/routes/scheduled-tasks.mjs')
  }, 20000)

  afterEach(async () => {
    MockAgent.onPrompt = null
    MockAgent.onTurn = null
    for (const session of harness.sessions?.values() || []) {
      await session.activePromptPromise
      await harness.manager.destroyAgent(session.sessionId)
    }
  })

  afterAll(async () => {
    try {
      const runner = await import('../../../server/scheduled-task-runner.mjs')
      runner.stopScheduledTaskRunner()
      await harness.database?.closeSqliteStorage()
    } finally {
      harness.scheduledRunsRepository = null
      vi.restoreAllMocks()
      for (const [name, value] of previousEnvironment) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true })
    }
  })

  return harness
}

export async function createTask(instruction, options = {}) {
  const taskId = `command-${++nextTaskId}`
  const now = new Date().toISOString()
  await harness.storage.atomicUpdate('scheduled-tasks', (tasks) => ({
    ...tasks,
    [taskId]: {
      id: taskId,
      title: 'Command integration',
      instruction,
      model,
      scheduleType: 'once',
      executeAt: now,
      nextRunAt: now,
      status: 'enabled',
      createdAt: now,
      updatedAt: now,
      runs: [],
      ...options,
    },
  }))
  return taskId
}

export async function start(instruction, options = {}) {
  const taskId = await createTask(instruction, options)
  const response = {
    writeHead(status) { this.status = status },
    end(body) { this.body = JSON.parse(body) },
  }
  await harness.routes.handleScheduledTasksApi({ method: 'POST' }, response, new URL(`http://localhost/api/scheduled-tasks/${taskId}/run`))
  expect(response.status).toBe(200)
  return taskId
}

export async function finish(taskId) {
  let run
  await vi.waitFor(async () => {
    run = runsFor(taskId)[0]
    expect(run?.status).not.toBe('running')
  }, { timeout: 10000 })
  const session = harness.sessions.get(run.sessionId)
  expect(session).toBeDefined()
  await session.activePromptPromise
  expect(harness.manager.getSessionEventBus(run.sessionId).listenerCount('agent_event')).toBe(0)
  return { run, session }
}

export async function execute(instruction) {
  return finish(await start(instruction))
}

export function captureCommand() {
  let command
  MockAgent.onPrompt = (agent) => {
    const session = [...harness.sessions.values()].find((value) => value.agent === agent)
    command = {
      name: session.activeCommandName,
      permissions: session.activeCommandPermissions,
      prompt: session.activeCommandPrompt,
    }
  }
  return () => command
}

export function sessionFor(agent) {
  return [...harness.sessions.values()].find((session) => session.agent === agent)
}

export async function report(agent, args) {
  return agent.state.tools.find((tool) => tool.name === 'goal_report').execute(`report-${agent.prompts.length}`, args)
}

export async function completeGoal(agent) {
  await agent.emit({ type: 'tool_execution_end', toolCallId: 'verify-report', toolName: 'read_file', isError: false, result: { content: [{ type: 'text', text: 'verified' }] } })
  await report(agent, {
    action: 'complete',
    summary: 'done',
    evidence: [{ id: 'e1', description: 'verified report', toolCallId: 'verify-report' }],
    criterionUpdates: [{ id: 'c1', status: 'passed', evidenceIds: ['e1'] }],
  })
}

export async function taskState(taskId) {
  const task = (await harness.storage.readStore('scheduled-tasks'))[taskId]
  if (!task) return task
  return { ...task, runs: runsFor(taskId) }
}

/** Waits for JSON metadata currentRunIds to clear, which can land a tick after SQLite run status settles. */
export async function expectCurrentRunIdsCleared(taskId) {
  await vi.waitFor(async () => {
    expect((await taskState(taskId)).currentRunIds).toEqual([])
  }, { timeout: 5000 })
}

export function runsFor(taskId) {
  harness.scheduledRunsRepository ??= harness.runsRepoModule.createScheduledTaskRunsRepository()
  return harness.scheduledRunsRepository.list({ taskId, page: 1, pageSize: 100 }).runs
}

export async function goalSession(taskId, status) {
  let session
  await vi.waitFor(async () => {
    const task = await taskState(taskId)
    session = harness.sessions.get(task.lastSessionId)
    expect(session?.goal?.status).toBe(status)
    expect(session.goalRunSettling).toBeFalsy()
    expect(session.activePromptPromise).toBeFalsy()
  }, { timeout: 10000 })
  return session
}

export function gate() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}
