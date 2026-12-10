import { describe, expect, it, vi } from 'vitest'
import {
  readResultJson,
  runWorkflowScript,
} from './helpers/agent-workflow-runner-test-helpers.mjs'

describe('run_workflow traces and payloads', () => {
  it('captures a bounded subagent trace for the run detail panel', async () => {
    const runAgent = vi.fn(async () => ({
      content: 'done',
      details: {
        subagent: 'explore',
        label: 'Explore',
        messages: [
          { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'working' }, { type: 'toolCall', id: 'call-1', name: 'read_file', arguments: { path: 'a.ts' } }] },
          { role: 'toolResult', timestamp: 2, toolCallId: 'call-1', toolName: 'read_file', content: [{ type: 'text', text: 'file body' }] },
        ],
        tools: [{ name: 'read_file', label: 'Read file', description: 'Read a file' }],
        allowedTools: ['read_file'],
        pendingToolCalls: [],
        toolCalls: 1,
        model: { provider: 'test', id: 'model' },
        thinkingLevel: 'off',
        durationMs: 500,
      },
    }))
    const result = await runWorkflowScript(
      'const out = await agent("inspect", { label: "Trace" }); return out',
      { runAgent },
    )

    expect(result.details.agents[0].subagentRun).toMatchObject({
      subagent: 'explore',
      label: 'Explore',
      toolCalls: 1,
      allowedTools: ['read_file'],
      thinkingLevel: 'off',
    })
    expect(result.details.agents[0].subagentRun.messages).toHaveLength(2)
    expect(result.details.agents[0].subagentRun.tools).toEqual([
      { name: 'read_file', label: 'Read file', description: 'Read a file' },
    ])
  })

  it('captures terminal subagent details when an agent fails', async () => {
    const runAgent = vi.fn(async () => {
      const error = new Error('agent failed')
      error.quickforgeSubagentDetails = {
        subagent: 'general',
        label: 'General',
        messages: [{ role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'started' }] }],
        toolCalls: 1,
      }
      throw error
    })
    const result = await runWorkflowScript(
      'const out = await agent("fail", { label: "Failed" }); return out',
      { runAgent },
    )

    expect(result.details.agents[0]).toMatchObject({ status: 'error', label: 'Failed' })
    expect(result.details.agents[0].subagentRun).toMatchObject({ subagent: 'general', toolCalls: 1 })
    expect(result.details.agents[0].subagentRun.messages).toHaveLength(1)
  })

  it('keeps the untouched subagent trace with tool details while the agent is running', async () => {
    const longText = 'x'.repeat(5000)
    const runAgent = vi.fn(async (_session, _toolCallId, _params, _signal, onUpdate) => {
      onUpdate?.({
        details: {
          subagent: 'explore',
          toolCalls: 1,
          allowedTools: ['read_file'],
          pendingToolCalls: ['call-1'],
          model: { mode: 'inherit', provider: 'test', id: 'model' },
          thinkingLevel: 'low',
          messages: [
            { role: 'assistant', timestamp: 1, stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'call-1', name: 'read_file', arguments: { path: 'a.ts' } }] },
            { role: 'toolResult', timestamp: 2, toolCallId: 'call-1', toolName: 'read_file', isError: false, content: [{ type: 'text', text: longText }], details: { durationMs: 12, diff: { path: 'a.ts', text: longText } } },
          ],
          tools: [{ name: 'read_file', label: 'Read file', description: 'y'.repeat(500) }],
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 250))
      return { content: 'done', details: { toolCalls: 1, messages: [], tools: [] } }
    })
    let run
    const result = await runWorkflowScript('return await agent("inspect", { profile: "explore" })', {
      runAgent,
      onUpdate: (update) => {
        const snapshot = update.details?.agents?.[0]?.subagentRun
        if (snapshot?.pendingToolCalls?.length) run = snapshot
      },
    })
    expect(result.details.agents[0].status).toBe('done')
    expect(run).toBeTruthy()
    expect(run.pendingToolCalls).toEqual(['call-1'])
    expect(run.messages[1].details.durationMs).toBe(12)
    expect(run.messages[1].details.diff.path).toBe('a.ts')
    expect(run.messages[1].content[0].text).toBe(longText)
    expect(run.messages[1].details.diff.text).toBe(longText)
    expect(run.tools[0].description).toBe('y'.repeat(500))
    expect(run.messages.some((message) => message.content?.some?.((block) => block.type === 'toolCall'))).toBe(true)
  })

  it('keeps a normal tool call in the finished Inspector trace', async () => {
    const toolOutput = 'y'.repeat(20_000)
    const messages = [
      { role: 'assistant', timestamp: 1, stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'call-1', name: 'run_command', arguments: { command: 'node -e "console.log(1)"', description: 'z'.repeat(3000) } }] },
      { role: 'toolResult', timestamp: 2, toolCallId: 'call-1', toolName: 'run_command', isError: false, content: [{ type: 'text', text: toolOutput }], details: { durationMs: 40, stdout: toolOutput } },
      { role: 'assistant', timestamp: 3, stopReason: 'stop', content: [{ type: 'text', text: 'MULTI_A_OK' }] },
    ]
    const runAgent = vi.fn(async () => ({
      content: 'MULTI_A_OK',
      details: {
        subagent: 'explore',
        toolCalls: 1,
        allowedTools: ['run_command', 'read_file', 'grep_files'],
        pendingToolCalls: [],
        model: { mode: 'inherit', provider: 'test', id: 'model', name: 'Test model' },
        thinkingLevel: 'low',
        messages,
        tools: [{ name: 'run_command', label: 'Run command', description: 'Run a shell command' }],
      },
    }))
    const result = await runWorkflowScript('return await agent("inspect", { profile: "explore", label: "tool-a" })', { runAgent })
    const run = result.details.agents[0].subagentRun

    expect(result.details.agents[0].subagentRunDeferred).toBeUndefined()
    expect(run.messages.map((message) => message.role)).toEqual(['assistant', 'toolResult', 'assistant'])
    expect(run.messages[0].content[0]).toMatchObject({ type: 'toolCall', id: 'call-1', name: 'run_command' })
    expect(run.messages[1].toolCallId).toBe('call-1')
    expect(run.messages[1].details.durationMs).toBe(40)
    expect(run.messages[1].content[0].text).toBe(toolOutput)
    expect(run.messages[2].content[0].text).toBe('MULTI_A_OK')
  })

  it('carries the full terminal trace instead of a tail window', async () => {
    const messages = Array.from({ length: 300 }, (_, index) => ({
      role: 'assistant',
      timestamp: index + 1,
      content: [{ type: 'text', text: `step ${index}` }],
    }))
    const runAgent = vi.fn(async () => ({
      content: 'done',
      details: { subagent: 'explore', toolCalls: 0, messages, tools: [] },
    }))
    const result = await runWorkflowScript('return await agent("inspect", { profile: "explore" })', { runAgent })

    expect(result.details.agents[0].subagentRun.messages).toHaveLength(300)
  })

  it('keeps every tool call pair in the full terminal trace', async () => {
    const messages = [
      { role: 'assistant', timestamp: 0, content: [{ type: 'toolCall', id: 'boundary', name: 'read_file', arguments: { path: 'a.ts' } }] },
      ...Array.from({ length: 199 }, (_, index) => ({
        role: 'assistant',
        timestamp: index + 1,
        content: [{ type: 'text', text: `fill ${index}` }],
      })),
      { role: 'toolResult', timestamp: 200, toolCallId: 'boundary', toolName: 'read_file', content: [{ type: 'text', text: 'result' }] },
      ...Array.from({ length: 10 }, (_, index) => ({
        role: 'assistant',
        timestamp: 201 + index,
        content: [{ type: 'text', text: `tail ${index}` }],
      })),
    ]
    const runAgent = vi.fn(async () => ({
      content: 'done',
      details: { subagent: 'explore', toolCalls: 1, messages, tools: [] },
    }))
    const result = await runWorkflowScript('return await agent("inspect")', { runAgent })
    const run = result.details.agents[0].subagentRun

    expect(run.messages).toHaveLength(messages.length)
    expect(run.messages.some((message) => message.role === 'assistant'
      && message.content?.some?.((block) => block.type === 'toolCall' && block.id === 'boundary'))).toBe(true)
    expect(run.messages.some((message) => message.role === 'toolResult' && message.toolCallId === 'boundary')).toBe(true)
  })

  it('keeps every agent trace in full on the terminal frame', async () => {
    const bigMessages = (tag) => Array.from({ length: 120 }, (_, index) => ({
      role: 'assistant',
      timestamp: index + 1,
      content: [{ type: 'text', text: `${tag}-${index}-${'x'.repeat(2500)}` }],
    }))
    let call = 0
    const runAgent = vi.fn(async (_session, _toolCallId, params) => {
      call += 1
      return {
        content: `done-${params.prompt}`,
        details: { subagent: 'explore', toolCalls: 0, messages: bigMessages(`a${call}`), tools: [] },
      }
    })
    const result = await runWorkflowScript([
      'const a = await agent("one")',
      'const b = await agent("two")',
      'const c = await agent("three")',
      'return [a, b, c]',
    ].join('\n'), { runAgent })

    expect(result.details.detailsTruncated).toBeUndefined()
    const agents = result.details.agents
    expect(agents).toHaveLength(3)
    for (const agent of agents) {
      expect(agent.subagentRun.messages).toHaveLength(120)
      expect(agent.subagentRunDeferred).toBeUndefined()
    }
  })

  it('defers settled agent traces on running frames only', async () => {
    const trace = (tag) => Array.from({ length: 5 }, (_, index) => ({
      role: 'assistant',
      timestamp: index + 1,
      content: [{ type: 'text', text: `${tag}-${index}` }],
    }))
    let resolveSecond
    const secondDone = new Promise((resolve) => { resolveSecond = resolve })
    const runAgent = vi.fn(async (_session, _toolCallId, params) => {
      if (params.prompt === 'slow') {
        await secondDone
        return { content: 'slow done', details: { subagent: 'general', toolCalls: 0, messages: trace('slow'), tools: [] } }
      }
      return { content: 'fast done', details: { subagent: 'general', toolCalls: 0, messages: trace('fast'), tools: [] } }
    })
    const frames = []
    const promise = runWorkflowScript([
      'const slow = agent("slow", { label: "Slow" })',
      'const fast = await agent("fast", { label: "Fast" })',
      'const slowResult = await slow',
      'return [fast, slowResult]',
    ].join('\n'), {
      runAgent,
      options: { concurrency: 2 },
      onUpdate: (update) => frames.push(update.details),
    })
    await new Promise((resolve) => setTimeout(resolve, 60))
    resolveSecond()
    const result = await promise

    const withFastSettled = frames.find((details) => details.status === 'running'
      && details.agents.some((agent) => agent.status === 'done' && agent.subagentRunDeferred === true))
    expect(withFastSettled).toBeTruthy()
    const settledAgent = withFastSettled.agents.find((agent) => agent.status === 'done')
    expect(settledAgent?.subagentRunDeferred).toBe(true)
    expect(settledAgent?.subagentRun).toBeUndefined()
    const runningAgent = withFastSettled.agents.find((agent) => agent.status === 'running')
    expect(runningAgent?.subagentRunDeferred).toBeUndefined()
    for (const agent of result.details.agents) {
      expect(agent.subagentRun.messages).toHaveLength(5)
      expect(agent.subagentRunDeferred).toBeUndefined()
    }
  })

  it('keeps every log entry a script writes', async () => {
    const result = await runWorkflowScript([
      'for (let index = 0; index < 150; index += 1) log("x".repeat(900))',
      'return 1',
    ].join('\n'), {})

    expect(result.details.detailsTruncated).toBeUndefined()
    expect(result.details.logs).toHaveLength(150)
  })

  it('retains long log text instead of trimming it to a log budget', async () => {
    const result = await runWorkflowScript([
      'for (let index = 0; index < 60; index += 1) log("y".repeat(2000))',
      'return 1',
    ].join('\n'), {})

    expect(result.details.logs.length).toBe(60)
    expect(result.details.logs.reduce((sum, log) => sum + log.message.length, 0)).toBeGreaterThan(50_000)
  })

  it('returns an oversized script result verbatim instead of truncating it', async () => {
    const result = await runWorkflowScript('return { payload: "z".repeat(120000) }', {})
    const payload = 'z'.repeat(120_000)

    expect(result.content).toContain(`"payload": "${payload}"`)
    expect(result.details.resultPreview).toContain(payload)
    expect(result.details.resultTruncated).toBeUndefined()
    expect(await readResultJson(result)).toEqual({ payload })
  })

  it('retains long agent results, prompts and tool arguments without a preview budget', async () => {
    const longResult = 'r'.repeat(6000)
    const runAgent = vi.fn(async () => ({ content: longResult }))
    const runTool = vi.fn(async () => ({ content: longResult }))
    const result = await runWorkflowScript([
      'const a = await agent("p".repeat(6000))',
      'const t = await tool("run_command", { command: "node -e \\"console.log(1)\\"", description: "d".repeat(9000) })',
      'return [a, t]',
    ].join('\n'), { runAgent, runTool })
    const longPrompt = 'p'.repeat(6000)
    const longArgs = { command: 'node -e "console.log(1)"', description: 'd'.repeat(9000) }

    const [agentRecord] = result.details.agents
    expect(agentRecord.promptPreview).toBe(longPrompt)
    expect(agentRecord.promptTruncated).toBeUndefined()
    expect(agentRecord.resultPreview).toBe(longResult)
    expect(agentRecord.resultTruncated).toBeUndefined()
    const [toolRecord] = result.details.tools
    expect(toolRecord.args).toEqual(longArgs)
    expect(toolRecord.argsPreview).toBeUndefined()
    expect(toolRecord.resultPreview).toBe(longResult)
    expect(toolRecord.resultTruncated).toBeUndefined()
  })
})
