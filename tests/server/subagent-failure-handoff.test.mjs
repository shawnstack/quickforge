import { describe, expect, it, vi } from 'vitest'
import { runSubagent, runWorkflowSubagent } from '../../server/agent-subagent-runner.mjs'
import { serverConvertToLlm } from '../../server/message-converters.mjs'
import { streamSimpleWithAiHttpLogging } from '../../server/ai-http-logger.mjs'

const toolExecute = vi.hoisted(() => vi.fn(async () => ({ content: [{ type: 'text', text: 'src/a.ts:42: match\npassword="never print this"' }] })))

vi.mock('../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: vi.fn() }))
vi.mock('../../server/utils/logger.mjs', () => {
  const logger = { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
  logger.child = vi.fn(() => logger)
  return { logger }
})
vi.mock('../../server/agent-manager.mjs', () => ({
  hasFullAccess: () => true,
  createServerTools: async () => [{
    name: 'grep_files', parameters: { type: 'object', properties: {} },
    execute: toolExecute,
  }],
}))
vi.mock('../../server/agent-approval-orchestrator.mjs', () => ({}))
vi.mock('../../server/agent-session-events.mjs', () => ({}))
vi.mock('../../server/approval-store.mjs', () => ({ commandToolPermissionError: () => null }))
vi.mock('../../server/tool-wiring.mjs', () => ({ sessionSkillsContext: () => null }))
vi.mock('../../server/subagents.mjs', () => ({ composeSubagentSystemPrompt: () => '', formatSubagentTask: () => 'scan' }))
vi.mock('../../server/subagent/config.mjs', () => {
  const definition = { name: 'probe', enabledAsSubagent: true, maxToolCalls: 1 }
  return {
    resolveSubagentProfile: () => definition,
    resolveWorkflowSubagentDefinition: () => ({ definition }),
    resolveSubagentRuntimeConfig: (parent) => ({ model: parent.model }),
    resolveEffectiveSubagentTools: () => ['grep_files'],
    clampSubagentTimeoutMs: () => 1500,
  }
})

const parent = { model: { id: 'test', provider: 'test' }, agent: { state: {} }, projectContext: { workspaceRoot: '.' } }
const args = { task: 'scan', prompt: 'scan', subagent: 'probe' }

function stream(message) {
  return {
    async *[Symbol.asyncIterator]() { yield { type: message.stopReason === 'error' ? 'error' : 'done' } },
    result: async () => ({ role: 'assistant', ...message }),
  }
}

function firstTurn(id = 'search') {
  return stream({ stopReason: 'toolUse', content: [
    { type: 'text', text: 'checking files' },
    { type: 'thinking', thinking: 'private reasoning' },
    { type: 'toolCall', id, name: 'grep_files', arguments: { query: 'match' } },
  ] })
}

describe('real pi-agent-core terminal messages', () => {
  it.each([
    ['error', 'rate_limited'], ['throw', 'model_error'], ['length', 'length_limit'], ['aborted', 'aborted'], ['stop', 'empty_completion'],
  ])('does not deliver previous progress as success after %s', async (reason, kind) => {
    streamSimpleWithAiHttpLogging.mockReturnValueOnce(firstTurn()).mockImplementationOnce(() => {
      if (reason === 'throw') throw new Error('stream disconnected')
      return stream({ stopReason: reason, errorMessage: reason === 'error' ? '429 token=not-for-parent' : undefined, content: [] })
    })
    const error = await runSubagent(parent, 'p', args).catch((e) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error.quickforgeSubagentDetails.failureKind).toBe(kind)
    const converted = serverConvertToLlm([
      { role: 'assistant', content: [{ type: 'toolCall', id: 'p', name: 'run_subagent' }] },
      { role: 'toolResult', toolCallId: 'p', content: [{ type: 'text', text: error.message }], details: error.quickforgeSubagentDetails },
    ]).at(-1)
    expect(converted.details).toBeUndefined()
    expect(converted.content[0].text).toContain('src/a.ts:42: match')
    expect(error.message).toContain('checking files')
    expect(error.message).not.toMatch(/private reasoning|not-for-parent|never print/)
    expect(error.quickforgeSubagentDetails.messages.at(-1).stopReason).toBe(reason === 'throw' ? 'error' : reason)
  })

  it('uses spare report space for tool evidence and bounds the entire failed response at 50k', async () => {
    for (const size of [20000, 40000]) {
      const evidence = `${'甲'.repeat(size)}middle:42${'乙'.repeat(size)}end:77`
      toolExecute.mockResolvedValueOnce({ content: [{ type: 'text', text: evidence }] })
      streamSimpleWithAiHttpLogging.mockReturnValueOnce(firstTurn()).mockReturnValueOnce(stream({ stopReason: 'error', content: [] }))
      const error = await runSubagent(parent, 'p', args).catch((e) => e)
      expect(error.message.length).toBeGreaterThan(40000)
      expect(error.message.length).toBeLessThanOrEqual(50000)
      expect(error.message).toContain('end:77')
      expect(error.message).toContain(size === 20000 ? 'middle:42' : 'omitted')
    }
  })

  it('keeps uncommitted streamed assistant text when the stream breaks before message_end', async () => {
    streamSimpleWithAiHttpLogging.mockReturnValueOnce({
      async *[Symbol.asyncIterator]() {
        yield { type: 'start', partial: { role: 'assistant', content: [] } }
        yield { type: 'text_delta', partial: { role: 'assistant', content: [{ type: 'text', text: 'streamed evidence' }] } }
        throw new Error('lost connection')
      },
    })
    const error = await runSubagent(parent, 'p', args).catch((e) => e)
    expect(error.message).toContain('streamed evidence')
    expect(error.quickforgeSubagentDetails.failureKind).toBe('model_error')
  })

  it('keeps an interrupted tool update even when its error result has replaced the stream', async () => {
    toolExecute.mockImplementationOnce(async (_id, _args, _signal, update) => {
      update({ content: [{ type: 'text', text: 'partial grep match' }] })
      throw new Error('scan interrupted')
    })
    streamSimpleWithAiHttpLogging.mockReturnValueOnce(firstTurn()).mockReturnValueOnce(stream({ stopReason: 'error', content: [] }))
    const error = await runSubagent(parent, 'p', args).catch((e) => e)
    expect(error.message).toContain('partial grep match')
    expect(error.message).toContain('scan interrupted')
  })

  it('keeps tool evidence on timeout without converting it to a successful result', async () => {
    vi.useFakeTimers()
    try {
      streamSimpleWithAiHttpLogging.mockReturnValueOnce(firstTurn()).mockImplementationOnce(async (_m, _c, options) => {
        await new Promise((resolve) => options.signal.addEventListener('abort', resolve, { once: true }))
        throw new Error('aborted')
      })
      const pending = runSubagent(parent, 'p', args).catch((e) => e)
      await vi.advanceTimersByTimeAsync(1600)
      const error = await pending
      expect(error.quickforgeSubagentDetails).toMatchObject({ timedOut: true, failureKind: 'timeout' })
      expect(error.message).toContain('src/a.ts:42: match')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the workflow success value clean and leaves the normal response unchanged', async () => {
    streamSimpleWithAiHttpLogging.mockReturnValueOnce(firstTurn()).mockReturnValueOnce(stream({ stopReason: 'stop', content: [{ type: 'text', text: '{"ok":true}' }] }))
    const result = await runWorkflowSubagent(parent, 'p', args)
    expect(result.content).toBe('{"ok":true}')
  })

  it('rejects a truncated workflow step even if the final message contains text', async () => {
    streamSimpleWithAiHttpLogging.mockReturnValueOnce(stream({ stopReason: 'length', content: [{ type: 'text', text: 'incomplete' }] }))
    await expect(runWorkflowSubagent(parent, 'p', args)).rejects.toMatchObject({ quickforgeSubagentDetails: { failureKind: 'length_limit' } })
  })

  it('does not count a blocked over-budget call as a completed run', async () => {
    streamSimpleWithAiHttpLogging.mockReturnValueOnce(firstTurn()).mockReturnValueOnce(firstTurn('over'))
      .mockReturnValueOnce(stream({ stopReason: 'stop', content: [{ type: 'text', text: 'gave up' }] }))
    await expect(runSubagent(parent, 'p', args)).rejects.toMatchObject({ quickforgeSubagentDetails: { failureKind: 'budget_exceeded' } })
  })
})
