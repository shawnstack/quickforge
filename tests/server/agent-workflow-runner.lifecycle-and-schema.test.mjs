import { describe, expect, it, vi } from 'vitest'
import {
  echoAgent,
  parseStructuredAgentResult,
  readResultJson,
  runWorkflowScript,
} from './helpers/agent-workflow-runner-test-helpers.mjs'

describe('run_workflow schema, sandbox and lifecycle', () => {
  it('validates structured agent output against a JSON schema', async () => {
    const runAgent = vi.fn(async () => ({ content: 'Result follows:\n```json\n{"answer":42}\n```' }))
    const result = await runWorkflowScript([
      'const out = await agent("structured", { label: "Structured", schema: {',
      '  type: "object",',
      '  properties: { answer: { type: "number" } },',
      '  required: ["answer"],',
      '  additionalProperties: false,',
      '} })',
      'return out',
    ].join('\n'), { runAgent })

    expect(result.details.agents[0].schemaValidated).toBe(true)
    expect(await readResultJson(result)).toEqual({ answer: 42 })
  })

  it('returns null for schema validation failures and reports the reason', async () => {
    const runAgent = vi.fn(async () => ({ content: 'not json at all' }))
    const result = await runWorkflowScript([
      'const out = await agent("structured", { label: "Structured", schema: { type: "object" } })',
      'return out',
    ].join('\n'), { runAgent })

    expect(await readResultJson(result)).toBeNull()
    expect(result.details.agents[0].status).toBe('error')
    expect(result.details.agents[0].error).toMatch(/schema|JSON/i)
  })

  it('treats schema:false as a schema that rejects every result', async () => {
    const result = await runWorkflowScript(
      'const out = await agent("x", { label: "Never", schema: false }); return out',
      { runAgent: echoAgent() },
    )

    expect(await readResultJson(result)).toBeNull()
    expect(result.details.agents[0].status).toBe('error')
    expect(result.details.agents[0].error).toMatch(/schema/i)
  })

  it('exposes only the documented hooks and blocks Node.js globals', async () => {
    const result = await runWorkflowScript([
      'return {',
      '  process: typeof process,',
      '  require: typeof require,',
      '  fetch: typeof fetch,',
      '  console: typeof console,',
      '  setTimeout: typeof setTimeout,',
      '  hostCall: typeof __hostCall,',
      '  argsJson: typeof __argsJson,',
      '  args: args,',
      '}',
    ].join('\n'), { args: { topic: 'workflow' } })

    expect(await readResultJson(result)).toEqual({
      process: 'undefined',
      require: 'undefined',
      fetch: 'undefined',
      console: 'undefined',
      setTimeout: 'undefined',
      hostCall: 'undefined',
      argsJson: 'undefined',
      args: { topic: 'workflow' },
    })
  })

  it('blocks host-function constructor escapes in the guest bridge', async () => {
    const result = await runWorkflowScript([
      'const attempts = []',
      'for (const value of [agent, parallel, pipeline, phase, log, args, {}]) {',
      '  try {',
      '    const F = value && value.constructor && value.constructor.constructor',
      '    attempts.push(typeof F === "function" ? String(F("return typeof process")()) : "blocked")',
      '  } catch {',
      '    attempts.push("blocked")',
      '  }',
      '}',
      'return attempts',
    ].join('\n'), { args: { topic: 'workflow' } })

    expect(await readResultJson(result)).toEqual(Array(7).fill('blocked'))
  })

  it('reports a script syntax error as a failed workflow', async () => {
    await expect(runWorkflowScript('return {')).rejects.toMatchObject({
      errorCode: 'WORKFLOW_FAILED',
    })
  })

  it('rejects non-serializable script results', async () => {
    await expect(runWorkflowScript('return () => 1')).rejects.toThrow(/JSON-serializable/)
  })

  it('times out an unresolved workflow and records the timeout', async () => {
    const runAgent = vi.fn(() => new Promise(() => {}))
    const error = await runWorkflowScript('await agent("hang", { label: "Hang" }); return 1', {
      runAgent,
      options: { maxRuntimeMs: 1000 },
    }).catch((caught) => caught)

    expect(error.errorCode).toBe('WORKFLOW_TIMEOUT')
    expect(error.message).toMatch(/timed out/i)
    expect(error.quickforgeWorkflowDetails).toMatchObject({ timedOut: true, status: 'error' })
    expect(error.quickforgeWorkflowDetails.agents[0]).toMatchObject({ label: 'Hang', status: 'aborted' })
    expect(error.quickforgeWorkflowDetails.agents.some((agent) => agent.status === 'running')).toBe(false)
  })

  it('marks orphaned agent() calls as aborted when the script returns first', async () => {
    const runAgent = vi.fn(() => new Promise(() => {}))
    const result = await runWorkflowScript('agent("orphan"); return { ok: true }', { runAgent })

    expect(result.details.status).toBe('done')
    expect(result.details.agents[0]).toMatchObject({ status: 'aborted' })
    expect(result.details.agents[0].error).toContain('completed before this step settled')
  })

  it('aborts the workflow and its agents with the parent signal', async () => {
    const controller = new AbortController()
    let markStarted
    const started = new Promise((resolve) => { markStarted = resolve })
    const runAgent = vi.fn((_session, _toolCallId, _params, signal) => new Promise((_resolve, reject) => {
      markStarted()
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    const promise = runWorkflowScript('await agent("hang"); return 1', {
      runAgent,
      signal: controller.signal,
    })
    await started
    controller.abort()

    const error = await promise.catch((caught) => caught)
    expect(error.errorCode).toBe('WORKFLOW_ABORTED')
    expect(error.quickforgeWorkflowDetails).toMatchObject({ aborted: true, status: 'aborted' })
    expect(error.quickforgeWorkflowDetails.agents[0].status).toBe('aborted')
    expect(error.quickforgeWorkflowDetails.agents.some((agent) => agent.status === 'running')).toBe(false)
  })
})

describe('parseStructuredAgentResult', () => {
  it('accepts raw JSON, fenced JSON and embedded objects', () => {
    expect(parseStructuredAgentResult('{"a":1}')).toEqual({ ok: true, value: { a: 1 } })
    expect(parseStructuredAgentResult('text\n```json\n{"a":2}\n```')).toEqual({ ok: true, value: { a: 2 } })
    expect(parseStructuredAgentResult('prefix {"a":3} suffix')).toEqual({ ok: true, value: { a: 3 } })
  })

  it('rejects empty and non-JSON text', () => {
    expect(parseStructuredAgentResult('').ok).toBe(false)
    expect(parseStructuredAgentResult('no json here').ok).toBe(false)
  })
})
