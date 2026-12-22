import { Type } from 'typebox'
import { loadSelectedGlobalSkills, loadSelectedProjectSkills, mergeSkills } from '../skills.mjs'

const temporarySubagentSchema = Type.Object({
  type: Type.Literal('temporary'),
  name: Type.String({ description: 'Lowercase ASCII identifier.' }),
  label: Type.Optional(Type.String({ description: 'Display name.' })),
  description: Type.Optional(Type.String({ description: 'Short role summary.' })),
  instructions: Type.String({ description: 'System instructions for the subagent.' }),
  capabilityPolicy: Type.Optional(Type.String({ description: 'Capability policy (default: readonly-research).' })),
  tools: Type.Optional(Type.Array(Type.String({ description: 'Built-in tool names, constrained by capabilityPolicy.' }))),
  model: Type.Optional(Type.Any({ description: 'Model ref; omit or { mode: "inherit" } to inherit parent model.' })),
  maxRuntimeMs: Type.Optional(Type.Number({ description: 'Max runtime in ms.' })),
  maxToolCalls: Type.Optional(Type.Number({ description: 'Max tool-call budget.' })),
  allowMcpTools: Type.Optional(Type.Boolean({ description: 'Inherit parent MCP tools.' })),
  allowAgentSkills: Type.Optional(Type.Boolean({ description: 'Inherit parent Agent Skills.' })),
})

export const subagentTool = {
  name: 'run_subagent',
  label: 'Run subagent',
  description: 'Delegate a bounded task to an enabled Agent Profile (such as explore, general, or custom profiles) or an inline temporary spec. Prefer explore for broad read-only repository discovery, general for bounded multi-step work, and run_workflow when a task needs several independent delegations or staged pipelines.',
  parameters: Type.Object({
    subagent: Type.Union([
      Type.String({ description: 'Agent Profile name.' }),
      temporarySubagentSchema,
    ], { description: 'Agent Profile name or an inline temporary subagent spec.' }),
    task: Type.String({ description: 'Concrete, bounded task for the subagent.' }),
    context: Type.Optional(Type.String({ description: 'Focused context from the parent conversation or plan.' })),
    expectedOutput: Type.Optional(Type.String({ description: 'Output requirements for the result.' })),
    isolation: Type.Optional(Type.Union([Type.Literal('worktree')], {
      description: 'Set to "worktree" to run the subagent in an isolated temporary Git worktree. Kept if it produces changes/commits (returning path and branch); auto-cleaned if unchanged.',
    })),
  }),
}

