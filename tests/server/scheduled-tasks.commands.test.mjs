import { describe, expect, it, vi } from 'vitest'
import {
  MockAgent,
  captureCommand,
  execute,
  setupScheduledTasksCommandsHarness,
} from './helpers/scheduled-tasks-commands-test-helpers.mjs'

const harness = setupScheduledTasksCommandsHarness()

describe('scheduled tasks through the real prompt command pipeline', () => {
  it('persists ordinary text exactly once through the unified prompt flow', async () => {
    const { session, run } = await execute('Generate the daily report')
    expect(run).toMatchObject({ status: 'success', aiResult: 'mock completion' })
    expect(session.agent.prompts).toHaveLength(1)
    expect(session.agent.state.messages.filter((message) => message.role === 'user')).toEqual([
      expect.objectContaining({ content: [{ type: 'text', text: 'Generate the daily report' }] }),
    ])
    await vi.waitFor(async () => {
      const persisted = await harness.storage.readSessionValue(session.sessionId)
      expect(persisted?.messages.filter((message) => message.role === 'user')).toHaveLength(1)
    })
  })

  it('applies /plan read-only permissions even with full-access settings', async () => {
    const command = captureCommand()
    const { run, session } = await execute('/plan inspect the release')
    expect(run.status).toBe('success')
    expect(command()).toMatchObject({ name: 'plan', permissions: { allowEdit: false, allowCommands: false, allowSubagents: true } })
    expect(command().prompt).toContain('inspect the release')
    expect(session.agent.prompts[0].details.quickforgeCommand).toEqual({ type: 'plan' })
  })

  it('loads a custom command file and interpolates invocation arguments', async () => {
    const command = captureCommand()
    const { run } = await execute('/scheduled-report sales north region')
    expect(run.status).toBe('success')
    expect(command()).toMatchObject({ name: 'scheduled-report', permissions: { allowEdit: false, allowCommands: true } })
    expect(command().prompt).toContain('Report target: sales north region')
    expect(command().prompt).not.toContain('$ARGUMENTS')
  })

  it('resolves an enabled fixture skill and forwards its task', async () => {
    const command = captureCommand()
    const { run } = await execute('/skill scheduled-skill summarize daily sales')
    expect(run.status).toBe('success')
    expect(command()).toMatchObject({ name: 'skill', permissions: null })
    expect(command().prompt).toContain('<skill_invocation name="scheduled-skill" source="slash">')
    expect(command().prompt).toContain('activate_skill tool with name="scheduled-skill"')
    expect(command().prompt).toContain('Task:\nsummarize daily sales')
  })

  it('finishes /clear with an empty transcript and the existing session-result fallback', async () => {
    const { run, session } = await execute('/clear')
    expect(session.agent.prompts).toHaveLength(0)
    expect(session.agent.state.messages).toEqual([])
    expect(session.status).toBe('idle')
    expect(run).toMatchObject({
      status: 'success',
      aiResult: '',
      result: `已完成，结果保存在会话 ${session.sessionId}`,
    })
    expect(run.errorMessage).toBeUndefined()
    expect(run.finishedAt).toBeTruthy()
  })

  it.each([
    ['/summary', 'Not enough earlier history to summarize. Continue chatting and run /summary again later.'],
    ['/compact', 'Not enough earlier history to compact. Continue chatting and run /compact again later.'],
  ])('finishes %s on a fresh empty session without entering the model loop', async (instruction, text) => {
    const { run, session } = await execute(instruction)
    expect(session.agent.prompts).toHaveLength(0)
    expect(session.agent.state.messages).toEqual([
      expect.objectContaining({ role: 'user', content: [{ type: 'text', text: instruction }] }),
      expect.objectContaining({ role: 'assistant', content: [{ type: 'text', text }] }),
    ])
    expect(session.status).toBe('idle')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(run).toMatchObject({ status: 'success', aiResult: text })
    expect(run.errorMessage).toBeUndefined()
    expect(run.finishedAt).toBeTruthy()
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    expect(streamSimpleWithAiHttpLogging).not.toHaveBeenCalled()
  })

  it('emits error and terminal events and records failed when Agent.prompt rejects', async () => {
    const errorMessage = 'Mock Agent.prompt rejected'
    const events = []
    const listener = (event) => events.push(event)
    MockAgent.onPrompt = () => { throw new Error(errorMessage) }
    harness.manager.agentEvents.on('agent_event', listener)
    try {
      const { run, session } = await execute('/plan inspect the release')
      expect(session.agent.prompts).toHaveLength(1)
      expect(run).toMatchObject({ status: 'failed', errorMessage })
      expect(run.finishedAt).toBeTruthy()
      expect(run.aiResult).toBeUndefined()
      expect(session.status).toBe('error')
      expect(session.agent.state).toMatchObject({ isStreaming: false, errorMessage })
      expect(session.agent.state.messages).toContainEqual(expect.objectContaining({
        role: 'assistant',
        errorMessage,
        stopReason: 'error',
      }))
      const failureEvents = events.filter((event) => event.sessionId === session.sessionId && ['error', 'agent_end'].includes(event.type))
      expect(failureEvents).toEqual([
        expect.objectContaining({ type: 'error', error: errorMessage }),
        expect.objectContaining({ type: 'agent_end', errorMessage, status: 'error' }),
      ])
    } finally {
      harness.manager.agentEvents.removeListener('agent_event', listener)
    }
  })

  it.each([
    ['/help', 'QuickForge command reference'],
  ])('does not lose the short-circuit completion of %s', async (instruction, text) => {
    const { run, session } = await execute(instruction)
    expect(session.agent.prompts).toHaveLength(0)
    expect(session.agent.state.messages.filter((message) => message.role === 'user')).toHaveLength(1)
    expect(run.aiResult).toContain(text)
    expect(run.errorMessage).not.toBe('执行超时')
    expect(session.goal ?? null).toBeNull()
  })
})
