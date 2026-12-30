import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentSessions } from '../../server/agent-session-store.mjs'
import { streamSimpleWithAiHttpLogging as stream } from '../../server/ai-http-logger.mjs'
import {
  REFLECTION_DEEP_TIMEOUT_MS,
  REFLECTION_FIRST_EVENT_TIMEOUT_MS,
  REFLECTION_LIGHT_TIMEOUT_MS,
  REFLECTION_MAX_RETRIES,
  analyzeReflection,
  createReflectionToolGuard,
  parseReflectionOutput,
} from '../../server/bot-reflection-analyzer.mjs'
import { resolveImplicitModelPreference as implicit, resolveModelBinding as bind } from '../../server/model-catalog.mjs'
import { readSessionStateRecord as readSession } from '../../server/session-state-service.mjs'
import { readStore } from '../../server/storage.mjs'

vi.mock('../../server/agent-session-store.mjs', () => ({ agentSessions: new Map() }))
vi.mock('../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: vi.fn() }))
vi.mock('../../server/model-catalog.mjs', () => ({ resolveModelBinding: vi.fn(), resolveImplicitModelPreference: vi.fn() }))
vi.mock('../../server/session-state-service.mjs', () => ({ readSessionStateRecord: vi.fn(), readSessionStateTail: vi.fn() }))
vi.mock('../../server/storage.mjs', async importOriginal => ({ ...await importOriginal(), readStore: vi.fn() }))

let tempDir
let workspace
let bot
const source = {
  memory: '# 记忆\n- 重复项\n- 重复项\n',
  heartbeat: '巡检模板\n',
  worklog: '最近任务\n',
  limited: [],
  heartbeatState: { lastWakeAt: null, consecutiveFailures: 0, lastError: null },
  messages: [{ role: 'user', timestamp: '2026-12-29T00:00:00.000Z', text: '清理重复记录' }],
  scripts: [{ path: 'scripts/task.py' }],
}
const report = {
  summary: '已完成记忆与脚本整理',
  findings: {
    memory: '已合并重复项并精简结构',
    heartbeat: '心跳模板正常 -> 无需大改',
    scripts: '检查了 scripts/task.py，运行正常',
    tasks: '暂无阻塞',
    lessons: '用户反馈的规则必须落地验证',
  },
  memorySuggestion: null,
}

function makeFakeStream(assistantMessage) {
  return {
    async *[Symbol.asyncIterator]() {
      yield { type: 'start', partial: assistantMessage }
      yield { type: 'done', reason: assistantMessage.stopReason || 'stop', message: assistantMessage }
    },
    result: async () => assistantMessage,
  }
}

function assistantText(value, extra = {}) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return makeFakeStream({
    role: 'assistant',
    stopReason: 'stop',
    content: [{ type: 'text', text }],
    timestamp: Date.now(),
    ...extra,
  })
}

function assistantToolCalls(calls) {
  return makeFakeStream({
    role: 'assistant',
    stopReason: 'toolUse',
    content: calls.map((call, idx) => ({
      type: 'toolCall',
      id: `tc-${idx + 1}`,
      name: call.name,
      arguments: call.arguments,
    })),
    timestamp: Date.now(),
  })
}

beforeEach(async () => {
  vi.resetAllMocks()
  tempDir = await fs.mkdtemp(path.resolve('.reflection-analyzer-test-'))
  workspace = path.join(tempDir, 'bot')
  await fs.mkdir(path.join(workspace, '.bot'), { recursive: true })
  await fs.mkdir(path.join(workspace, 'scripts'), { recursive: true })
  await fs.writeFile(path.join(workspace, 'MEMORY.md'), source.memory)
  await fs.writeFile(path.join(workspace, '.bot', 'heartbeat.md'), source.heartbeat)
  await fs.writeFile(path.join(workspace, 'scripts', 'task.py'), 'print("ok")\n')
  bot = { id: 'one', name: 'Helper', sessionId: 'bot-one-live', modelRef: { modelId: 'default' }, workspacePath: workspace, reflection: { mode: 'safe' } }

  bind.mockImplementation(async input => ({
    model: { id: input.modelRef?.modelId ?? input.model.id, provider: 'mock', reasoning: true },
  }))
  implicit.mockResolvedValue({ id: 'global', provider: 'mock', reasoning: false })
  readStore.mockImplementation(async name => name === 'settings' ? { 'active-model': 'preferred' } : {})
  stream.mockImplementation(() => assistantText(report))
})

afterEach(async () => {
  agentSessions.clear()
  vi.restoreAllMocks()
  await fs.rm(tempDir, { recursive: true, force: true })
})