export const workflowTool = {
  name: 'run_workflow',
  label: 'Run workflow',
  description: `Orchestrate multiple subagents and tools from a JavaScript async function body ending with "return <JSON-serializable value>". Use for fan-out research or staged pipelines; use run_subagent for a single delegation.

Hooks:
- agent(prompt, options?) -> final text or null on failure. options: label, phase, profile ("general" default, "explore", or enabled custom profile), context, expectedOutput, schema (JSON Schema; returns validated object), maxRuntimeMs, maxToolCalls, model, isolation ("worktree" to run in an isolated temporary Git worktree).
- tool(name, args?, options?) -> tool text result or null on failure. options: label, phase. Supports workspace, present_files, skill, and MCP/plugin tools; excludes ask_user, todo_write, memory, subagent/workflow tools, and run_command with run_in_background.
- parallel(thunks) -> results in input order (throwing thunk resolves null).
- pipeline(items, ...stages) -> runs each item independently through stage(prev, item, index) (throwing stage yields null and skips remaining stages).
- phase(title), log(message), args (JSON input).
Rules: sandboxed (no Node/fs/network/timers/console/process APIs), deterministic, max 20 KB. Quota defaults (overridable via options): 24 agents, 64 tool calls, 4 concurrent, 1h total. In default access mode, the script requires upfront approval and steps run sequentially under normal tool approval; full access runs concurrently.`,
  parameters: Type.Object({
    script: Type.String({ description: 'Async function body using workflow hooks and ending with return <JSON-serializable value>.' }),
    args: Type.Optional(Type.Any({ description: 'JSON input exposed as args.' })),
    options: Type.Optional(Type.Object({
      maxAgents: Type.Optional(Type.Number({ description: 'Max agent() calls (1-64, default 24).' })),
      maxTools: Type.Optional(Type.Number({ description: 'Max tool() calls (1-128, default 64).' })),
      concurrency: Type.Optional(Type.Number({ description: 'Max concurrent steps (1-8, default 4).' })),
      maxRuntimeMs: Type.Optional(Type.Number({ description: 'Overall deadline in ms (1000-7200000, default 3600000).' })),
    }, { additionalProperties: false })),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const globalMemoryTool = {
  name: 'manage_global_memory',
  label: 'Manage global memory',
  description: 'Replace the complete MEMORY.md this session owns (global user memory, or a bot workspace MEMORY.md) with free-form Markdown. Current content is already in the system prompt (<global_user_memory> or <bot_memory>) — never call this tool to read it. Follow the active memory policy: update only on meaningful changes, deduplicate/resolve conflicts, preserve unrelated content, and never store secrets.',
  parameters: Type.Object({
    markdown: Type.String({ description: 'Complete MEMORY.md content, saved exactly as provided.' }),
  }),
  executionMode: 'sequential',
}

export {
  memoryNoteTools,
  listMemoryNotesTool,
  readMemoryNoteTool,
  writeMemoryNoteTool,
  moveMemoryNoteTool,
  MEMORY_NOTE_TOOL_NAMES,
} from './memory-notes.mjs'

export const askUserTool = {
  name: 'ask_user',
  label: 'Ask user',
  description: 'Ask the user one or more questions (up to 4) and wait for their answers before continuing. Use this when you need the user to choose between approaches, confirm a direction, or supply information you cannot infer. Questions should be self-contained; each question offers 2-4 options and the user may answer with free-form text instead. All questions are answered together, then the run resumes.',
  parameters: Type.Object({
    questions: Type.Array(Type.Object({
      question: Type.String({ minLength: 1, maxLength: 1000, description: 'Complete, self-contained question text.' }),
      options: Type.Optional(Type.Array(Type.Object({
        label: Type.String({ minLength: 1, maxLength: 200, description: 'Concise option label.' }),
        description: Type.Optional(Type.String({ maxLength: 400, description: 'Optional one-line explanation of the trade-off.' })),
      }, { additionalProperties: false }), { maxItems: 4, description: '2-4 concise options (single choice by default, or multiple when multiSelect is true).' })),
      multiSelect: Type.Optional(Type.Boolean({ description: 'Allow selecting multiple options.', default: false })),
      allowCustom: Type.Optional(Type.Boolean({ description: 'Allow a free-form answer instead of the options.', default: true })),
    }, { additionalProperties: false }), { minItems: 1, maxItems: 4, description: 'Questions asked together in one card; the user answers all of them in one pass.' }),
  }, { additionalProperties: false }),
}

export const todoWriteTool = {
  name: 'todo_write',
  label: 'Update todos',
  description: 'Keep a short current plan for non-trivial multi-step tasks. Send the complete latest todo snapshot on every call, including completed items; use an empty array to clear it. Skip this tool for simple tasks. This records task state only and must not be used to hide reasoning.',
  parameters: Type.Object({
    todos: Type.Array(Type.Object({
      content: Type.String({ minLength: 1, maxLength: 200, description: 'Concise todo item text.' }),
      status: Type.Union([
        Type.Literal('pending'),
        Type.Literal('in_progress'),
        Type.Literal('completed'),
      ], { description: 'Current todo status.' }),
    }, { additionalProperties: false }), { maxItems: 20, description: 'Full latest todo list (pass [] to clear).' }),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const goalReportTool = {
  name: 'goal_report',
  label: 'Report goal progress',
  description: 'Record the goal plan and its progress. Planning is read-only through the entire turn: submit action="plan" with verifiable criteria, scope and summary, then end the turn. Execution starts automatically after normal run end and durable persistence, without plan confirmation. Use action="progress" for evidence updates and action="blocked" with a concrete verification limitation or necessary question when unable to verify. The legacy action="needs_review" records blocked, never a fabricated pass or required human sign-off. Use action="complete" only when every required criterion has evidence bound to a real successful tool result (goal_report/todo_write/ask_user do not count). Completion requires normal run end and durable persistence. Goal has an iteration budget but no cumulative time limit; tool approvals, questions and individual tool timeouts remain in force.',
  parameters: Type.Object({
    action: Type.Union([
      Type.Literal('plan'),
      Type.Literal('progress'),
      Type.Literal('complete'),
      Type.Literal('blocked'),
      Type.Literal('needs_review'),
    ], { description: 'plan while planning; progress/blocked/needs_review/complete during execution.' }),
    summary: Type.String({ maxLength: 4000, description: 'Current plan or progress summary. Required for plan and progress.' }),
    criteria: Type.Optional(Type.Array(Type.Object({
      description: Type.String({ minLength: 1, maxLength: 500, description: 'Objectively verifiable acceptance criterion.' }),
      required: Type.Optional(Type.Boolean({ description: 'Required for completion. Defaults to true; use false for human-judgement criteria.' })),
    }, { additionalProperties: false }), { maxItems: 8, description: 'Complete acceptance criteria list (action="plan" only). Replaces the previous plan.' })),
    scope: Type.Optional(Type.Array(Type.String({ maxLength: 200 }), { maxItems: 20, description: 'Files/areas the work will touch (action="plan" only).' })),
    evidence: Type.Optional(Type.Array(Type.Object({
      id: Type.Optional(Type.String({ maxLength: 64, description: 'Stable id to reference from criterionUpdates in the same call. Server assigns one when omitted.' })),
      description: Type.String({ minLength: 1, maxLength: 500, description: 'What this evidence shows.' }),
      toolCallId: Type.String({ maxLength: 128, description: 'toolCallId of a successful tool result in this session.' }),
    }, { additionalProperties: false }), { maxItems: 40, description: 'New evidence to append.' })),
    criterionUpdates: Type.Optional(Type.Array(Type.Object({
      id: Type.String({ maxLength: 64, description: 'Criterion id from the plan.' }),
      status: Type.Union([
        Type.Literal('pending'),
        Type.Literal('passed'),
        Type.Literal('failed'),
        Type.Literal('needs_review'),
      ], { description: 'New criterion status. "passed" requires evidenceIds bound to successful tool results.' }),
      evidenceIds: Type.Optional(Type.Array(Type.String({ maxLength: 64 }), { maxItems: 40, description: 'Evidence ids proving this criterion.' })),
    }, { additionalProperties: false }), { maxItems: 8, description: 'Criterion status updates.' })),
    blocker: Type.Optional(Type.String({ maxLength: 1000, description: 'Concrete blocker (action="blocked" only).' })),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const workspaceTools = [
  subagentTool,
  workflowTool,
  askUserTool,
  todoWriteTool,
  {
    name: 'read_file',
    label: 'Read file',
    description: 'Read a UTF-8 text file inside the project bound to this chat, or an external file explicitly attached by the user in this session. Use offset and limit for large files.',
    parameters: Type.Object({
      path: Type.String({ description: 'File path relative to the workspace root, or an authorized absolute path.' }),
      offset: Type.Optional(Type.Number({ description: '1-based line offset.', default: 1 })),
      limit: Type.Optional(Type.Number({ description: 'Maximum number of lines to return.', default: 200 })),
    }),
  },
  {
    name: 'grep_files',
    label: 'Search files',
    description: 'Search project files using bundled ripgrep when available. Supports plain text, regex, glob filters, context lines, and file-only match output. Returns matching file paths and line numbers.',
    parameters: Type.Object({
      query: Type.String({ description: 'Plain text or regular expression to search for.' }),
      path: Type.Optional(Type.String({ description: 'Directory path relative to the workspace root. Defaults to .', default: '.' })),
      regex: Type.Optional(Type.Boolean({ description: 'Treat query as a regular expression.', default: false })),
      caseSensitive: Type.Optional(Type.Boolean({ description: 'Use case-sensitive matching.', default: false })),
      limit: Type.Optional(Type.Number({ description: 'Maximum matches to return.', default: 200 })),
      glob: Type.Optional(Type.Array(Type.String({ description: 'Ripgrep glob patterns, for example ["*.ts", "*.tsx", "!docs/**"].' }))),
      context: Type.Optional(Type.Number({ description: 'Context lines before and after each match.', default: 0 })),
      beforeContext: Type.Optional(Type.Number({ description: 'Context lines before each match.', default: 0 })),
      afterContext: Type.Optional(Type.Number({ description: 'Context lines after each match.', default: 0 })),
      filesWithMatches: Type.Optional(Type.Boolean({ description: 'Only return file paths that contain matches.', default: false })),
      respectGitIgnore: Type.Optional(Type.Boolean({ description: 'Respect .gitignore and ripgrep ignore rules. Defaults to false (includes ignored files).', default: false })),
    }),
  },
  {
    name: 'write_file',
    label: 'Write file',
    description: 'Create or overwrite a UTF-8 text file inside the project bound to this chat.',
    parameters: Type.Object({
      path: Type.String({ description: 'File path relative to the workspace root.' }),
      content: Type.String({ description: 'Complete file content to write.' }),
    }),
    executionMode: 'sequential',
  },
  {
    name: 'edit_file',
    label: 'Edit file',
    description: 'Edit a text file in the project bound to this chat by replacing exact text. oldText must match exactly once.',
    parameters: Type.Object({
      path: Type.String({ description: 'File path relative to the workspace root.' }),
      oldText: Type.String({ description: 'Exact existing text to replace. Must be unique in the file.' }),
      newText: Type.String({ description: 'Replacement text.' }),
    }),
    executionMode: 'sequential',
  },
  {
    name: 'run_command',
    label: 'Run command',
    description: 'Run a shell command in the project workspace for lint, build, tests, git, or diagnostics. Set run_in_background: true for long-running or blocking commands (never use shell backgrounding).',
    parameters: Type.Object({
      command: Type.String({ description: 'Command to execute in the workspace.' }),
      timeoutMs: Type.Optional(Type.Number({ description: 'Total timeout in ms (1000-3600000, default 600000). Ignored when run_in_background is true.', default: 600000 })),
      idleTimeoutMs: Type.Optional(Type.Number({ description: 'Inactivity timeout in ms (1000-3600000 or 0 to disable, default 300000). Ignored when run_in_background is true.', default: 300000 })),
      description: Type.Optional(Type.String({ description: 'Short explanation of why this command is being run.' })),
      run_in_background: Type.Optional(Type.Boolean({ description: 'Run detached and return immediately with an output file; continues across turns and delivers a task-notification on exit. Defaults to false.', default: false })),
    }),
    executionMode: 'sequential',
  },
  {
    name: 'present_files',
    label: 'Present files',
    description: 'Present AI-produced deliverable files (visual outputs, reports, documents, generated assets) when direct inspection helps the user, or when the user explicitly asks to view/review a file. Do not present routine code/config edits, test files, or large sets of modified files; keep selections small and relevant.',
    parameters: Type.Object({
      files: Type.Array(Type.Union([
        Type.String({ description: 'File path relative to the workspace root.' }),
        Type.Object({
          path: Type.String({ description: 'File path relative to the workspace root.' }),
          title: Type.Optional(Type.String({ description: 'Display title.' })),
          description: Type.Optional(Type.String({ description: 'Short description shown in artifact lists.' })),
          kind: Type.Optional(Type.String({ description: 'File kind hint (html, image, markdown, code, pdf, docx, excel, pptx).' })),
          preview: Type.Optional(Type.Boolean({ description: 'Allow auto-opening preview (set false to list it without opening).' })),
        }),
      ]), { description: 'Artifact files to present.' }),
      defaultPreview: Type.Optional(Type.String({ description: 'File path to open as the default preview when presenting multiple files.' })),
    }),
  },
]

function activeSkillSchema(skills) {
  const names = skills.map((skill) => skill.name).filter(Boolean)
  return names.length ? Type.String({ enum: names }) : Type.String()
}

/**
 * Build the `activate_skill` / `read_skill_resource` definitions.
 *
 * `config.resolvedSkills` lets a caller that already loaded the active skill
 * lists (see `loadSkillToolContext`) reuse them: both paths scan the same
 * skill directories, and scanning them twice per agent creation was pure
 * duplicated IO. Pass the merged list to skip the scan entirely.
 */
export async function createSkillTools(config = {}) {
  const skills = config.resolvedSkills ?? mergeSkills(
    await loadSelectedGlobalSkills(config.globalSkillNames),
    config.workspaceRoot ? await loadSelectedProjectSkills(config.projectSkillNames, config.workspaceRoot) : [],
  )
  if (skills.length === 0) return []

  const skillNameSchema = activeSkillSchema(skills)
  return [
    {
      name: 'activate_skill',
      label: 'Activate skill',
      description: 'Load the full instructions for an enabled Agent Skill when the current task matches its description.',
      parameters: Type.Object({
        name: skillNameSchema,
      }),
    },
    {
      name: 'read_skill_resource',
      label: 'Read skill resource',
      description: 'Read a text resource bundled with an activated Agent Skill. Paths are relative to that skill directory.',
      parameters: Type.Object({
        skill: skillNameSchema,
        path: Type.String({ description: 'Relative path inside the skill directory, for example references/REFERENCE.md or scripts/helper.py.' }),
        offset: Type.Optional(Type.Number({ description: '1-based line offset.', default: 1 })),
        limit: Type.Optional(Type.Number({ description: 'Maximum number of lines to return.', default: 200 })),
      }),
    },
  ]
}
