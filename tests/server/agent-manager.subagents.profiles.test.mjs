import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { MockAgent, setupSubagentTestEnvironment } from './helpers/agent-manager-subagents-test-helpers.mjs'

describe('agent manager subagent profiles and tool inheritance', () => {
  const env = setupSubagentTestEnvironment()

  it('creates a temporary subagent markdown profile and runs it with inherited model', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const parentModel = { provider: 'mock', id: 'mock-model', api: 'mock-api', baseUrl: 'http://mock.local' }
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const { tempAgentsDir } = await import('../../server/storage.mjs')
    const session = await createAgent('temporary-subagent-workspace', {
      scope: 'global',
      model: parentModel,
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const result = await runSubagent.execute(
        'tool-call-temp',
        {
          subagent: {
            type: 'temporary',
            name: 'test-finder',
            label: 'Test Finder',
            description: 'Find tests',
            instructions: 'Only find relevant tests.',
          },
          task: 'Find tests.',
        },
        new AbortController().signal,
      )

      expect(result.content[0].text).toBe('mock subagent completed')
      expect(result.details.subagent).toBe('test-finder')
      expect(result.details.lifecycle).toBe('temporary')
      expect(result.details.model).toMatchObject({ mode: 'inherit', inherited: true })
      expect(result.details.model.provider).toBe('mock')
      expect(result.details.model.id).toBe('mock-model')
      expect(result.details.thinkingLevel).toBe('off')
      expect(result.details.profilePath).toContain(tempAgentsDir)
      const markdown = await readFile(result.details.profilePath, 'utf8')
      expect(markdown).toContain('name: test-finder')
      expect(markdown).toContain('source: temporary')
      expect(markdown).toContain('model:\n  mode: inherit')
      const subagentInstance = MockAgent.instances.at(-1)
      expect(subagentInstance.state.model).toBe(parentModel)
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('uses profile thinking levels and disables thinking for non-reasoning models', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const parentModel = { provider: 'mock', id: 'parent-model', reasoning: true }
    const fixedModel = { provider: 'mock', id: 'fixed-model', api: 'mock-api', baseUrl: 'http://mock.local', reasoning: true }
    const plainModel = { provider: 'mock', id: 'plain-model', api: 'mock-api', baseUrl: 'http://mock.local', reasoning: false }
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    const { createCustomAgentProfile } = await import('../../server/agent-profiles.mjs')
    const { writeStore } = await import('../../server/storage.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)
    await writeStore('custom-providers', { mock: { models: [fixedModel, plainModel] } })
    await createCustomAgentProfile({
      name: 'deep-review',
      label: 'Deep Review',
      systemPrompt: 'Review deeply.',
      allowedTools: ['read_file', 'grep_files'],
      capabilityPolicy: 'review-only',
      thinkingLevel: 'high',
      model: { mode: 'fixed', provider: 'mock', modelId: 'fixed-model', api: 'mock-api', baseUrl: 'http://mock.local' },
    })
    await createCustomAgentProfile({
      name: 'plain-review',
      label: 'Plain Review',
      systemPrompt: 'Review plainly.',
      allowedTools: ['read_file', 'grep_files'],
      capabilityPolicy: 'review-only',
      thinkingLevel: 'high',
      model: { mode: 'fixed', provider: 'mock', modelId: 'plain-model', api: 'mock-api', baseUrl: 'http://mock.local' },
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('profile-thinking-workspace', {
      scope: 'global',
      model: parentModel,
      thinkingLevel: 'medium',
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      const deepResult = await runSubagent.execute('tool-call-deep', { subagent: 'deep-review', task: 'Review.' }, new AbortController().signal)
      expect(MockAgent.instances.at(-1).state).toMatchObject({ model: fixedModel, thinkingLevel: 'high' })
      expect(deepResult.details).toMatchObject({
        thinkingLevel: 'high',
        model: { mode: 'fixed', provider: 'mock', id: 'fixed-model' },
      })

      await runSubagent.execute('tool-call-plain', { subagent: 'plain-review', task: 'Review.' }, new AbortController().signal)
      expect(MockAgent.instances.at(-1).state).toMatchObject({ model: plainModel, thinkingLevel: 'off' })
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('consumes builtin explore/general thinking level overrides in runSubagent', async () => {
    const workspaceRoot = path.join(env.tmpDir, 'workspace')
    const parentModel = { provider: 'mock', id: 'parent-model', api: 'mock-api', baseUrl: 'http://mock.local', reasoning: true }
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    const { writeStore } = await import('../../server/storage.mjs')
    setDefaultWorkspaceRoot(workspaceRoot)
    await writeStore('agent-profile-overrides', {
      explore: { thinkingLevel: 'high' },
      general: { thinkingLevel: 'inherit' },
    })

    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    const session = await createAgent('builtin-thinking-overrides-workspace', {
      scope: 'global',
      model: parentModel,
      thinkingLevel: 'medium',
      systemPrompt: '',
      idleRetention: 'always',
    })

    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      expect(runSubagent).toBeTruthy()

      await runSubagent.execute('tool-call-builtin-explore', { subagent: 'explore', task: 'Inspect the workspace.' }, new AbortController().signal)
      expect(MockAgent.instances.at(-1).state).toMatchObject({ model: parentModel, thinkingLevel: 'high' })

      await runSubagent.execute('tool-call-builtin-general', { subagent: 'general', task: 'Implement the fix.' }, new AbortController().signal)
      expect(MockAgent.instances.at(-1).state).toMatchObject({ model: parentModel, thinkingLevel: 'medium' })
    } finally {
      await destroyAgent(session.sessionId)
    }
  })

  it('inherits only the parent MCP tool intersection when enabled and keeps it disabled by default', async () => {
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    const { writeStore } = await import('../../server/storage.mjs')
    const { createAgent, destroyAgent } = await import('../../server/agent-manager.mjs')
    setDefaultWorkspaceRoot(path.join(env.tmpDir, 'workspace'))

    const session = await createAgent('subagent-mcp-inheritance', {
      scope: 'global',
      model: { provider: 'mock', model: 'mock-model' },
      systemPrompt: '',
      idleRetention: 'always',
    })
    try {
      const runSubagent = session.agent.state.tools.find((tool) => tool.name === 'run_subagent')
      session.agent.state.tools = [
        runSubagent,
        { name: 'read_file' },
        { name: 'mcp__parent__visible' },
        { name: 'activate_skill' },
      ]
      await runSubagentFallback(session, 'subagent-mcp-disabled')
      expect(MockAgent.instances.at(-1).state.tools.map((tool) => tool.name)).not.toContain('mcp__parent__visible')

      await writeStore('agent-profile-overrides', { explore: { allowMcpTools: true } })
      await runSubagentFallback(session, 'subagent-mcp-enabled')
      const inheritedNames = MockAgent.instances.at(-1).state.tools.map((tool) => tool.name)
      expect(inheritedNames).toContain('mcp__parent__visible')
      expect(inheritedNames).not.toContain('mcp__global__extra')
    } finally {
      await destroyAgent(session.sessionId)
    }

    async function runSubagentFallback(parent, toolCallId) {
      const tool = parent.agent.state.tools.find((item) => item.name === 'run_subagent')
      return tool.execute(toolCallId, { subagent: 'explore', task: 'Inspect the workspace.' }, new AbortController().signal)
    }
  })
})
