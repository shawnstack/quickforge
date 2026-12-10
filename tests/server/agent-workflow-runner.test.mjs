import { describe, expect, it, vi } from 'vitest'
import {
  echoAgent,
  readResultJson,
  runWorkflowScript,
} from './helpers/agent-workflow-runner-test-helpers.mjs'

describe('run_workflow worker orchestration', () => {
  it('runs phases, logs and named agents and returns the script result', async () => {
    const runAgent = echoAgent()
    const updates = []
    const result = await runWorkflowScript([
      'phase("Research")',
      'log("starting research")',
      'const a = await agent("alpha", { label: "Alpha", context: "repo map", expectedOutput: "short answer" })',
      'const b = await agent("beta", { label: "Beta", profile: "explore" })',
      'return { a, b }',
    ].join('\n'), {
      runAgent,
      onUpdate: (update) => updates.push(update.details),
    })

    expect(result.details).toMatchObject({
      workflow: true,
      status: 'done',
      agentCount: 2,
      failedAgentCount: 0,
    })
    expect(result.details.agents.map((agent) => agent.label)).toEqual(['Alpha', 'Beta'])
    expect(result.details.agents[0]).toMatchObject({ context: 'repo map', expectedOutput: 'short answer' })
    expect(result.details.agents.every((agent) => agent.status === 'done')).toBe(true)
    expect(result.details.phases.map((phase) => phase.title)).toEqual(['Research'])
    expect(result.details.logs.some((log) => log.message === 'starting research')).toBe(true)
    expect(await readResultJson(result)).toEqual({ a: 'echo:alpha', b: 'echo:beta' })
    expect(runAgent).toHaveBeenCalledTimes(2)
    expect(runAgent.mock.calls[1][2]).toMatchObject({ profile: 'explore', label: 'Beta' })
    expect(result.details.resultPreview).toContain('echo:alpha')
    expect(updates.some((details) => details.status === 'running')).toBe(true)
  })

  it('respects the concurrency limit while parallel() keeps result order', async () => {
    let active = 0
    let maximum = 0
    const runAgent = vi.fn(async () => {
      active += 1
      maximum = Math.max(maximum, active)
      await new Promise((resolve) => setTimeout(resolve, 30))
      active -= 1
      return { content: 'ok' }
    })

    const result = await runWorkflowScript([
      'const out = await parallel([',
      '  () => agent("a"),',
      '  () => agent("b"),',
      '  () => agent("c"),',
      '  () => agent("d"),',
      '])',
      'return out',
    ].join('\n'), { runAgent, options: { concurrency: 2, maxAgents: 8 }, session: { accessMode: 'full-access' } })

    expect(maximum).toBe(2)
    expect(await readResultJson(result)).toEqual(['ok', 'ok', 'ok', 'ok'])
    expect(result.details.agentCount).toBe(4)
    expect(result.details.concurrency).toBe(2)
  })

  it('serializes agents in default access mode so tool approvals stay visible', async () => {
    let active = 0
    let maximum = 0
    const runAgent = vi.fn(async () => {
      active += 1
      maximum = Math.max(maximum, active)
      await new Promise((resolve) => setTimeout(resolve, 20))
      active -= 1
      return { content: 'ok' }
    })

    const result = await runWorkflowScript(
      'const out = await parallel([() => agent("a"), () => agent("b")]); return out',
      { runAgent, options: { concurrency: 4 } },
    )

    expect(maximum).toBe(1)
    expect(result.details.concurrency).toBe(1)
    expect(await readResultJson(result)).toEqual(['ok', 'ok'])
  })

  it('runs tool() steps alongside agents and records them in details', async () => {
    const runAgent = echoAgent()
    const runTool = vi.fn(async (_session, _toolset, _toolCallId, request) => ({ content: `tool:${request.name}:${request.args.path}` }))
    const result = await runWorkflowScript([
      'phase("Inspect")',
      'const content = await tool("read_file", { path: "a.ts" }, { label: "read a" })',
      'const answer = await agent("after tool")',
      'return { content, answer }',
    ].join('\n'), { runAgent, runTool })

    expect(result.details).toMatchObject({ status: 'done', agentCount: 1, toolCount: 1, failedToolCount: 0 })
    expect(result.details.tools[0]).toMatchObject({
      name: 'read_file',
      label: 'read a',
      phase: 'Inspect',
      status: 'done',
      args: { path: 'a.ts' },
      resultPreview: 'tool:read_file:a.ts',
    })
    expect(result.details.agents[0]).toMatchObject({ label: 'general #1', phase: 'Inspect', status: 'done' })
    expect(result.details.tools[0].seq).toBeLessThan(result.details.agents[0].seq)
    expect(await readResultJson(result)).toEqual({ content: 'tool:read_file:a.ts', answer: 'echo:after tool' })
  })

  it('resolves a failed tool() to null and records the error without failing the workflow', async () => {
    const runTool = vi.fn(async () => { throw new Error('tool blocked') })
    const result = await runWorkflowScript(
      'const content = await tool("write_file", { path: "x.txt" }, { label: "write x" }); return { content }',
      { runTool },
    )

    expect(result.details.status).toBe('done')
    expect(result.details.tools[0]).toMatchObject({ name: 'write_file', status: 'error', error: 'tool blocked' })
    expect(result.details.failedToolCount).toBe(1)
    expect(result.details.logs.some((log) => log.level === 'error' && log.message.includes('tool blocked'))).toBe(true)
    expect(await readResultJson(result)).toEqual({ content: null })
  })

  it('streams tool partial output into the running details', async () => {
    const runTool = vi.fn(async (_session, _toolset, _toolCallId, _request, _signal, onUpdate) => {
      onUpdate?.({ content: [{ type: 'text', text: 'partial output' }], details: {} })
      await new Promise((resolve) => setTimeout(resolve, 250))
      return { content: 'final output' }
    })
    const updates = []
    const result = await runWorkflowScript(
      'const out = await tool("run_command", { command: "echo hello" }); return out',
      { runTool, onUpdate: (update) => updates.push(update.details) },
    )

    expect(updates.some((details) => details.tools?.[0]?.resultPreview === 'partial output')).toBe(true)
    expect(result.details.tools[0].resultPreview).toBe('final output')
    expect(await readResultJson(result)).toBe('final output')
  })

  it('caps tool() calls at maxTools and logs the skipped request', async () => {
    const runTool = vi.fn(async () => ({ content: 'ok' }))
    const result = await runWorkflowScript([
      'const a = await tool("read_file", { path: "a" })',
      'const b = await tool("read_file", { path: "b" })',
      'return { a, b }',
    ].join('\n'), { runTool, options: { maxTools: 1 } })

    expect(runTool).toHaveBeenCalledTimes(1)
    expect(result.details.toolCount).toBe(1)
    expect(result.details.logs.some((log) => log.message.includes('Tool budget exhausted'))).toBe(true)
    expect(await readResultJson(result)).toEqual({ a: 'ok', b: null })
  })

  it('serializes tools and agents together in default access mode', async () => {
    let active = 0
    let maximum = 0
    const step = async (content) => {
      active += 1
      maximum = Math.max(maximum, active)
      await new Promise((resolve) => setTimeout(resolve, 20))
      active -= 1
      return { content }
    }
    const runAgent = vi.fn(async () => step('agent'))
    const runTool = vi.fn(async () => step('tool'))

    const result = await runWorkflowScript(
      'const out = await parallel([() => agent("a"), () => tool("read_file", { path: "a" })]); return out',
      { runAgent, runTool, options: { concurrency: 4 } },
    )

    expect(maximum).toBe(1)
    expect(result.details).toMatchObject({ concurrency: 1, agentCount: 1, toolCount: 1 })
    expect(await readResultJson(result)).toEqual(['agent', 'tool'])
  })

  it('drops failing pipeline items to null without a barrier between items', async () => {
    const result = await runWorkflowScript([
      'const out = await pipeline([1, 2, 3],',
      '  (value) => value + 1,',
      '  (previous, item) => { if (item === 2) throw new Error("skip"); return previous * 10 })',
      'return out',
    ].join('\n'), {})

    expect(await readResultJson(result)).toEqual([20, null, 40])
  })

  it('resolves a failed agent() to null and records the error without failing the workflow', async () => {
    const runAgent = vi.fn(async (_session, _toolCallId, params) => {
      if (params.prompt === 'bad') throw new Error('agent exploded')
      return { content: 'fine' }
    })
    const result = await runWorkflowScript([
      'const ok = await agent("good", { label: "Good" })',
      'const bad = await agent("bad", { label: "Bad" })',
      'return { ok, bad }',
    ].join('\n'), { runAgent })

    expect(result.details.status).toBe('done')
    expect(result.details.agents.map((agent) => agent.status)).toEqual(['done', 'error'])
    expect(result.details.agents[1].error).toContain('agent exploded')
    expect(result.details.failedAgentCount).toBe(1)
    expect(result.details.logs.some((log) => log.level === 'error' && log.message.includes('agent exploded'))).toBe(true)
    expect(await readResultJson(result)).toEqual({ ok: 'fine', bad: null })
  })

  it('caps agent() calls at maxAgents and logs the skipped request', async () => {
    const runAgent = echoAgent()
    const result = await runWorkflowScript([
      'const a = await agent("a")',
      'const b = await agent("b")',
      'return { a, b }',
    ].join('\n'), { runAgent, options: { maxAgents: 1 } })

    expect(runAgent).toHaveBeenCalledTimes(1)
    expect(result.details.agentCount).toBe(1)
    expect(result.details.logs.some((log) => log.message.includes('budget exhausted'))).toBe(true)
    expect(await readResultJson(result)).toEqual({ a: 'echo:a', b: null })
  })
})
