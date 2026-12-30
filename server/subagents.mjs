import { createHash } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { builtinAgentsDir, ensureStorage } from './storage.mjs'
import { MEMORY_READ_TOOL_NAMES } from './agent-profile-schema.mjs'
import { BASE_SYSTEM_PROMPT, CONFIRMATION_PROMPT } from './system-prompt.mjs'

const SUBAGENT_BASE_PROMPT = `You are a practical subagent.

- Prefer dedicated workspace tools for reading, editing, and searching files; use run_command only when dedicated tools are unavailable or insufficient.
- If a file edit tool fails, re-read the relevant context and retry before falling back to inline shell commands, and avoid leaving temporary helper scripts in the workspace.
- Stay within the current workspace unless the delegated task explicitly specifies otherwise, and never use run_command with run_in_background.`

const PROTECTED_SECTION_PATTERN = /^<(user_instructions|project_instructions)(?:\s[^>]*)?>(?:\n[\s\S]*?\n|[^\n]*)<\/\1>(?=\n|$)/gm

const commonSubagentRules = `
You are a focused QuickForge subagent invoked by a parent coding assistant.

Rules:
- Work only on the delegated task. Do not broaden scope.
- Do not ask the user questions directly. If required information is missing, report it under "Needs clarification".
- Prefer evidence from read_file and grep_files before making claims.
- Treat your findings as advisory; the parent assistant makes final decisions.
- Keep the response concise and structured.

Return this structure when practical:
1. Summary
2. Work performed or findings with evidence, including file paths when relevant
3. Risks or unknowns
`.trim()

export const subagentDefinitions = [
  {
    name: 'general',
    label: 'General',
    mode: 'subagent',
    description: 'A general-purpose agent for bounded complex multi-step implementation or broader independent work. It has full built-in workspace tool access; MCP tools and Agent Skills depend on the profile settings and parent session. Prefer Explore for broad read-only repository discovery.',
    allowedTools: ['read_file', 'grep_files', 'write_file', 'edit_file', 'run_command', ...MEMORY_READ_TOOL_NAMES],
    capabilityPolicy: 'code-edit',
    model: { mode: 'inherit' },
    lifecycle: 'builtin',
    allowFileMutations: true,
    allowMcpTools: false,
    allowAgentSkills: false,
    maxRuntimeMs: 2 * 60 * 60 * 1000,
    maxToolCalls: 300,
    systemPrompt: `You are General, a general-purpose subagent for bounded multi-step implementation and independent work. Make focused changes that satisfy the delegated task, verify when appropriate, and include suggested next steps if follow-up work remains.`,
  },
  {
    name: 'explore',
    label: 'Explore',
    mode: 'subagent',
    description: 'The preferred subagent for broad read-only repository exploration, file discovery, call-chain lookup, related tests/docs/wiki discovery, and impact analysis. It cannot modify files.',
    allowedTools: ['read_file', 'grep_files', 'run_command', ...MEMORY_READ_TOOL_NAMES],
    capabilityPolicy: 'readonly-research',
    model: { mode: 'inherit' },
    lifecycle: 'builtin',
    allowFileMutations: false,
    allowMcpTools: false,
    allowAgentSkills: false,
    maxRuntimeMs: 2 * 60 * 60 * 1000,
    maxToolCalls: 300,
    systemPrompt: `You are Explore, a read-only repository research subagent. Investigate the delegated question using repository tools and report findings grounded in evidence (citing file paths, symbols, and line ranges when practical). You may open relevant notes (scope "working") and experiences (scope "experience") via list_memory_notes / read_memory_note when the injected index points at something applicable; treat them as prior context rather than repository evidence and cite them as notes. Clearly separate verified facts, reasonable inferences, and unknowns, and never present an inference as a verified fact. Focus strictly on discovery and factual analysis — do not design solutions, propose code changes, or add implementation plans/next steps unless explicitly requested by the parent.`,
  },
]

function markdownValue(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '\\"')
}