describe('analyzeReflection (subagent)', () => {
  it('runs a real tool-using subagent that reads and edits workspace files directly with resilient retries and reasoning control', async () => {
    const session = Object.freeze({ modelRef: { modelId: 'current' }, messages: ['hidden'] })
    agentSessions.set(bot.sessionId, session)
    const progressEvents = []

    stream
      .mockImplementationOnce(() => assistantToolCalls([
        { name: 'read_file', arguments: { path: 'MEMORY.md' } },
        { name: 'edit_file', arguments: { path: 'MEMORY.md', oldText: '- 重复项\n- 重复项\n', newText: '- 重复项\n' } },
        { name: 'write_file', arguments: { path: '.bot/heartbeat.md', content: '优化后的巡检模板\n' } },
      ]))
      .mockImplementationOnce(() => assistantText(report))

    const result = await analyzeReflection(bot, source, {
      depth: 'light',
      mode: 'safe',
      previous: '昨天总结',
      onProgress: (info) => progressEvents.push(info),
    })

    expect(result.summary).toBe(report.summary)
    expect(result.findings.heartbeat).toContain('->')
    expect(result.findings.lessons).toContain('必须')
    expect(result.toolCalls).toBe(3)
    expect(result.writeCalls).toBe(2)
    expect(progressEvents.some((item) => item.stage === 'organize')).toBe(true)

    expect(await fs.readFile(path.join(workspace, 'MEMORY.md'), 'utf8')).toBe('# 记忆\n- 重复项\n')
    expect(await fs.readFile(path.join(workspace, '.bot', 'heartbeat.md'), 'utf8')).toBe('优化后的巡检模板\n')

    const [model, context, options] = stream.mock.calls[0]
    expect(model.id).toBe('current')
    expect(context.tools.map((tool) => tool.name)).toEqual(['read_file', 'grep_files', 'write_file', 'edit_file', 'run_command'])
    expect(options.maxRetries).toBe(REFLECTION_MAX_RETRIES)
    expect(options.reasoning).toBe('low')
    expect(options.firstEventTimeoutMs).toBeLessThanOrEqual(REFLECTION_FIRST_EVENT_TIMEOUT_MS)
    expect(options.totalTimeoutMs).toBeLessThanOrEqual(REFLECTION_LIGHT_TIMEOUT_MS)
    expect(options.metadata).toEqual({ quickforgePurpose: 'bot-reflection' })
  })

  it('exposes only read-only tools in review mode and uses medium reasoning for deep review', async () => {
    readSession.mockReturnValue({ state: { model: { id: 'stored', reasoning: true } } })
    const result = await analyzeReflection(bot, source, { depth: 'deep', mode: 'review' })
    expect(result.summary).toBe(report.summary)

    const [model, context, options] = stream.mock.calls[0]
    expect(model.id).toBe('stored')
    expect(context.tools.map((tool) => tool.name)).toEqual(['read_file', 'grep_files'])
    expect(options.reasoning).toBe('medium')
    expect(options.totalTimeoutMs).toBeLessThanOrEqual(REFLECTION_DEEP_TIMEOUT_MS)
  })

  it('enforces tool allowlist, budget, and abort signal in createReflectionToolGuard', async () => {
    const controller = new AbortController()
    const readonlyGuard = createReflectionToolGuard({ allowWrite: false, maxToolCalls: 1, signal: controller.signal })
    expect(await readonlyGuard.beforeToolCall({ toolCall: { name: 'write_file' } })).toMatchObject({ block: true })
    expect(await readonlyGuard.beforeToolCall({ toolCall: { name: 'run_command' } })).toMatchObject({ block: true })
    expect(await readonlyGuard.beforeToolCall({ toolCall: { name: 'read_file' } })).toBeUndefined()
    expect(await readonlyGuard.beforeToolCall({ toolCall: { name: 'grep_files' } })).toMatchObject({ block: true })
    controller.abort()
    expect(await readonlyGuard.beforeToolCall({ toolCall: { name: 'read_file' } })).toMatchObject({ block: true })
  })

  it('falls back to bot config and implicit default model when stored binding fails', async () => {
    readSession.mockReturnValue({ state: { modelRef: { modelId: 'deleted' } } })
    bind.mockRejectedValueOnce(new Error('gone'))
    await analyzeReflection(bot, source, { depth: 'light' })
    expect(stream.mock.calls[0][0].id).toBe('default')

    bind.mockRejectedValue(new Error('gone'))
    await analyzeReflection(bot, source, { depth: 'light' })
    expect(stream.mock.calls[1][0].id).toBe('global')
    expect(implicit).toHaveBeenCalledWith('preferred', expect.objectContaining({ botId: bot.id }))
  })

  it('parses fenced JSON, tolerates arrows/normal words, redacts secrets, and falls back to plain prose without failing 502', () => {
    const fenced = parseReflectionOutput('以下是整理结果：\n```json\n' + JSON.stringify(report) + '\n```')
    expect(fenced.summary).toBe(report.summary)
    expect(fenced.findings.heartbeat).toContain('->')

    const prose = parseReflectionOutput('已完成整理：删掉了 2 个重复脚本并精简了 MEMORY.md。')
    expect(prose.summary).toContain('已完成整理')
    expect(prose.findings.lessons).toContain('重复脚本')

    const redacted = parseReflectionOutput(JSON.stringify({
      ...report,
      findings: { ...report.findings, lessons: '泄露了 Authorization: Bearer secret-token-12345' },
    }))
    expect(redacted.findings.lessons).not.toContain('secret-token-12345')

    expect(() => parseReflectionOutput('')).toThrow('自省代理未返回有效结果')
  })

  it('surfaces structured model call failures when the assistant terminates with stopReason=error', async () => {
    stream.mockImplementationOnce(() => makeFakeStream({
      role: 'assistant',
      stopReason: 'error',
      errorMessage: 'upstream 502 bad gateway',
      content: [],
      timestamp: Date.now(),
    }))
    await expect(analyzeReflection(bot, source, { depth: 'light' }))
      .rejects.toMatchObject({ reflectionStage: 'model_call' })
  })

  it('honors pre-aborted cancellation before resolving models', async () => {
    await expect(analyzeReflection(bot, source, { depth: 'light', signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(bind).not.toHaveBeenCalled()
  })
})
