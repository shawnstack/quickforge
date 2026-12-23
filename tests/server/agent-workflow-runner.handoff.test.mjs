import { describe, expect, it } from 'vitest'
import { runWorkflowScript, readResultJson } from './helpers/agent-workflow-runner-test-helpers.mjs'
import { serverConvertToLlm } from '../../server/message-converters.mjs'

function forParent(result) {
  return serverConvertToLlm([
    { role: 'assistant', content: [{ type: 'toolCall', id: 'w', name: 'run_workflow' }] },
    { role: 'toolResult', toolCallId: 'w', content: [{ type: 'text', text: result.message ?? result.content }], details: result.details ?? result.quickforgeWorkflowDetails },
  ]).at(-1).content[0].text
}

const trace = { messages: [
  { role: 'assistant', content: [{ type: 'text', text: 'found mismatch' }, { type: 'thinking', thinking: 'not public' }] },
  { role: 'toolResult', toolName: 'run_command', details: { code: 1 }, content: [{ type: 'text', text: 'failed at foo.ts:42\n{"token":"hide-me"}' }] },
] }

describe('workflow parent-visible handoff', () => {
  it('keeps null, exposes failed steps and budget skips without leaking secrets or reasoning', async () => {
    const result = await runWorkflowScript('return [await agent("scan"), await agent("skip"), await tool("read_file")] ', {
      options: { maxAgents: 1 },
      runAgent: async () => { throw Object.assign(new Error('429 Bearer test-value'), { quickforgeSubagentDetails: trace }) },
      runTool: async () => { throw new Error('cannot open file') },
    })
    expect(await readResultJson(result)).toEqual([null, null, null])
    const text = forParent(result)
    expect(text).toContain('429')
    expect(text).toContain('found mismatch')
    expect(text).toContain('foo.ts:42')
    expect(text).toContain('exit=1')
    expect(text).toContain('cannot open file')
    expect(text).toMatch(/budget exhausted/i)
    expect(text).not.toMatch(/hide-me|not public|test-value/)
  })

  it('lets long results use unused space from short steps, including nested agent evidence', async () => {
    const evidence = `${'a'.repeat(21000)}MIDDLE_MATCH${'b'.repeat(21000)}`
    const result = await runWorkflowScript('return [await agent("scan"),await tool("read_file")]', {
      runAgent: async () => { throw Object.assign(new Error('stopped'), { quickforgeSubagentDetails: { messages: [
        { role: 'toolResult', toolName: 'grep_files', content: evidence },
        { role: 'toolResult', toolName: 'read_file', content: 'short note' },
      ] } }) },
      runTool: async () => { throw new Error('short failure') },
    })
    const text = forParent(result)
    expect(text).toContain('MIDDLE_MATCH')
    expect(text).toContain('short failure')
    expect(text).toContain('short note')
    expect(text).not.toContain('middle omitted')
    expect(text.split('<workflow_partial_results>')[1].length + '<workflow_partial_results>'.length).toBeLessThanOrEqual(50000)
  })

  it('keeps results past eight including the middle and marks excerpt limits', async () => {
    const error = await runWorkflowScript('for(let i=1;i<=18;i++) await tool("read_file",{i}); throw Error("stop")', {
      runTool: async (_s, _t, _id, req) => ({ content: `file-${req.args.i}: ${'x'.repeat(20000)}` }),
    }).catch((e) => e)
    const text = forParent(error)
    for (let i = 1; i <= 18; i++) expect(text).toContain(`file-${i}:`)
    expect(text).toMatch(/omitted/i)
    expect(text.length).toBeGreaterThan(49000)
    expect(text.length).toBeLessThanOrEqual(50000)
  })

  it('collects late terminal evidence while stopping, preserves concurrent partial output and freezes the last snapshot', async () => {
    const controller = new AbortController()
    const ready = Promise.withResolvers()
    let lateUpdate
    let started = 0
    const frames = []
    const pending = runWorkflowScript('return await parallel([()=>agent("scan"),()=>tool("run_command")])', {
      session: { accessMode: 'full-access' }, signal: controller.signal, onUpdate: (u) => frames.push(u.details),
      runAgent: async (_s, _id, _params, signal, update) => {
        update({ details: { messages: trace.messages.slice(0, 1) } })
        if (++started === 2) ready.resolve()
        await new Promise((r) => signal.addEventListener('abort', r, { once: true }))
        await new Promise((r) => setTimeout(r, 15))
        throw Object.assign(new Error('stopped'), { quickforgeSubagentDetails: trace })
      },
      runTool: async (_s, _set, _id, _params, signal, update) => {
        lateUpdate = update
        update({ content: [{ type: 'text', text: 'command partial' }] })
        if (++started === 2) ready.resolve()
        await new Promise((r) => signal.addEventListener('abort', r, { once: true }))
        return { content: 'late tool result' }
      },
    })
    await ready.promise
    controller.abort()
    const error = await pending.catch((e) => e)
    expect(error.errorCode).toBe('WORKFLOW_ABORTED')
    const text = forParent(error)
    expect(text).toContain('foo.ts:42')
    expect(text).toContain('command partial')
    expect(text).toContain('late tool result')
    expect(error.quickforgeWorkflowDetails.tools[0].status).toBe('aborted')
    expect(error.quickforgeWorkflowDetails.agents[0].subagentRun.messages).toHaveLength(2)
    lateUpdate({ content: [{ type: 'text', text: 'stale' }] })
    expect(frames.filter((f) => f.status !== 'running')).toHaveLength(1)
    expect(frames.at(-1).tools[0].resultPreview).not.toContain('stale')
  })

  it('ignores a stale progress callback from a settled step and protects sensitive file output', async () => {
    let oldUpdate
    const error = await runWorkflowScript('await tool("read_file", {path:"a.ts"}); await tool("read_file", {path:".env"}); throw Error("stop")', {
      runTool: async (_s, _set, _id, req, _signal, update) => {
        if (req.args.path === 'a.ts') {
          oldUpdate = update
          return { content: 'fresh evidence' }
        }
        oldUpdate({ content: [{ type: 'text', text: 'stale evidence' }] })
        return { content: 'never include this' }
      },
    }).catch((e) => e)
    expect(forParent(error)).toContain('fresh evidence')
    expect(forParent(error)).not.toMatch(/stale evidence|never include this/)
  })

  it('keeps a diagnostic buried in the middle of a long command output', async () => {
    const error = await runWorkflowScript('await tool("run_command"); throw Error("stop")', {
      runTool: async () => ({ content: `Exit code: 1\n${'noise\n'.repeat(10000)}AssertionError at src/auth.ts:128\n${'noise\n'.repeat(10000)}` }),
    }).catch((e) => e)
    expect(forParent(error)).toContain('AssertionError at src/auth.ts:128')
    expect(forParent(error)).toContain('Exit code: 1')
  })

  it('keeps invalid schema output separate from the script value', async () => {
    const result = await runWorkflowScript('return await agent("scan", {schema:{type:"object"}})', {
      runAgent: async () => ({ content: 'invalid but useful file:61' }),
    })
    expect(await readResultJson(result)).toBeNull()
    expect(forParent(result)).toContain('invalid but useful file:61')
    expect(forParent(result)).toMatch(/schema/i)
  })

  it('still delivers partial output at timeout when a tool ignores cancellation', async () => {
    const error = await runWorkflowScript('return await tool("run_command")', {
      options: { maxRuntimeMs: 1000 },
      runTool: async (_s, _set, _id, _params, _signal, update) => {
        update({ content: [{ type: 'text', text: 'timeout evidence' }] })
        return new Promise(() => {})
      },
    }).catch((e) => e)
    expect(error.errorCode).toBe('WORKFLOW_TIMEOUT')
    expect(forParent(error)).toContain('timeout evidence')
  })
})