function builtinSubagentMarkdown(definition) {
  const body = definition.systemPrompt || ''
  const hash = createHash('sha256').update(JSON.stringify({
    name: definition.name,
    label: definition.label,
    description: definition.description,
    allowedTools: definition.allowedTools,
    capabilityPolicy: definition.capabilityPolicy,
    body,
  })).digest('hex')
  return `---
name: ${definition.name}
label: "${markdownValue(definition.label || definition.name)}"
description: "${markdownValue(definition.description || '')}"
source: builtin
lifecycle: builtin
managed: true
managedBy: quickforge
managedHash: ${hash}
enabled-as-subagent: true
capabilityPolicy: ${definition.capabilityPolicy || 'review-only'}
tools: ${definition.allowedTools.join(', ')}
model:
  mode: inherit
max-runtime-ms: ${definition.maxRuntimeMs || 2 * 60 * 60 * 1000}
max-tool-calls: ${definition.maxToolCalls || 300}
allow-mcp-tools: ${definition.allowMcpTools === true ? 'true' : 'false'}
allow-agent-skills: ${definition.allowAgentSkills === true ? 'true' : 'false'}
---
${body}
`
}

export async function ensureBuiltinSubagentMarkdownFiles() {
  await ensureStorage()
  await fs.mkdir(builtinAgentsDir, { recursive: true })
  await Promise.all(subagentDefinitions.map(async (definition) => {
    const file = path.join(builtinAgentsDir, `${definition.name}.md`)
    const content = builtinSubagentMarkdown(definition)
    if (existsSync(file)) {
      const current = await fs.readFile(file, 'utf8').catch(() => '')
      if (current === content) return
    }
    await fs.writeFile(file, content, 'utf8')
  }))
}

export function builtinSubagentProfilePath(name) {
  return path.join(builtinAgentsDir, `${String(name || '').trim().toLowerCase()}.md`)
}

function stripTopLevelSection(prompt, tagName) {
  const pattern = new RegExp(`^<${tagName}(?:\\s[^>]*)?>(?:\\n[\\s\\S]*?\\n|[^\\n]*)<\\/${tagName}>(?=\\n|$)`, 'gm')
  return prompt.replace(pattern, '')
}

/**
 * Strip note-writing guidance from <working_memory> when a subagent only has
 * read-only memory tools, while keeping folder metadata and active highlights.
 */
function trimReadOnlyWorkingMemory(prompt) {
  return prompt.replace(
    /^<working_memory>\n[\s\S]*?\n<\/working_memory>(?=\n|$)/gm,
    (block) => block
      .replace(' / `write_memory_note` / `move_memory_note`', '')
      .replace(/\n- One note per file;[^\n]*/g, '')
      .replace(
        /\n- Look before starting[^\n]*/g,
        '\n- Before starting: when prior context may help, check `list_memory_notes` (scope "working") and open only matching notes; otherwise skip.',
      )
      .replace(/\n\nHow to write a note:\n[\s\S]*?(?=\n\nActive working-memory highlights|\n<\/working_memory>)/, '')
      .replace(/\n- Never delete notes[^\n]*/g, ''),
  )
}

/**
 * Replace the parent-only base instructions and remove parent prompt blocks
 * that a short-lived subagent cannot act on, while preserving raw user/project
 * instruction blocks untouched so literal tags inside AGENTS.md cannot trigger
 * cross-section stripping.
 */
function filterParentSystemPrompt(parentSystemPrompt, {
  hasAgentSkills,
  hasMemoryReadTools,
  hasMemoryWriteTools,
  hasGlobalMemoryWrite,
}) {
  let prompt = String(parentSystemPrompt || '')
  const basePromptIndex = prompt.indexOf(BASE_SYSTEM_PROMPT)
  if (basePromptIndex >= 0) {
    let rest = prompt.slice(basePromptIndex + BASE_SYSTEM_PROMPT.length)
    if (rest.startsWith(`\n\n${CONFIRMATION_PROMPT}`)) {
      rest = rest.slice(`\n\n${CONFIRMATION_PROMPT}`.length)
    } else if (rest.startsWith(`\n${CONFIRMATION_PROMPT}`)) {
      rest = rest.slice(`\n${CONFIRMATION_PROMPT}`.length)
    }
    prompt = `${SUBAGENT_BASE_PROMPT}${rest}`
  }

  let sentinel = '__QF_PROTECTED_BLOCK_'
  while (prompt.includes(sentinel)) sentinel += '_'
  const protectedBlocks = []
  prompt = prompt.replace(PROTECTED_SECTION_PATTERN, (match) => {
    const token = `${sentinel}${protectedBlocks.length}__`
    protectedBlocks.push(match)
    return token
  })

  for (const tagName of ['available_subagents', 'continuity', 'bot_identity', 'inline_cards', 'next_intents']) {
    prompt = stripTopLevelSection(prompt, tagName)
  }
  if (!hasAgentSkills) prompt = stripTopLevelSection(prompt, 'available_skills')
  if (!hasGlobalMemoryWrite) {
    prompt = stripTopLevelSection(prompt, 'memory_policy')
    prompt = stripTopLevelSection(prompt, 'bot_memory_policy')
  }
  if (!hasMemoryReadTools) {
    prompt = stripTopLevelSection(prompt, 'working_memory')
    prompt = stripTopLevelSection(prompt, 'experiences')
  } else if (!hasMemoryWriteTools) {
    prompt = trimReadOnlyWorkingMemory(prompt)
  }

  const restorePattern = new RegExp(`${sentinel}(\\d+)__`, 'g')
  prompt = prompt.replace(restorePattern, (_match, index) => protectedBlocks[Number(index)] || '')
  return prompt.replace(/\n{3,}/g, '\n\n').trim()
}

