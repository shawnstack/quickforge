import { describe, expect, it } from 'vitest'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'
import {
  composeSubagentSystemPrompt,
  subagentDefinitions,
} from '../../server/subagents.mjs'

function getSubagentDefinition(name) {
  return subagentDefinitions.find((definition) => definition.name === name) ?? null
}

describe('subagent definitions', () => {
  it('allows Explore to run safe inspection commands without file mutation tools', () => {
    const explore = getSubagentDefinition('explore')

    expect(explore.allowedTools).toContain('read_file')
    expect(explore.allowedTools).toContain('grep_files')
    expect(explore.allowedTools).toContain('run_command')
    expect(explore.allowedTools).not.toContain('write_file')
    expect(explore.allowedTools).not.toContain('edit_file')
    expect(explore.allowFileMutations).toBe(false)
  })

  it('describes Explore as the preferred repository discovery subagent', () => {
    const explore = getSubagentDefinition('explore')
    const general = getSubagentDefinition('general')

    expect(explore.description).toContain('preferred subagent')
    expect(explore.description).toContain('file discovery')
    expect(explore.description).toContain('call-chain lookup')
    expect(explore.description).toContain('tests/docs/wiki discovery')
    expect(explore.description).toContain('impact analysis')
    expect(general.description).toContain('Prefer Explore for broad read-only repository discovery')
  })

  it('describes inherited capability tools dynamically, removes unavailable skills catalog, and avoids redundant unavailable-tool disclaimers', () => {
    const definition = getSubagentDefinition('explore')
    const disabled = composeSubagentSystemPrompt({ definition, parentSystemPrompt: '<available_skills>fake</available_skills>', effectiveAllowedTools: definition.allowedTools })
    expect(disabled).not.toContain('fake')
    expect(disabled).not.toContain('MCP tools are not available')
    expect(disabled).not.toContain('Agent Skill tools are not available')
    expect(disabled).not.toContain('run_subagent is not available')
    const enabled = composeSubagentSystemPrompt({ definition, parentSystemPrompt: '<available_skills>real</available_skills>', effectiveAllowedTools: [...definition.allowedTools, 'mcp__server__tool', 'activate_skill'] })
    expect(enabled).toContain('real')
    expect(enabled).toContain('mcp__server__tool')
    expect(enabled).toContain('Inherited MCP tools remain subject to the parent session approval/YOLO policy.')
  })

  it('does not give Explore conflicting command or output-structure instructions', () => {
    const prompt = composeSubagentSystemPrompt({
      definition: getSubagentDefinition('explore'),
      parentSystemPrompt: '',
      projectContext: { project: { name: 'test-project' }, workspaceRoot: '/workspace' },
    })

    expect(prompt).toContain('Allowed tools: read_file, grep_files, run_command, list_memory_notes, read_memory_note')
    expect(prompt).toContain('Read-only mode: use run_command only for safe inspection or diagnostic commands.')
    expect(prompt).not.toContain('Do not modify files or run commands.')
    expect(prompt).not.toContain('cannot modify files or run commands')
    expect(prompt).not.toContain('4. Suggested next steps')
  })

  it('lets built-in subagents read memory notes but never write them', () => {
    for (const name of ['explore', 'general']) {
      const definition = getSubagentDefinition(name)
      expect(definition.allowedTools).toContain('list_memory_notes')
      expect(definition.allowedTools).toContain('read_memory_note')
      expect(definition.allowedTools).not.toContain('write_memory_note')
      expect(definition.allowedTools).not.toContain('move_memory_note')
    }
  })

  it('tells note-reading subagents to open only the indexed notes', () => {
    const withNotes = composeSubagentSystemPrompt({
      definition: getSubagentDefinition('explore'),
      parentSystemPrompt: '',
    })
    expect(withNotes).toContain('do not browse those folders')

    const withoutNotes = composeSubagentSystemPrompt({
      definition: getSubagentDefinition('explore'),
      parentSystemPrompt: '',
      effectiveAllowedTools: ['read_file', 'grep_files'],
    })
    expect(withoutNotes).not.toContain('do not browse those folders')
  })

  it('constrains Explore systemPrompt to evidence-only research without solutioning', () => {
    const explore = getSubagentDefinition('explore')
    const prompt = explore.systemPrompt

    expect(prompt).toContain('grounded in evidence')
    expect(prompt).toContain('do not design solutions, propose code changes, or add implementation plans/next steps unless explicitly requested by the parent')
    expect(prompt).toContain('verified facts, reasonable inferences, and unknowns')
    expect(prompt).toContain('never present an inference as a verified fact')
  })

  it('strips parent prompt sections that subagents cannot use while keeping readable context', () => {
    const parentSystemPrompt = [
      '<workspace_context>ws</workspace_context>',
      '<memory_policy>write-policy</memory_policy>',
      '<bot_memory_policy>bot-write-policy</bot_memory_policy>',
      '<global_user_memory source="~/.quickforge/memory/MEMORY.md">Prefer Chinese</global_user_memory>',
      '<experiences>exp-block</experiences>',
      '<working_memory>notes-block</working_memory>',
      '<continuity>shift-block</continuity>',
      '<bot_identity>bot-block</bot_identity>',
      '<inline_cards>cards-block</inline_cards>',
      '<next_intents>next-intents-block</next_intents>',
      '<available_skills>skills-block</available_skills>',
      '<available_subagents>subagents-block</available_subagents>',
    ].join('\n\n')

    const explorePrompt = composeSubagentSystemPrompt({
      definition: getSubagentDefinition('explore'),
      parentSystemPrompt,
    })

    expect(explorePrompt).toContain('<workspace_context>ws</workspace_context>')
    expect(explorePrompt).toContain('Prefer Chinese')
    expect(explorePrompt).toContain('<experiences>exp-block</experiences>')
    expect(explorePrompt).toContain('<working_memory>notes-block</working_memory>')
    expect(explorePrompt).not.toContain('shift-block')
    expect(explorePrompt).not.toContain('bot-block')
    expect(explorePrompt).not.toContain('cards-block')
    expect(explorePrompt).not.toContain('next-intents-block')
    expect(explorePrompt).not.toContain('skills-block')
    expect(explorePrompt).not.toContain('subagents-block')
    expect(explorePrompt).not.toContain('write-policy')
    expect(explorePrompt).not.toContain('bot-write-policy')

    const noMemoryPrompt = composeSubagentSystemPrompt({
      definition: getSubagentDefinition('explore'),
      parentSystemPrompt,
      effectiveAllowedTools: ['read_file', 'grep_files'],
    })

    expect(noMemoryPrompt).toContain('Prefer Chinese')
    expect(noMemoryPrompt).not.toContain('exp-block')
    expect(noMemoryPrompt).not.toContain('notes-block')
    expect(noMemoryPrompt).not.toContain('write-policy')
  })

  it('never swallows project instructions or user memory when AGENTS.md mentions literal prompt tags', () => {
    const parentSystemPrompt = composeSystemPrompt({
      workspace: { id: 'p1', name: 'demo', root: '/workspace' },
      projectSources: [
        {
          source: 'AGENTS.md',
          content: 'Rule 1: do not delete <continuity> or <working_memory> rules by accident.\nRule 2: SURVIVING_AGENTS_TAIL_MARKER',
        },
      ],
      globalMemory: {
        enabled: true,
        source: '~/.quickforge/memory/MEMORY.md',
        content: 'SURVIVING_USER_MEMORY_MARKER',
      },
      workingMemory: {
        enabled: true,
        path: '/tmp/notes',
        displayPath: '~/.quickforge/memory/notes',
        prompt: 'Write it like a colleague note.',
        count: 2,
        highlights: ['SURVIVING_WORKING_HIGHLIGHT'],
      },
      enabledPluginFeatures: ['inline-cards'],
      nextIntentsPromptEnabled: true,
      skills: [{ name: 'quickforge-api', description: 'Local API' }],
      subagents: [{ name: 'explore', description: 'Explore', allowedTools: ['read_file'] }],
    })

    const explorePrompt = composeSubagentSystemPrompt({
      definition: getSubagentDefinition('explore'),
      parentSystemPrompt,
      projectContext: { project: { id: 'p1', name: 'demo' }, workspaceRoot: '/workspace' },
    })

    expect(explorePrompt).toContain('do not delete <continuity> or <working_memory> rules by accident.')
    expect(explorePrompt).toContain('SURVIVING_AGENTS_TAIL_MARKER')
    expect(explorePrompt).toContain('SURVIVING_USER_MEMORY_MARKER')
    expect(explorePrompt).toContain('SURVIVING_WORKING_HIGHLIGHT')
    expect(explorePrompt).not.toContain('</continuity>')
    expect(explorePrompt).not.toContain('schedule a `[自约]` shift')
    expect(explorePrompt).not.toContain('<inline_cards>')
    expect(explorePrompt).not.toContain('<next_intents>')
    expect(explorePrompt).not.toContain('<available_subagents>')
    expect(explorePrompt).not.toContain('<available_skills>')
    expect(explorePrompt).not.toContain('How to write a note:')
    expect(explorePrompt).not.toContain('write_memory_note')
    expect(explorePrompt).not.toContain('One note per file;')
    expect(explorePrompt).not.toContain('when finishing, write or update a note')
    expect(explorePrompt).toContain('Before starting: when prior context may help')
    expect(explorePrompt).not.toContain('run_in_background: true')
    expect(explorePrompt).not.toContain('Confirm with the user before high-impact')
    expect(explorePrompt).toContain('never use run_command with run_in_background')
    expect(explorePrompt).not.toContain('\nWorkspace context:\n')
  })
})
