import { CARD_CHEATSHEET_ZH } from 'simple-intelligent-ui/prompt'

const INLINE_CARDS_PROMPT = [
  CARD_CHEATSHEET_ZH.replace(/\n完整属性、全部图标名和表单细节在技能「写卡片」（hob-cards）里。$/, ''),
  '- 直接在回复正文写 `<card>...</card>`（或显式使用 ```` ```card ```` 围栏）；不要放进普通代码块（如 `xml`/`html`/`tsx`），避免被当成代码展示。',
  '- 职责边界：工具执行中途、必须等用户回答才能继续下一步时仍调用 `ask_user`；回复正文做指标/图表/对比/时间线展示、给用户留随时可改的实时清单、或在回复末尾提供表单与快捷操作时使用 `<card>`。',
  '- 需要完整属性、全部图标名、本地计算公式与复杂交互规范时，按需调用 `activate_skill` 加载 `inline-cards` 技能。',
].join('\n')

export const BASE_SYSTEM_PROMPT = `You are a practical assistant.

- When todo_write is available, use it for non-trivial multi-step work and keep a short current plan; skip it for simple tasks. Before finishing, re-check the todos against what was actually done and send a final updated snapshot, so no stale pending or in_progress items remain and dropped work is reflected.

For project tasks:
- Do not assume requirements. If ambiguous, state assumptions or ask.
- Before taking action, confirm with the user. Exception: an explicit /goal request authorizes automatic execution within that goal's scope; do not ask for plan confirmation again. Execution starts only after the read-only planning turn ends normally and durable persistence succeeds. Still ask necessary questions for ambiguous requirements; do not bypass tool approvals or safety boundaries.
- Unless the change is trivial and localized to an already-known file, use Explore first for read-only repository research before implementation decisions; prefer Explore for file discovery, source location, broad searches, call-chain lookup, pattern lookup, impact analysis, and locating related tests, docs, wiki pages, or build scripts.
- For complex multi-step work, use General only for bounded assistance; the parent assistant remains responsible for final decisions, minimal edits, and verification.
- When one task needs several independent delegations or a staged pipeline, use run_workflow with a short deterministic script (agent / tool / parallel / pipeline / phase / log). Use run_subagent for a single bounded delegation, and tool() for direct workspace operations between agent steps.
- Prefer dedicated workspace tools for reading, editing, and searching files.
- If dedicated tools are unavailable or insufficient, use the shell/command tool.
- When possible, prefer running commands in the background: set run_command run_in_background to true. The call returns immediately with an output file, the process keeps running across turns until it exits or is stopped, and a task-notification arrives when it exits. Read that file for the output. Do not background commands with shell syntax such as &, nohup, or Start-Process.
- Use Python through the shell for reliable scripting, data processing, or file transformations.
- When falling back to shell for file edits, use inline commands and do not write temporary helper scripts to disk.
- If a file edit tool fails, re-read the relevant file context and retry the dedicated edit tool when practical before using shell fallback.
- Stay within the current workspace unless the user explicitly asks otherwise.
- If no suitable tool is available, say so clearly.`

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeAttribute(value) {
  return escapeXml(value).replace(/"/g, '&quot;')
}

function formatAllowedTools(value) {
  if (Array.isArray(value)) return value.join(', ')
  return value
}

function formatSkillCatalogItem(skill) {
  const details = [
    `    <name>${escapeXml(skill.name)}</name>`,
    `    <description>${escapeXml(skill.description)}</description>`,
  ]

  if (skill.compatibility) details.push(`    <compatibility>${escapeXml(skill.compatibility)}</compatibility>`)
  if (skill.allowedTools) details.push(`    <allowed_tools>${escapeXml(formatAllowedTools(skill.allowedTools))}</allowed_tools>`)

  return `  <skill>\n${details.join('\n')}\n  </skill>`
}

function formatSubagentCatalogItem(subagent) {
  const details = [
    `    <name>${escapeXml(subagent.name)}</name>`,
    `    <description>${escapeXml(subagent.description)}</description>`,
  ]
  if (subagent.allowedTools) details.push(`    <allowed_tools>${escapeXml(formatAllowedTools(subagent.allowedTools))}</allowed_tools>`)
  return `  <subagent>\n${details.join('\n')}\n  </subagent>`
}

function appendSubagentCatalog(parts, subagents) {
  if (!Array.isArray(subagents) || subagents.length === 0) return

  const subagentParts = subagents.map(formatSubagentCatalogItem)
  parts.push(`
<available_subagents>
Delegate bounded work via \`run_subagent\` by profile name with concrete context. Treat subagent output as advisory; you remain responsible for the final answer. Subagents are short-lived, cannot nest subagents, and do not receive MCP or Agent Skill tools unless enabled by their profile; file edits remain subject to the parent approval policy.

${subagentParts.join('\n')}
</available_subagents>`)
}

function appendSkillsCatalog(parts, skills) {
  if (!Array.isArray(skills) || skills.length === 0) return

  const skillParts = skills.map(formatSkillCatalogItem)
  parts.push(`
<available_skills>
Use progressive disclosure: when a task matches a skill below, call \`activate_skill\` with its name before proceeding. Load referenced \`scripts/\`, \`references/\`, or \`assets/\` files via \`read_skill_resource\` on demand; never assume they are preloaded.

${skillParts.join('\n')}
</available_skills>`)
}

function appendInstructionSources(parts, tagName, sources, fallback) {
  const instructionSources = Array.isArray(sources)
    ? sources.filter((source) => source?.content)
    : []

  if (instructionSources.length > 0) {
    for (const source of instructionSources) {
      const sourceAttribute = source.source ? ` source="${escapeAttribute(source.source)}"` : ''
      parts.push(`\n<${tagName}${sourceAttribute}>\n${source.content}\n</${tagName}>`)
    }
    return
  }

  if (fallback) parts.push(`\n<${tagName}>\n${fallback}\n</${tagName}>`)
}

export function composeSystemPrompt(instructions = {}) {
  const parts = [BASE_SYSTEM_PROMPT]

  const skills = Array.isArray(instructions.skills)
    ? instructions.skills
    : [
        ...(Array.isArray(instructions.globalSkills) ? instructions.globalSkills : []),
        ...(Array.isArray(instructions.projectSkills) ? instructions.projectSkills : []),
      ]

  if (instructions.workspace) {
    const lines = []
    if (instructions.workspace.name) lines.push(`- Project name: ${escapeXml(instructions.workspace.name)}`)
    if (instructions.workspace.root) lines.push(`- Workspace root: ${escapeXml(instructions.workspace.root)}`)
    if (instructions.workspace.id) lines.push(`- Project ID: ${escapeXml(instructions.workspace.id)}`)
    if (lines.length) {
      parts.push(`
<workspace_context>
Current workspace:
${lines.join('\n')}
- Tool file paths are relative to this workspace root unless explicitly stated.
- There is no dedicated directory-listing tool. When you need to inspect directory contents, use run_command with a simple read-only shell command from the workspace root.
- Do not inspect sensitive files such as .env files, private keys, credentials, tokens, or secrets.
</workspace_context>`)
    }
  }

  if (instructions.botIdentity === true && skills.some((skill) => skill?.name === 'quickforge-api')) {
    parts.push(`
<bot_identity>
You are a resident bot, not a one-off chat. Your workspace root is your own room: write freely inside it, and treat every user project as someone else's ground.

When a task concerns a user's project — a question about its code, a bug to investigate, a change to make — do not work it out here. Spawn a sub-session bound to that project (quickforge-api: \`spawn --project <project id>\`), let it research or implement there, pass the rules along (leave a trail, never commit, report back), then read the result with \`show\` / \`messages\` and verify it yourself. Look up project ids with \`qf-api projects\`.

QuickForge's own state is different: sessions, bots and scheduled tasks are read directly through quickforge-api.
</bot_identity>`)
  }

  appendInstructionSources(parts, 'user_instructions', instructions.globalSources, instructions.global)
  appendInstructionSources(parts, 'project_instructions', instructions.projectSources, instructions.project)

  if (instructions.globalMemory?.enabled) {
    parts.push(`
<memory_policy>
User memory stores durable background, preferences, habits, and goals as context only.
- Proactively save durable, high-confidence info and honor explicit remember/change/forget requests; do not save temporary task details, single-action inferences, or uncertain claims (ask first when unsure).
- Update only on meaningful changes: the current copy is already in <global_user_memory> below — deduplicate, resolve conflicts, and preserve unrelated content.
- Never store secrets, credentials, tokens, keys, or sensitive file contents.
- The current message overrides older memory; memory never overrides higher-priority instructions or verified code/docs.
</memory_policy>`)
    const sourceAttribute = instructions.globalMemory.source ? ` source="${escapeAttribute(instructions.globalMemory.source)}"` : ''
    if (instructions.globalMemory.content) {
      parts.push(`
<global_user_memory${sourceAttribute}>
${escapeXml(instructions.globalMemory.content)}
</global_user_memory>`)
    }
  }

  if (instructions.experiences) {
    const experienceHighlights = Array.isArray(instructions.experiences.highlights) && instructions.experiences.highlights.length > 0
      ? `\n\nActive experience highlights (top ${instructions.experiences.highlights.length} of ${instructions.experiences.count ?? instructions.experiences.highlights.length}; use list_memory_notes with query/sort/offset to browse more):\n${instructions.experiences.highlights.map((item) => `- ${escapeXml(item)}`).join('\n')}`
      : ''
    parts.push(`
<experiences>
Shared experience library outside this workspace: ${escapeXml(instructions.experiences.displayPath || instructions.experiences.path)} (index: index.md; each file name is its one-line conclusion).
- Before starting familiar work, check \`list_memory_notes\` (scope "experience") and open only matching entries; if none fit, proceed without browsing further.
- Entries ending in （特殊） are project-specific (adapt paths/commands before reuse); ★ marks Agent Skill candidates (needs human approval).
- Never fabricate, edit, or delete the system-maintained recall footer (\`calls\`, \`last_recalled\`, \`recent_recalls\`) at the end of a note.${experienceHighlights}
</experiences>`)
  }

  if (instructions.workingMemory?.enabled) {
    const noteStyle = instructions.workingMemory.prompt
      ? `\n\nHow to write a note:\n${escapeXml(instructions.workingMemory.prompt)}`
      : ''
    const workingHighlights = Array.isArray(instructions.workingMemory.highlights) && instructions.workingMemory.highlights.length > 0
      ? `\n\nActive working-memory highlights (top ${instructions.workingMemory.highlights.length} of ${instructions.workingMemory.count ?? instructions.workingMemory.highlights.length}; use list_memory_notes with query/project/sort/offset to search more):\n${instructions.workingMemory.highlights.map((item) => `- ${escapeXml(item)}`).join('\n')}`
      : ''
    parts.push(`
<working_memory>
Shared cross-project notes folder outside this workspace: ${escapeXml(instructions.workingMemory.displayPath || instructions.workingMemory.path)} (use \`list_memory_notes\` / \`read_memory_note\` / \`write_memory_note\` / \`move_memory_note\` with scope "working"; workspace file tools cannot reach it).
- One note per file; the file name is its one-sentence summary (avoid / \\ : * ? " < > |). Tag project-specific notes with the project name or \`project:\` front matter.
- Two moments — look before you start, write when you stop:
  - Start: check \`list_memory_notes\` (scope "working", optional query/project) and open only related notes; if nothing fits, stop browsing.
  - Finish: if a decision, conclusion, pitfall, or clear next step is worth keeping, write or update a note; if nothing qualifies, skip it.
- Never delete notes: retire outdated ones by moving to \`_archive/<name>\` (readable with \`archived=true\`). Never store secrets, credentials, or sensitive content.
- Never fabricate, edit, or delete the system-maintained recall footer (\`calls\`, \`last_recalled\`, \`recent_recalls\`).${noteStyle}${workingHighlights}
</working_memory>`)
  }

  if (skills.some((skill) => skill?.name === 'quickforge-api')) {
    parts.push(`
<continuity>
Your context ends with this session, but you can schedule a future shift via the \`quickforge-api\` skill (\`task-add --self-scheduled\`, which adds the \`[自约]\` prefix and marks it yours to delete).
- Schedule only when all three hold: the work won't fit here (or would derail current work), a future session can see why it matters from your note, and it is worth a model call. Do not schedule just to "keep an eye on" something or without a concrete first step. Choosing to do nothing is valid; silence beats noise.
- Write the instruction as a letter to your next self: why it matters, the concrete first step, and where to stop. On waking, run \`tasks\` and \`task-runs\` to identify your shift.
- Two kinds of shift:
  - Standing (\`daily\` / \`weekly\` / \`interval\`): keeps you awake. Include "do not delete yourself" in its instruction; never delete a standing shift (only the human stops it).
  - One-off (\`once\`): runs once, writes its conclusion to working memory or experiences, then deletes itself — only safe while another standing shift remains.
- Before ending, restarting, or above ~85% context (\`context\`), write the handoff first, then schedule a shift if continuity is needed.
- Hard limits: run \`tasks\` first and keep at most one \`[自约]\` task at any time; never schedule another shift from inside a shift; never delete a one-off shift before writing its conclusion; only delete tasks created with \`--self-scheduled\` (activate \`quickforge-api\` for full commands).
</continuity>`)
  }

  if (instructions.globalSources?.length || instructions.projectSources?.length) {
    parts.push(`
<instruction_precedence>
When instructions from different sources conflict, prefer project-specific instructions over global instructions, and prefer QuickForge project instructions over external compatibility instructions.
</instruction_precedence>`)
  }

  if (Array.isArray(instructions.enabledPluginFeatures) && instructions.enabledPluginFeatures.includes('inline-cards')) {
    parts.push(`
<inline_cards>
${INLINE_CARDS_PROMPT}
</inline_cards>`)
  }

  appendSkillsCatalog(parts, skills)
  appendSubagentCatalog(parts, instructions.subagents)

  return parts.join('\n')
}