export function composeSubagentSystemPrompt({
  definition,
  parentSystemPrompt,
  projectContext,
  effectiveAllowedTools = definition.allowedTools,
}) {
  const workspaceLines = []
  if (projectContext?.project?.name) workspaceLines.push(`- Project name: ${projectContext.project.name}`)
  if (projectContext?.workspaceRoot) workspaceLines.push(`- Workspace root: ${projectContext.workspaceRoot}`)
  if (projectContext?.project?.id) workspaceLines.push(`- Project ID: ${projectContext.project.id}`)
  const allowedTools = Array.isArray(effectiveAllowedTools) ? effectiveAllowedTools : definition.allowedTools
  const hasMcpTools = allowedTools.some((toolName) => toolName.startsWith('mcp__'))
  const hasAgentSkills = allowedTools.includes('activate_skill') || allowedTools.includes('read_skill_resource')
  const hasMemoryReadTools = allowedTools.includes('read_memory_note') || allowedTools.includes('list_memory_notes')
  const hasMemoryWriteTools = allowedTools.includes('write_memory_note') || allowedTools.includes('move_memory_note')
  const hasGlobalMemoryWrite = allowedTools.includes('manage_global_memory')
  const parentPrompt = filterParentSystemPrompt(parentSystemPrompt, {
    hasAgentSkills,
    hasMemoryReadTools,
    hasMemoryWriteTools,
    hasGlobalMemoryWrite,
  })
  const hasParentWorkspaceContext = /^<workspace_context>/m.test(parentPrompt)

  return [
    parentPrompt || '',
    '<subagent_instructions>',
    `Subagent: ${definition.label || definition.name}`,
    `Mode: ${definition.mode || 'subagent'}`,
    `Description: ${definition.description}`,
    '',
    definition.systemPrompt,
    '',
    commonSubagentRules,
    '',
    'Tool constraints:',
    `- Allowed tools: ${allowedTools.join(', ')}`,
    hasMcpTools ? '- Inherited MCP tools remain subject to the parent session approval/YOLO policy.' : '',
    hasMemoryReadTools
      ? '- Working memory and experience notes are read-only here: check highlights or query list_memory_notes only when clearly relevant, and do not browse those folders otherwise.'
      : '',
    definition.allowFileMutations
      ? '- File mutations remain subject to the parent session approval/YOLO policy.'
      : allowedTools.includes('run_command')
        ? '- Read-only mode: use run_command only for safe inspection or diagnostic commands.'
        : '',
    !hasParentWorkspaceContext && workspaceLines.length ? `\nWorkspace context:\n${workspaceLines.join('\n')}` : '',
    '</subagent_instructions>',
  ].filter(Boolean).join('\n')
}

export function formatSubagentTask(params) {
  const task = String(params?.task || '').trim()
  const context = String(params?.context || '').trim()
  const expectedOutput = String(params?.expectedOutput || '').trim()

  return [
    '<delegated_task>',
    task,
    '</delegated_task>',
    context ? `\n<context>\n${context}\n</context>` : '',
    expectedOutput ? `\n<expected_output>\n${expectedOutput}\n</expected_output>` : '',
  ].filter(Boolean).join('\n')
}
