import { describe, it, expect } from 'vitest'
import { subagentTool, workflowTool, globalMemoryTool, todoWriteTool, workspaceTools, createSkillTools } from '../../../server/tools/definitions.mjs'

describe('definitions', () => {
  describe('subagentTool', () => {
    it('has correct name', () => {
      expect(subagentTool.name).toBe('run_subagent')
    })

    it('has a label', () => {
      expect(subagentTool.label).toBeTruthy()
    })

    it('has a description', () => {
      expect(subagentTool.description).toBeTruthy()
      expect(typeof subagentTool.description).toBe('string')
    })

    it('prioritizes explore for repository discovery', () => {
      expect(subagentTool.description).toContain('Prefer explore')
      expect(subagentTool.description).toContain('locating files')
      expect(subagentTool.description).toContain('tracing call chains')
      expect(subagentTool.description).toContain('related tests/docs/wiki pages')
      expect(subagentTool.description).toContain('impact analysis')
      expect(subagentTool.description).toContain('Use general for bounded complex multi-step implementation')
    })

    it('has parameters with subagent and task', () => {
      const props = subagentTool.parameters.properties
      expect(props).toHaveProperty('subagent')
      expect(props).toHaveProperty('task')
    })
  })

  describe('workflowTool', () => {
    it('exposes the scripted orchestration contract and stays sequential', () => {
      expect(workflowTool.name).toBe('run_workflow')
      expect(workflowTool.executionMode).toBe('sequential')
      expect(workflowTool.description).toContain('agent(prompt, options?)')
      expect(workflowTool.description).toContain('tool(name, args?, options?)')
      expect(workflowTool.description).toContain('parallel(thunks)')
      expect(workflowTool.description).toContain('pipeline(items, ...stages)')
      expect(workflowTool.description).toContain('phase(title)')
      expect(workflowTool.description).toContain('return <JSON-serializable value>')
      expect(workflowTool.description).toContain('24 agents max')
      expect(workflowTool.description).toContain('64 tool calls max')
      expect(workflowTool.description).toContain('approval')
      expect(Object.keys(workflowTool.parameters.properties)).toEqual(['script', 'args', 'options'])
      expect(workflowTool.parameters.additionalProperties).toBe(false)
      expect(Object.keys(workflowTool.parameters.properties.options.properties)).toEqual([
        'maxAgents',
        'maxTools',
        'concurrency',
        'maxRuntimeMs',
      ])
    })
  })

  describe('globalMemoryTool', () => {
    it('is a write-only, sequential tool', () => {
      expect(globalMemoryTool.name).toBe('manage_global_memory')
      expect(globalMemoryTool.executionMode).toBe('sequential')
      expect(globalMemoryTool.description).toContain('MEMORY.md this session owns')
      expect(globalMemoryTool.description).toContain('the workspace copy that belongs to a bot')
      expect(globalMemoryTool.description).not.toContain('global MEMORY.md shared by all chats')
      expect(globalMemoryTool.description).toContain('proactively save durable preferences')
      expect(globalMemoryTool.description).toContain('current-task instructions')
      expect(globalMemoryTool.description).toContain('Do not force an update')
      expect(globalMemoryTool.description).toContain('deduplicate or update conflicting information')
      expect(globalMemoryTool.parameters.properties).not.toHaveProperty('action')
      expect(globalMemoryTool.parameters.required).toEqual(['markdown'])
      expect(globalMemoryTool.parameters.properties).toHaveProperty('markdown')
      expect(globalMemoryTool.parameters.properties).not.toHaveProperty('type')
      expect(globalMemoryTool.parameters.properties).not.toHaveProperty('id')
    })
  })

  describe('workspaceTools', () => {
    it('is an array', () => {
      expect(Array.isArray(workspaceTools)).toBe(true)
    })

    it('includes all expected tool names', () => {
      const names = workspaceTools.map((t) => t.name)
      expect(names).toContain('run_subagent')
      expect(names).toContain('run_workflow')
      expect(names).toContain('read_file')
      expect(names).toContain('grep_files')
      expect(names).toContain('write_file')
      expect(names).toContain('edit_file')
      expect(names).toContain('run_command')
      expect(names).toContain('present_files')
      expect(names).toContain('ask_user')
      expect(names).toContain('todo_write')
    })

    it('has exactly 10 tools', () => {
      expect(workspaceTools).toHaveLength(10)
    })

    it('keeps the memory note tools out of the workspace set', async () => {
      const { memoryNoteTools, MEMORY_NOTE_TOOL_NAMES } = await import('../../../server/tools/memory-notes.mjs')
      const names = memoryNoteTools.map((tool) => tool.name)
      expect(names).toEqual(['list_memory_notes', 'read_memory_note', 'write_memory_note', 'move_memory_note'])
      expect(MEMORY_NOTE_TOOL_NAMES).toEqual(names)
      expect(workspaceTools.map((tool) => tool.name)).not.toContain('recall_experience')
    })

    it('todo_write uses a strict bounded snapshot schema and sequential execution', () => {
      expect(todoWriteTool.name).toBe('todo_write')
      expect(todoWriteTool.executionMode).toBe('sequential')
      expect(todoWriteTool.description).toContain('non-trivial multi-step tasks')
      expect(todoWriteTool.description).toContain('complete latest todo snapshot')
      expect(todoWriteTool.description).toContain('Skip this tool for simple tasks')
      expect(todoWriteTool.description).toContain('must not be used to hide reasoning')
      expect(todoWriteTool.parameters.additionalProperties).toBe(false)
      expect(Object.keys(todoWriteTool.parameters.properties)).toEqual(['todos'])

      const todosSchema = todoWriteTool.parameters.properties.todos
      expect(todosSchema.maxItems).toBe(20)
      expect(todosSchema.minItems).toBeUndefined()
      expect(todosSchema.items.additionalProperties).toBe(false)
      expect(Object.keys(todosSchema.items.properties)).toEqual(['content', 'status'])
      expect(todosSchema.items.properties.content).toMatchObject({ minLength: 1, maxLength: 200 })
      expect(todosSchema.items.properties.status.anyOf.map((schema) => schema.const)).toEqual([
        'pending',
        'in_progress',
        'completed',
      ])
    })

    it('ask_user takes 1-4 questions with bounded options', () => {
      const askUser = workspaceTools.find((t) => t.name === 'ask_user')
      expect(askUser).toBeTruthy()
      expect(JSON.stringify(askUser.parameters)).toContain('"questions"')
      expect(JSON.stringify(askUser.parameters)).toContain('"multiSelect"')
      expect(JSON.stringify(askUser.parameters)).toContain('"allowCustom"')
    })

    it('each tool has name, label, description, and parameters', () => {
      for (const tool of workspaceTools) {
        expect(tool.name).toBeTruthy()
        expect(tool.label).toBeTruthy()
        expect(tool.description).toBeTruthy()
        expect(tool.parameters).toBeTruthy()
      }
    })

    it('present_files requires user-benefit intent and avoids routine code changes', () => {
      const tool = workspaceTools.find((t) => t.name === 'present_files')
      expect(tool.description).toContain('only when the user is likely to benefit')
      expect(tool.description).toContain('explicitly asks to view or review a file')
      expect(tool.description).toContain('Source code and configuration files should only be presented')
      expect(tool.description).toContain('Do not present routine implementation changes')
      expect(tool.description).toContain('large sets of modified files')
      expect(tool.description).toContain('Prefer a small, relevant selection')
      expect(tool.description).toContain('open in Reader')
      expect(tool.parameters.properties).toHaveProperty('defaultPreview')
      expect(tool.parameters.properties.files.items.anyOf[1].properties.preview.description).toContain('list it without opening')
    })

    it('write_file has executionMode sequential', () => {
      const wf = workspaceTools.find((t) => t.name === 'write_file')
      expect(wf.executionMode).toBe('sequential')
    })

    it('edit_file has executionMode sequential', () => {
      const ef = workspaceTools.find((t) => t.name === 'edit_file')
      expect(ef.executionMode).toBe('sequential')
    })

    it('run_command has executionMode sequential', () => {
      const rc = workspaceTools.find((t) => t.name === 'run_command')
      expect(rc.executionMode).toBe('sequential')
      expect(rc.parameters.properties).toHaveProperty('run_in_background')
      expect(rc.parameters.properties.timeoutMs.default).toBe(600000)
      expect(rc.parameters.properties.idleTimeoutMs.default).toBe(300000)
      expect(rc.description).toContain('task-notification')
    })

    it('read_file has path parameter', () => {
      const rf = workspaceTools.find((t) => t.name === 'read_file')
      expect(rf.parameters.properties).toHaveProperty('path')
    })

    it('grep_files has query parameter', () => {
      const gf = workspaceTools.find((t) => t.name === 'grep_files')
      expect(gf.parameters.properties).toHaveProperty('query')
    })

    it('edit_file has oldText and newText parameters', () => {
      const ef = workspaceTools.find((t) => t.name === 'edit_file')
      expect(ef.parameters.properties).toHaveProperty('oldText')
      expect(ef.parameters.properties).toHaveProperty('newText')
    })
  })

  describe('createSkillTools', () => {
    it('returns empty array when no skills are resolved', async () => {
      const result = await createSkillTools({ resolvedSkills: [] })
      expect(result).toEqual([])
    })

    it('always exposes the skill tools because quickforge-api is a required skill', async () => {
      const result = await createSkillTools()
      expect(result.map((tool) => tool.name)).toEqual(['activate_skill', 'read_skill_resource'])
      expect(result[0].parameters.properties.name.enum).toContain('quickforge-api')
    })
  })
})
