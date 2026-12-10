import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { MockAgent, mocks, setupSubagentTestEnvironment } from './helpers/agent-manager-subagents-test-helpers.mjs'

describe('agent manager subagent timeout and failure handling', () => {
  const env = setupSubagentTestEnvironment()

  it('logs one failed terminal event when subagent initialization fails after started', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-initialization-failure', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      MockAgent.failNextConstruction = true
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      await expect(runSubagent.execute(
        'tool-call-init-failure',
        { subagent: 'explore', task: 'Inspect initialization.' },
        new AbortController().signal,
      )).rejects.toThrow('controlled agent construction failure')

      const lifecycle = [...mocks.logger.info.mock.calls, ...mocks.logger.warn.mock.calls]
        .map(([, fields]) => fields)
        .filter((fields) => fields?.toolCallId === 'tool-call-init-failure')
      expect(lifecycle.map((fields) => fields.lifecycleEvent)).toEqual(['started', 'failed'])
      expect(lifecycle.filter((fields) => fields.lifecycleEvent === 'failed')).toHaveLength(1)
      expect(lifecycle[1]).toMatchObject({
        parentSessionId: session.sessionId,
        subagentSessionId: expect.stringContaining(`${session.sessionId}:subagent:explore:`),
        subagent: 'explore',
        timeoutMs: 2 * 60 * 60 * 1000,
        outcome: 'error',
        errorName: 'TypeError',
      })
      expect(JSON.stringify(lifecycle)).not.toContain('controlled agent construction failure')
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('aborts a hanging subagent and reports the real 2-hour default timeout with structured progress', async () => {
    vi.useFakeTimers()
    MockAgent.configureHangingPrompts()
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-timeout-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const rejection = runSubagent.execute(
        'tool-call-timeout',
        { subagent: 'explore', task: 'Keep inspecting.' },
        new AbortController().signal,
      ).then(undefined, (error) => error)
      const subagent = await MockAgent.promptStarted

      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)

      const error = await rejection
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe('Subagent explore timed out after 120 minutes. Progress before timeout: 0 tool calls.')
      expect(error.quickforgeSubagentDetails).toMatchObject({
        subagent: 'explore',
        toolCallId: 'tool-call-timeout',
        timedOut: true,
        toolCalls: 0,
        messages: [],
      })
      expect(subagent.abortCount).toBe(1)

      const afterToolCall = session.agent.options.afterToolCall
      expect(typeof afterToolCall).toBe('function')
      const injected = await afterToolCall({ toolCall: { id: 'tool-call-timeout', name: 'run_subagent' }, isError: true })
      expect(injected).toEqual({ details: expect.objectContaining({ timedOut: true, subagent: 'explore' }) })
      expect(await afterToolCall({ toolCall: { id: 'tool-call-timeout', name: 'run_subagent' }, isError: true })).toBeUndefined()
      expect(await afterToolCall({ toolCall: { id: 'other-tool', name: 'read_file' }, isError: true })).toBeUndefined()

      const lifecycle = mocks.logger.warn.mock.calls
        .map(([, fields]) => fields)
        .filter((fields) => fields?.toolCallId === 'tool-call-timeout')
      expect(lifecycle.map((fields) => fields.lifecycleEvent)).toEqual([
        'timeout_triggered',
        'settled_after_abort',
        'failed',
      ])
      expect(lifecycle[1]).toMatchObject({
        abortReason: 'timeout',
        waitAfterAbortMs: expect.any(Number),
        outcome: 'resolved',
      })
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('summarizes subagent progress and injects terminal details when timing out mid-tool', async () => {
    vi.useFakeTimers()
    MockAgent.configureHangingWithProgress()
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-timeout-progress-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const rejection = runSubagent.execute(
        'tool-call-progress',
        { subagent: 'explore', task: 'Inspect with progress.' },
        new AbortController().signal,
      ).then(undefined, (error) => error)
      const subagent = await MockAgent.promptStarted

      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)

      const error = await rejection
      expect(error.message).toBe(
        'Subagent explore timed out after 120 minutes. Progress before timeout: 1 tool call; still running: read_file; last assistant message: Inspecting repository structure so far.'
        + '\n\nWork done by subagent explore before timeout:\n'
        + 'Tool calls (1):\n'
        + '1. read_file path="a.ts"\n'
        + 'Assistant output during the run (1 message):\n'
        + '--- message 1 ---\n'
        + 'Inspecting repository structure so far',
      )
      expect(error.quickforgeSubagentDetails).toMatchObject({
        subagent: 'explore',
        toolCallId: 'tool-call-progress',
        timedOut: true,
        toolCalls: 1,
      })
      expect(error.quickforgeSubagentDetails.messages).toHaveLength(1)
      expect([...error.quickforgeSubagentDetails.pendingToolCalls]).toEqual(['sub-tool-1'])
      expect(subagent.abortCount).toBe(1)

      const injected = await session.agent.options.afterToolCall({ toolCall: { id: 'tool-call-progress', name: 'run_subagent' }, isError: true })
      expect(injected.details).toMatchObject({ timedOut: true, toolCalls: 1 })
      expect(injected.details.messages).toHaveLength(1)
      expect(injected.details.pendingToolCalls).toEqual(['sub-tool-1'])
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('formats singular and fractional timeout minutes through real subagent execution', async () => {
    vi.useFakeTimers()
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    const { createCustomAgentProfile } = await import('../../server/agent-profiles.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)
    await createCustomAgentProfile({
      name: 'one-minute-timeout',
      label: 'One Minute Timeout',
      systemPrompt: 'Wait.',
      allowedTools: ['read_file'],
      maxRuntimeMs: 60_000,
      enabledAsSubagent: true,
    })
    await createCustomAgentProfile({
      name: 'fractional-timeout',
      label: 'Fractional Timeout',
      systemPrompt: 'Wait.',
      allowedTools: ['read_file'],
      maxRuntimeMs: 90_000,
      enabledAsSubagent: true,
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-readable-timeouts-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      for (const [subagentName, timeoutMs, expectedMessage] of [
        ['one-minute-timeout', 60_000, 'Subagent one-minute-timeout timed out after 1 minute.'],
        ['fractional-timeout', 90_000, 'Subagent fractional-timeout timed out after 1.5 minutes.'],
      ]) {
        MockAgent.configureHangingPrompts()
        const resultPromise = runSubagent.execute(
          `tool-call-${subagentName}`,
          { subagent: subagentName, task: 'Wait for timeout.' },
          new AbortController().signal,
        )
        const timeoutExpectation = expect(resultPromise).rejects.toThrow(expectedMessage)
        const subagent = await MockAgent.promptStarted

        await vi.advanceTimersByTimeAsync(timeoutMs)

        await timeoutExpectation
        expect(subagent.abortCount).toBe(1)
      }
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('attaches terminal details to generic subagent failures and appends a partial work report after the upstream error message', async () => {
    MockAgent.configureFailingAfterProgress()
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-generic-failure-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const error = await runSubagent.execute(
        'tool-call-generic-failure',
        { subagent: 'explore', task: 'Inspect until failure.' },
        new AbortController().signal,
      ).then(undefined, (caught) => caught)

      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe(
        'controlled subagent stream failure'
        + '\n\nWork done by subagent explore before failure:\n'
        + 'Still running when interrupted: read_file\n'
        + 'Tool calls (1):\n'
        + '1. read_file path="a.ts"\n'
        + 'Assistant output during the run (1 message):\n'
        + '--- message 1 ---\n'
        + 'Inspecting repository structure so far',
      )
      expect(error.quickforgeSubagentDetails).toMatchObject({
        subagent: 'explore',
        toolCallId: 'tool-call-generic-failure',
        toolCalls: 1,
      })
      expect(error.quickforgeSubagentDetails.timedOut).toBeUndefined()
      expect(error.quickforgeSubagentDetails.aborted).toBeUndefined()
      expect(error.quickforgeSubagentDetails.messages).toHaveLength(1)
      expect(error.quickforgeSubagentDetails.pendingToolCalls).toEqual(['sub-tool-1'])

      const injected = await session.agent.options.afterToolCall({ toolCall: { id: 'tool-call-generic-failure', name: 'run_subagent' }, isError: true })
      expect(injected).toEqual({ details: expect.objectContaining({ subagent: 'explore', toolCalls: 1 }) })
      expect(await session.agent.options.afterToolCall({ toolCall: { id: 'tool-call-generic-failure', name: 'run_subagent' }, isError: true })).toBeUndefined()
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('appends every assistant message in full without truncation when a subagent fails mid-run', async () => {
    MockAgent.configureFailingAfterProgress()
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const longText = `Long investigation note: ${'evidence line. '.repeat(60)}`.trim()
    expect(longText.length).toBeGreaterThan(800)
    mocks.streamSimpleWithAiHttpLogging.mockImplementation(async () => {
      const agent = MockAgent.instances.at(-1)
      const message = {
        role: 'assistant',
        content: [
          { type: 'text', text: longText },
          { type: 'toolCall', id: 'report-tool-long', name: 'grep_files', arguments: { query: 'runSubagent' } },
        ],
        timestamp: Date.now(),
      }
      agent.state.messages.push(message)
      await agent.emit({ type: 'message_end', message })
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-failure-report-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const error = await runSubagent.execute(
        'tool-call-failure-report',
        { subagent: 'explore', task: 'Inspect until failure.' },
        new AbortController().signal,
      ).then(undefined, (caught) => caught)

      expect(error.message).toContain('controlled subagent stream failure\n\nWork done by subagent explore before failure:')
      expect(error.message).toContain('Tool calls (2):')
      expect(error.message).toContain('Assistant output during the run (2 messages):')
      expect(error.message).toContain(longText)
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('aborts a hanging subagent with its parent run', async () => {
    MockAgent.configureHangingPrompts()
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('subagent-parent-abort-workspace', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })
    const parentController = new AbortController()

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const resultPromise = runSubagent.execute(
        'tool-call-parent-abort',
        { subagent: 'explore', task: 'Keep inspecting.' },
        parentController.signal,
      )
      const rejection = resultPromise.then(undefined, (error) => error)
      const subagent = await MockAgent.promptStarted

      parentController.abort()

      const error = await rejection
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe('Subagent explore aborted with parent run. Progress before abort: 0 tool calls.')
      expect(error.quickforgeSubagentDetails).toMatchObject({
        subagent: 'explore',
        toolCallId: 'tool-call-parent-abort',
        aborted: true,
        toolCalls: 0,
        messages: [],
      })
      expect(error.quickforgeSubagentDetails.timedOut).toBeUndefined()

      const injected = await session.agent.options.afterToolCall({ toolCall: { id: 'tool-call-parent-abort', name: 'run_subagent' }, isError: true })
      expect(injected).toEqual({ details: expect.objectContaining({ aborted: true, subagent: 'explore' }) })
      expect(await session.agent.options.afterToolCall({ toolCall: { id: 'tool-call-parent-abort', name: 'run_subagent' }, isError: true })).toBeUndefined()

      expect(subagent.abortCount).toBe(1)
      const lifecycle = mocks.logger.warn.mock.calls
        .map(([, fields]) => fields)
        .filter((fields) => fields?.toolCallId === 'tool-call-parent-abort')
      expect(lifecycle.map((fields) => fields.lifecycleEvent)).toEqual([
        'parent_aborted',
        'settled_after_abort',
        'failed',
      ])
      expect(lifecycle[1]).toMatchObject({ abortReason: 'parent_abort', outcome: 'resolved' })
    } finally {
      await destroyAgent(session.sessionId)
    }
  })
})
