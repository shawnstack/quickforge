import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-agent-profiles-store-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
})

afterEach(async () => {
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('managed custom agent markdown profiles', () => {
  it('creates custom agents as markdown files under the user agents directory', async () => {
    const { createCustomAgentProfile, getAgentProfile } = await import('../../server/agent-profiles.mjs')
    const { userAgentsDir } = await import('../../server/storage.mjs')

    const created = await createCustomAgentProfile({
      name: 'reviewer',
      label: 'Reviewer',
      description: 'Review changes',
      systemPrompt: 'Review the change.',
      allowedTools: ['read_file', 'grep_files'],
      capabilityPolicy: 'review-only',
      enabledAsSubagent: true,
      thinkingLevel: 'high',
      allowMcpTools: true,
      allowAgentSkills: true,
    })

    expect(created.source).toBe('user')
    expect(created.readonly).toBe(false)
    const file = path.join(userAgentsDir, 'reviewer.md')
    const markdown = await readFile(file, 'utf8')
    expect(markdown).toContain('name: reviewer')
    expect(markdown).toContain('managedBy: quickforge')
    expect(markdown).toContain('readonly: false')
    expect(markdown).toContain('thinking-level: high')
    expect(markdown).toContain('allow-mcp-tools: true')
    expect(markdown).toContain('allow-agent-skills: true')

    const loaded = await getAgentProfile(created.id)
    expect(loaded).toMatchObject({ name: 'reviewer', source: 'user', readonly: false, thinkingLevel: 'high', allowMcpTools: true, allowAgentSkills: true })
  })

  it('updates, renames, and deletes managed markdown agents', async () => {
    const { createCustomAgentProfile, deleteCustomAgentProfile, getAgentProfile, updateCustomAgentProfile } = await import('../../server/agent-profiles.mjs')
    const { userAgentsDir } = await import('../../server/storage.mjs')

    const created = await createCustomAgentProfile({
      name: 'writer',
      label: 'Writer',
      systemPrompt: 'Write docs.',
      allowedTools: ['read_file', 'grep_files'],
      capabilityPolicy: 'review-only',
    })

    const updated = await updateCustomAgentProfile(created.id, {
      name: 'doc-writer',
      label: 'Docs Writer',
      systemPrompt: 'Write better docs.',
      allowedTools: ['read_file', 'grep_files'],
      capabilityPolicy: 'review-only',
    })

    expect(updated.id).toBe(created.id)
    await expect(readFile(path.join(userAgentsDir, 'writer.md'), 'utf8')).rejects.toThrow()
    expect(await readFile(path.join(userAgentsDir, 'doc-writer.md'), 'utf8')).toContain('Write better docs.')
    expect((await getAgentProfile(created.id)).name).toBe('doc-writer')

    await deleteCustomAgentProfile(created.id)
    await expect(readFile(path.join(userAgentsDir, 'doc-writer.md'), 'utf8')).rejects.toThrow()
  })

  it('migrates legacy custom-agents store to managed markdown once and preserves ids', async () => {
    const { writeStore } = await import('../../server/storage.mjs')
    const legacy = {
      'agent-legacy': {
        id: 'agent-legacy',
        name: 'legacy-reviewer',
        label: 'Legacy Reviewer',
        description: 'Legacy store profile',
        systemPrompt: 'Legacy prompt.',
        allowedTools: ['read_file', 'grep_files'],
        capabilityPolicy: 'review-only',
        maxRuntimeMs: 1800000,
        maxToolCalls: 300,
        enabledAsSubagent: true,
        source: 'store',
        readonly: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    }
    await writeStore('custom-agents', legacy)

    const { getAgentProfile, listAgentProfiles } = await import('../../server/agent-profiles.mjs')
    const { userAgentsDir } = await import('../../server/storage.mjs')
    await listAgentProfiles({ includeDisabled: true })

    const file = path.join(userAgentsDir, 'legacy-reviewer.md')
    const markdown = await readFile(file, 'utf8')
    expect(markdown).toContain('id: "agent-legacy"')
    expect(markdown).toContain('name: legacy-reviewer')
    expect(await readFile(path.join(userAgentsDir, '.custom-agents-migrated.json'), 'utf8')).toContain('agent-legacy')
    const loaded = await getAgentProfile('agent-legacy')
    expect(loaded).toMatchObject({ id: 'agent-legacy', name: 'legacy-reviewer', readonly: false })
  })

  it('persists model-only overrides for built-in agents', async () => {
    const { getAgentProfile, updateBuiltinAgentModelOverride } = await import('../../server/agent-profiles.mjs')
    const { writeStore } = await import('../../server/storage.mjs')
    const model = {
      provider: 'mock',
      id: 'reasoning-model',
      api: 'mock-api',
      baseUrl: 'http://mock.local',
      reasoning: true,
    }
    await writeStore('custom-providers', { mock: { models: [model] } })

    const updated = await updateBuiltinAgentModelOverride('explore', {
      mode: 'fixed',
      provider: 'mock',
      modelId: 'reasoning-model',
      api: 'mock-api',
      baseUrl: 'http://mock.local',
    })

    expect(updated).toMatchObject({ builtin: true, thinkingLevel: 'inherit', model: { mode: 'fixed', provider: 'mock', modelId: 'reasoning-model' } })
    expect(await getAgentProfile('explore')).toMatchObject({ model: { mode: 'fixed', provider: 'mock', modelId: 'reasoning-model' } })

    await updateBuiltinAgentModelOverride('explore', { mode: 'inherit' })
    expect(await getAgentProfile('explore')).toMatchObject({ model: { mode: 'inherit' } })
  })

  it('persists capability overrides for built-in agents without changing other fields', async () => {
    const { getAgentProfile, updateBuiltinAgentOverrides } = await import('../../server/agent-profiles.mjs')
    const updated = await updateBuiltinAgentOverrides('explore', { allowMcpTools: true, allowAgentSkills: true })
    expect(updated).toMatchObject({ builtin: true, allowMcpTools: true, allowAgentSkills: true, allowedTools: ['read_file', 'grep_files', 'run_command', 'list_memory_notes', 'read_memory_note'] })
    expect(await getAgentProfile('explore')).toMatchObject({ allowMcpTools: true, allowAgentSkills: true })
    await updateBuiltinAgentOverrides('explore', { allowMcpTools: false, allowAgentSkills: false })
  })

  it('persists model and thinking-level overrides for built-in agents in one update', async () => {
    const { getAgentProfile, updateBuiltinAgentOverrides } = await import('../../server/agent-profiles.mjs')
    const { writeStore } = await import('../../server/storage.mjs')
    const model = {
      provider: 'mock',
      id: 'reasoning-model',
      api: 'mock-api',
      baseUrl: 'http://mock.local',
      reasoning: true,
    }
    await writeStore('custom-providers', { mock: { models: [model] } })

    const updated = await updateBuiltinAgentOverrides('general', {
      model: {
        mode: 'fixed',
        provider: 'mock',
        modelId: 'reasoning-model',
        api: 'mock-api',
        baseUrl: 'http://mock.local',
      },
      thinkingLevel: 'high',
    })

    expect(updated).toMatchObject({ builtin: true, thinkingLevel: 'high', model: { mode: 'fixed', provider: 'mock', modelId: 'reasoning-model' } })
    expect(await getAgentProfile('general')).toMatchObject({ builtin: true, thinkingLevel: 'high', model: { mode: 'fixed', provider: 'mock', modelId: 'reasoning-model' } })

    await updateBuiltinAgentOverrides('general', { thinkingLevel: 'inherit' })
    const restored = await getAgentProfile('general')
    expect(restored.thinkingLevel).toBe('inherit')
    expect(restored.model).toMatchObject({ mode: 'fixed', provider: 'mock', modelId: 'reasoning-model' })
  })

  it('reflects built-in thinking-level overrides in the API snapshot', async () => {
    const { agentProfileSnapshot, getAgentProfile, updateBuiltinAgentOverrides } = await import('../../server/agent-profiles.mjs')

    await updateBuiltinAgentOverrides('explore', { thinkingLevel: 'medium' })
    const snapshot = agentProfileSnapshot(await getAgentProfile('explore'))
    expect(snapshot).toMatchObject({ builtin: true, readonly: true, thinkingLevel: 'medium', model: { mode: 'inherit' } })

    await updateBuiltinAgentOverrides('explore', { thinkingLevel: 'inherit' })
    expect(agentProfileSnapshot(await getAgentProfile('explore'))).toMatchObject({ thinkingLevel: 'inherit' })
  })

  it('rejects unsupported thinking levels for built-in agents', async () => {
    const { updateBuiltinAgentOverrides } = await import('../../server/agent-profiles.mjs')

    await expect(updateBuiltinAgentOverrides('explore', { thinkingLevel: 'ultra' })).rejects.toThrow('Unsupported agent thinking level')
  })

  it('does not load builtin subdirectory files as user profiles', async () => {
    const { userAgentsDir } = await import('../../server/storage.mjs')
    await mkdir(path.join(userAgentsDir, 'builtin'), { recursive: true })
    await writeFile(path.join(userAgentsDir, 'builtin', 'fake.md'), `---\nname: fake\n---\nFake.\n`)
    const { listAgentProfiles } = await import('../../server/agent-profiles.mjs')
    const profiles = await listAgentProfiles({ includeDisabled: true })
    expect(profiles.some((profile) => profile.name === 'fake')).toBe(false)
  })

  it('offers the read-only note tools to profiles when working memory is enabled', async () => {
    const { listAvailableAgentTools } = await import('../../server/agent-profiles.mjs')
    const { saveWorkingMemorySettings } = await import('../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: true })

    const names = (await listAvailableAgentTools()).map((tool) => tool.name)

    expect(names).toContain('list_memory_notes')
    expect(names).toContain('read_memory_note')
    expect(names).not.toContain('write_memory_note')
    expect(names).not.toContain('move_memory_note')
  })

  it('hides every note tool from profiles while working memory is disabled', async () => {
    const { listAvailableAgentTools } = await import('../../server/agent-profiles.mjs')
    const { saveWorkingMemorySettings } = await import('../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: false })

    const names = (await listAvailableAgentTools()).map((tool) => tool.name)

    for (const noteTool of ['list_memory_notes', 'read_memory_note', 'write_memory_note', 'move_memory_note']) {
      expect(names).not.toContain(noteTool)
    }
    expect(names).toContain('read_file')
  })

  it('accepts note reads in every policy and rejects note writes', async () => {
    const { validateAgentProfileTools } = await import('../../server/agent-profile-schema.mjs')

    for (const policy of ['readonly-research', 'safe-validation', 'review-only', 'docs-edit', 'code-edit']) {
      expect(validateAgentProfileTools(['read_file', 'read_memory_note', 'list_memory_notes'], policy)).toBe(true)
    }
    expect(() => validateAgentProfileTools(['write_memory_note'], 'code-edit')).toThrow('Unsupported tool for custom agent')
  })

  it('preserves read-only memory tools when saving and reloading a custom markdown agent profile', async () => {
    const { createCustomAgentProfile, getAgentProfile } = await import('../../server/agent-profiles.mjs')
    const { saveWorkingMemorySettings } = await import('../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: true })

    await createCustomAgentProfile({
      name: 'memory-reader',
      label: 'Memory Reader',
      description: 'Reads workspace and memory notes',
      capabilityPolicy: 'review-only',
      allowedTools: ['read_file', 'list_memory_notes', 'read_memory_note'],
      systemPrompt: 'Inspect memory notes before answering.',
    })

    const reloaded = await getAgentProfile('memory-reader')
    expect(reloaded.allowedTools).toEqual(['read_file', 'list_memory_notes', 'read_memory_note'])
  })

  it('re-infers capabilityPolicy when updating allowedTools without an explicit capabilityPolicy', async () => {
    const { createCustomAgentProfile, getAgentProfile, updateCustomAgentProfile } = await import('../../server/agent-profiles.mjs')

    const created = await createCustomAgentProfile({
      name: 'expandable',
      label: 'Expandable Agent',
      systemPrompt: 'Start read-only.',
      allowedTools: ['read_file', 'grep_files'],
    })
    expect(created.capabilityPolicy).toBe('review-only')

    const withCommand = await updateCustomAgentProfile(created.id, {
      allowedTools: ['read_file', 'grep_files', 'run_command'],
    })
    expect(withCommand.capabilityPolicy).toBe('readonly-research')
    expect(withCommand.allowedTools).toEqual(['read_file', 'grep_files', 'run_command'])

    const withEdit = await updateCustomAgentProfile(created.id, {
      allowedTools: ['read_file', 'grep_files', 'run_command', 'write_file', 'edit_file'],
    })
    expect(withEdit.capabilityPolicy).toBe('code-edit')
    expect((await getAgentProfile(created.id))).toMatchObject({
      capabilityPolicy: 'code-edit',
      allowedTools: ['read_file', 'grep_files', 'run_command', 'write_file', 'edit_file'],
    })
  })

  it('preserves existing capabilityPolicy on non-tool updates and enforces explicit capabilityPolicy mismatches', async () => {
    const { createCustomAgentProfile, updateCustomAgentProfile } = await import('../../server/agent-profiles.mjs')

    const created = await createCustomAgentProfile({
      name: 'validator',
      label: 'Validator',
      systemPrompt: 'Validate.',
      allowedTools: ['read_file', 'grep_files', 'run_command'],
      capabilityPolicy: 'safe-validation',
    })

    const toggled = await updateCustomAgentProfile(created.id, { enabledAsSubagent: false })
    expect(toggled.capabilityPolicy).toBe('safe-validation')
    expect(toggled.enabledAsSubagent).toBe(false)

    await expect(updateCustomAgentProfile(created.id, {
      allowedTools: ['read_file', 'write_file'],
      capabilityPolicy: 'review-only',
    })).rejects.toThrow('Tool write_file is not allowed by capability policy review-only')
  })

  it('persists and reloads managed custom agents created with an empty system prompt', async () => {
    const { createCustomAgentProfile, getAgentProfile, listAgentProfiles } = await import('../../server/agent-profiles.mjs')

    const created = await createCustomAgentProfile({
      name: 'blank-prompt',
      label: 'Blank Prompt',
      systemPrompt: '',
      allowedTools: ['read_file', 'write_file'],
    })

    const loaded = await getAgentProfile(created.id)
    expect(loaded).toMatchObject({
      id: created.id,
      name: 'blank-prompt',
      systemPrompt: '',
      capabilityPolicy: 'code-edit',
      allowedTools: ['read_file', 'write_file'],
    })
    const all = await listAgentProfiles({ includeDisabled: true })
    expect(all.some((profile) => profile.id === created.id)).toBe(true)
  })
})
