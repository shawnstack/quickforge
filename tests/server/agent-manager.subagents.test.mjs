import { describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MockAgent, mocks, setupSubagentTestEnvironment } from './helpers/agent-manager-subagents-test-helpers.mjs'

describe('agent manager subagent execution', () => {
  const env = setupSubagentTestEnvironment()

  it('allows subagents when a session has a workspace context without a project id', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('global-subagent-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      expect(session.projectId).toBeNull()
      expect(session.projectContext?.workspaceRoot).toBe(workspaceRoot)

      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      expect(runSubagent).toBeTruthy()

      const result = await runSubagent.execute(
        'tool-call-1',
        { subagent: 'explore', task: 'Inspect the workspace.' },
        new AbortController().signal,
      )

      expect(result.content[0].text).toBe('mock subagent completed')
      expect(result.details.subagent).toBe('explore')
      expect(mocks.streamSimpleWithAiHttpLogging).toHaveBeenCalledTimes(1)
      const [streamModel, streamContext, streamOptions] = mocks.streamSimpleWithAiHttpLogging.mock.calls[0]
      expect(streamModel).toBe(MockAgent.instances.at(-1).state.model)
      expect(streamContext).toMatchObject({ messages: expect.any(Array) })
      expect(streamOptions).toMatchObject({
        signal: expect.any(Object),
        quickforgeInternalLogContext: {
          parentSessionId: session.sessionId,
          subagentSessionId: result.details.sessionId,
          toolCallId: 'tool-call-1',
          subagent: 'explore',
          timeoutMs: 2 * 60 * 60 * 1000,
        },
      })
      const lifecycle = [...mocks.logger.info.mock.calls, ...mocks.logger.warn.mock.calls]
        .map(([, fields]) => fields)
        .filter((fields) => fields?.toolCallId === 'tool-call-1')
      expect(lifecycle.map((fields) => fields.lifecycleEvent)).toEqual(['started', 'completed'])
      for (const fields of lifecycle) {
        expect(fields).toMatchObject({
          parentSessionId: session.sessionId,
          subagentSessionId: result.details.sessionId,
          toolCallId: 'tool-call-1',
          subagent: 'explore',
          timeoutMs: 2 * 60 * 60 * 1000,
          durationMs: expect.any(Number),
          toolCalls: 0,
        })
        expect(JSON.stringify(fields)).not.toContain('Inspect the workspace.')
      }
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('runs a workflow script through the real subagent lifecycle', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('workflow-subagent-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runWorkflow = session.agent.state.tools.find((tool) => tool.name === 'run_workflow')
      expect(runWorkflow).toBeTruthy()

      const updates = []
      const result = await runWorkflow.execute(
        'workflow-call-1',
        {
          script: [
            'phase("Research")',
            'const a = await agent("first task", { label: "First" })',
            'const b = await agent("second task", { label: "Second", profile: "explore" })',
            'return { a, b }',
          ].join('\n'),
        },
        new AbortController().signal,
        (partialResult) => updates.push(partialResult),
      )

      expect(result.content[0].text).toContain('Workflow completed')
      expect(result.content[0].text).toContain('"a": "mock subagent completed"')
      expect(result.details).toMatchObject({
        workflow: true,
        status: 'done',
        agentCount: 2,
        failedAgentCount: 0,
      })
      expect(result.details.agents.map((agent) => agent.label)).toEqual(['First', 'Second'])
      expect(result.details.agents.every((agent) => agent.status === 'done')).toBe(true)
      expect(result.details.agents[0].subagentRun.messages.length).toBeGreaterThan(0)
      expect(result.details.agents[0].subagentRun.tools.length).toBeGreaterThan(0)
      expect(result.details.phases.map((phase) => phase.title)).toEqual(['Research'])
      expect(updates.length).toBeGreaterThan(0)
      expect(updates.some((update) => update.details.status === 'running')).toBe(true)
      expect(MockAgent.instances).toHaveLength(3)
      const subagentToolNames = MockAgent.instances.at(-1).state.tools.map((tool) => tool.name)
      expect(subagentToolNames).not.toContain('run_workflow')
      expect(subagentToolNames).not.toContain('run_subagent')
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('runs tool() steps through the real workspace tool set', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace-tools')
    await mkdir(workspaceRoot, { recursive: true })
    await writeFile(path.join(workspaceRoot, 'a.txt'), 'hello workflow tool', 'utf8')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('workflow-tool-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runWorkflow = session.agent.state.tools.find((tool) => tool.name === 'run_workflow')
      const signal = new AbortController().signal
      const result = await runWorkflow.execute(
        'workflow-tool-call-1',
        {
          script: 'const text = await tool("read_file", { path: "a.txt" }, { label: "read a" }); return { text }',
        },
        signal,
      )

      expect(result.details).toMatchObject({ status: 'done', toolCount: 1, failedToolCount: 0 })
      expect(result.details.tools[0]).toMatchObject({
        name: 'read_file',
        label: 'read a',
        status: 'done',
        args: { path: 'a.txt' },
      })
      expect(result.details.tools[0].resultPreview).toContain('hello workflow tool')
      expect(result.content[0].text).toContain('hello workflow tool')

      const blocked = await runWorkflow.execute(
        'workflow-tool-call-2',
        {
          script: 'const out = await tool("run_command", { command: "echo hi", run_in_background: true }); return out',
        },
        signal,
      )
      expect(blocked.details.tools[0]).toMatchObject({
        name: 'run_command',
        status: 'error',
      })
      expect(blocked.details.tools[0].error).toContain('run_in_background')
      expect(MockAgent.instances.every((agent) => !agent.state.isStreaming)).toBe(true)
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('caps runtime trace updates at the last 50 messages while the terminal result keeps the full list', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const streamedMessageCount = 60
    mocks.streamSimpleWithAiHttpLogging.mockImplementation(async () => {
      const agent = MockAgent.instances.at(-1)
      for (let index = 0; index < streamedMessageCount; index += 1) {
        const message = {
          role: 'assistant',
          content: [{ type: 'text', text: `trace-message-${index}` }],
          timestamp: Date.now(),
        }
        agent.state.messages.push(message)
        await agent.emit({ type: 'message_end', message })
      }
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-trace-tail-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const updates = []
      const result = await runSubagent.execute(
        'tool-call-trace-tail',
        { subagent: 'explore', task: 'Inspect the workspace.' },
        new AbortController().signal,
        (partialResult) => updates.push(partialResult),
      )

      expect(updates.length).toBeGreaterThan(0)
      const finalUpdate = updates.at(-1)
      expect(finalUpdate.details.messages).toHaveLength(50)
      expect(finalUpdate.details.messagesTotal).toBe(streamedMessageCount + 1)
      expect(finalUpdate.details.messages[0].content[0].text).toBe(`trace-message-${streamedMessageCount - 49}`)
      expect(finalUpdate.details.messages.at(-1).content[0].text).toBe('mock subagent completed')
      expect(result.details.messages).toHaveLength(streamedMessageCount + 1)
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('returns the final reply together with a full partial-work report on success', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    mocks.streamSimpleWithAiHttpLogging.mockImplementation(async () => {
      const agent = MockAgent.instances.at(-1)
      for (const message of [
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Surveying the repository layout first.' },
            { type: 'toolCall', id: 'report-tool-1', name: 'read_file', arguments: { path: 'docs/wiki/README.md' } },
          ],
          timestamp: Date.now(),
        },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Located the runner at server/agent-subagent-runner.mjs.' },
            { type: 'toolCall', id: 'report-tool-2', name: 'grep_files', arguments: { query: 'runSubagent' } },
          ],
          timestamp: Date.now(),
        },
      ]) {
        agent.state.messages.push(message)
        await agent.emit({ type: 'message_end', message })
      }
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-success-report-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const result = await runSubagent.execute(
        'tool-call-success-report',
        { subagent: 'explore', task: 'Inspect the workspace.' },
        new AbortController().signal,
      )

      expect(result.content[0].text).toBe(
        'mock subagent completed'
        + '\n\nWork done by subagent explore during this run:\n'
        + 'Tool calls (2):\n'
        + '1. read_file path="docs/wiki/README.md"\n'
        + '2. grep_files query="runSubagent"\n'
        + 'Assistant output during the run (2 messages):\n'
        + '--- message 1 ---\n'
        + 'Surveying the repository layout first.\n\n'
        + '--- message 2 ---\n'
        + 'Located the runner at server/agent-subagent-runner.mjs.',
      )
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('blocks run_command with run_in_background and propagates result.isError inside subagents', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    let blockDecision = null
    let errorAfterResult = null
    mocks.streamSimpleWithAiHttpLogging.mockImplementation(async () => {
      const subagent = MockAgent.instances.at(-1)
      blockDecision = await subagent.options.beforeToolCall({
        toolCall: { id: 'sub-bg-call', name: 'run_command' },
        args: { command: 'node -v', run_in_background: true },
      })
      errorAfterResult = await subagent.options.afterToolCall({
        toolCall: { id: 'sub-err-call', name: 'run_command' },
        isError: false,
        result: { isError: true, content: [{ type: 'text', text: 'spawn failed' }], details: {} },
      })
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-bg-block-workspace', {
      scope: 'global',
      accessMode: 'full-access',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      await runSubagent.execute(
        'tool-call-sub-bg-block',
        { subagent: 'explore', task: 'Check guardrails.' },
        new AbortController().signal,
      )

      expect(blockDecision).toEqual({
        block: true,
        reason: 'run_command with run_in_background is not supported inside a subagent; run it as a foreground command.',
      })
      expect(errorAfterResult).toEqual({ isError: true })
    } finally {
      await destroyAgent(session.sessionId)
    }
  })
})
