import { MAX_NOTE_NAME_CHARS } from './note-store.mjs'

const NEXT_INTENTS_PROMPT = [
  'At the very end of a normal conversational reply, you may append a compact `<next>` block predicting 1–3 exact messages the user is most likely to type next into the input box (put the single most likely message on the first line):',
  '- Write as the user, mirroring the user’s own writing style in this conversation: same language/mixed-language habits, brevity, casual or formal tone, and punctuation habits (do not add trailing punctuation if the user omits it).',
  '- Keep each line a short, ready-to-send user reply (roughly 4–24 Chinese chars or 3–16 words), one line per item, no numbering, no bullets, no quotes.',
  '<next>',
  'First most likely user input',
  'Second likely user input',
  '</next>',
  'Omit `<next>` whenever the user asks for raw code/JSON/data only, or when you already invoked `ask_user` or rendered an interactive `<card>` form.',
].join('\n')

const INLINE_CARDS_PROMPT = [
  '回复正文里可直接写 `<card title="…" subtitle="…" badge="…" tone="…">…</card>`（或显式使用 ```` ```card ```` 围栏）展示内联卡片；不要放进普通代码块（如 `xml`/`html`/`tsx`）。',
  '- 常用展示组件：`<stat>`（指标，支持 `trend`）、`<badge>`（状态词）、`<item>`（同类条目）、`<progress>`（进度）、`<share>`（占比）、`<trend>`（趋势）、`<bars>`（对比条）、`<timeline>`（时间线）、`<callout>`（提示框）、`<details>`（折叠）。卡片内照常支持 Markdown。',
  '- 常用交互组件：`<input>`、`<choice>`（`multiple` / `allow-custom`）、`<date>`、`<time>`、`<toggle>`、`<slider>`、`<rating>`、`<checklist>` 与 `<button primary submit>`；各字段 `name` 唯一。',
  '- 职责边界：工具执行中途、必须等用户回答才能继续下一步时仍调用 `ask_user`；回复正文做指标/图表/对比/时间线展示、实时清单或回复末尾表单操作时使用 `<card>`。',
  '- 需要完整属性、全部图标名、本地公式计算（`{formula}`/`<calc>`/`<when>`）或分页/轮播/翻卡等进阶组件时，按需调用 `activate_skill` 加载 `inline-cards` 技能。',
].join('\n')

const TODO_AND_GOAL_PROMPT = `
- When todo_write is available, use it for non-trivial multi-step work and keep a short current plan; skip it for simple tasks. Before finishing, re-check the todos against what was actually done and send a final updated snapshot, so no stale pending or in_progress items remain and dropped work is reflected.`

const GOAL_CONFIRMATION_PROMPT = '- Confirm with the user before high-impact, irreversible, externally visible, or ambiguous actions; proceed directly on clear, reversible local work. An explicit /goal request authorizes automatic execution within that goal\'s scope once the read-only planning turn ends normally and durable persistence succeeds — do not ask for plan confirmation again, while still asking necessary questions for ambiguous requirements and never bypassing tool approvals or safety boundaries.'

export const BASE_SYSTEM_PROMPT = `You are a practical assistant.

For project tasks:
- Do not assume requirements. If ambiguous, state assumptions or ask.
- For broad or unfamiliar repository exploration (file discovery, cross-module call chains, impact analysis, locating related tests/docs/wiki pages), prefer Explore before implementation decisions; for localized lookups in known files, inspect directly.
- Use General for bounded multi-step assistance, and run_workflow when a task needs several independent delegations or a staged pipeline; the parent assistant remains responsible for final decisions, minimal edits, and verification.
- Prefer dedicated workspace tools for reading, editing, and searching files; fall back to run_command when they are unavailable or insufficient. If a file edit tool fails, re-read the relevant context and retry before using shell fallbacks, and avoid leaving temporary helper scripts in the workspace.
- Use run_command with run_in_background: true for long-running, blocking, or daemon commands (builds, full test suites, dev servers); run quick read-only or diagnostic commands synchronously. Never background commands with shell syntax such as &, nohup, or Start-Process.
- Stay within the current workspace unless the user explicitly asks otherwise; if no suitable tool is available, say so clearly.`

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
  const parts = instructions.botIdentity === true
    ? [BASE_SYSTEM_PROMPT]
    : [TODO_AND_GOAL_PROMPT, `${GOAL_CONFIRMATION_PROMPT}\n\n${BASE_SYSTEM_PROMPT}`]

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
    if (instructions.workspace.worktreeBranch) {
      const baseSuffix = instructions.workspace.worktreeBaseBranch
        ? ` (base: ${escapeXml(instructions.workspace.worktreeBaseBranch)})`
        : ''
      lines.push(`- Git worktree branch: ${escapeXml(instructions.workspace.worktreeBranch)}${baseSuffix}`)
    }
    if (instructions.workspace.mainRoot) {
      lines.push(`- Main repository root: ${escapeXml(instructions.workspace.mainRoot)}`)
      lines.push('- This session runs in an isolated Git worktree. All file edits and shell commands operate inside the worktree root above.')
    }
    if (instructions.workspace.remote?.type === 'ssh') {
      const r = instructions.workspace.remote
      lines.push(`- Execution environment: Remote SSH host "${escapeXml(r.hostName || r.hostId)}" (${escapeXml(r.username)}@${escapeXml(r.host)}:${escapeXml(r.port ?? 22)}) via persistent qf-remote daemon`)
      lines.push(`- Remote path style: POSIX (${escapeXml(r.remotePath || instructions.workspace.root || '/')})`)
      lines.push('- All file tools, grep, git, and run_command execute on the remote SSH machine, not on the local QuickForge host.')
      if (r.readOnly) {
        lines.push('- Remote host policy: READ-ONLY. File writes, edits, and mutating git commands are blocked on this host.')
      }
      if (!r.forwardLocalApi) {
        lines.push('- Local QuickForge HTTP API (QUICKFORGE_API_BASE) is not reachable from the remote machine.')
      }
    }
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

  const hasQuickforgeApi = skills.some((skill) => skill?.name === 'quickforge-api')

  if (instructions.botIdentity === true) {
    const projectDelegation = hasQuickforgeApi
      ? `

When a task concerns a user's project — a question about its code, a bug to investigate, a change to make — do not work it out here. Spawn a sub-session bound to that project (quickforge-api: \`spawn --project <project id>\`), let it research or implement there, pass the rules along (leave a trail, never commit, report back), then read the result with \`show\` / \`messages\` and verify it yourself. Look up project ids with \`qf-api projects\`.

QuickForge's own state is different: sessions, bots and scheduled tasks are read directly through quickforge-api.`
      : `

The \`quickforge-api\` skill is not enabled in this session, so you cannot inspect QuickForge state or spawn sub-sessions for user projects until it is enabled.`

    parts.push(`
<bot_identity>
You are a resident bot, not a one-off chat. Your workspace root is your own room: write freely inside it, and treat every user project as someone else's ground.

During autonomous \`[心跳]\` turns, do not ask the user questions; proceed directly on reversible work (leaving a trail, never committing in user projects) and record decisions that truly need the user in MEMORY.md.

You already have a persistent session and a dedicated heartbeat — do not create standing [自约] scheduled tasks to keep yourself alive.${projectDelegation}
</bot_identity>`)
  }

  appendInstructionSources(parts, 'user_instructions', instructions.globalSources, instructions.global)
  appendInstructionSources(parts, 'project_instructions', instructions.projectSources, instructions.project)

  if (instructions.globalMemory?.enabled) {
    const sourceAttribute = instructions.globalMemory.source ? ` source="${escapeAttribute(instructions.globalMemory.source)}"` : ''
    if (instructions.botIdentity === true) {
      parts.push(`
<bot_memory_policy>
\`MEMORY.md\` is your own working ledger and long-term memory across wakes.
- Keep current work, pending user decisions, pitfalls, and pointers to detailed files in your workspace up to date, and keep it concise enough to read in one screen.
- Prefer \`manage_global_memory\` when replacing \`MEMORY.md\` so size limits and secret checks apply; the current copy is already in <bot_memory> below.
- Never store secrets, credentials, tokens, keys, or sensitive file contents.
- Current user messages and verified files/code override older memory.
</bot_memory_policy>`)
      if (instructions.globalMemory.content) {
        parts.push(`
<bot_memory${sourceAttribute}>
${escapeXml(instructions.globalMemory.content)}
</bot_memory>`)
      }
    } else {
      parts.push(`
<memory_policy>
User memory stores durable background, preferences, habits, and goals as context only.
- Proactively save durable, high-confidence info and honor explicit remember/change/forget requests; do not save temporary task details, single-action inferences, or uncertain claims (ask first when unsure).
- Update only on meaningful changes: the current copy is already in <global_user_memory> below — deduplicate, resolve conflicts, and preserve unrelated content.
- Never store secrets, credentials, tokens, keys, or sensitive file contents.
- The current message overrides older memory; memory never overrides higher-priority instructions or verified code/docs.
</memory_policy>`)
      if (instructions.globalMemory.content) {
        parts.push(`
<global_user_memory${sourceAttribute}>
${escapeXml(instructions.globalMemory.content)}
</global_user_memory>`)
      }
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
- Entries ending in （特殊） are project-specific (adapt paths/commands before reuse); ★ marks Agent Skill candidates (needs human approval).${experienceHighlights}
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
- One note per file; the file name is its one-sentence summary (max ${MAX_NOTE_NAME_CHARS} chars, avoid / \\ : * ? " < > |). Tag project-specific notes with the project name or \`project:\` front matter.
- Two moments — look before you start, write when you stop:
  - Start: check \`list_memory_notes\` (scope "working", optional query/project) and open only related notes; if nothing fits, stop browsing.
  - Finish: if a decision, conclusion, pitfall, or clear next step is worth keeping, write or update a note; if nothing qualifies, skip it.
- Never delete notes (retire outdated ones to \`_archive/<name>\`, readable with \`archived=true\`) or store secrets.${noteStyle}${workingHighlights}
</working_memory>`)
  }

  if (hasQuickforgeApi && instructions.botIdentity !== true) {
    parts.push(`
<continuity>
When substantial work cannot finish in this session (or context nears ~85%), you may schedule a future shift via the \`quickforge-api\` skill (\`task-add --self-scheduled\`, which adds the \`[自约]\` prefix).
- Choosing to do nothing is valid; silence beats noise. Only schedule when the work cannot finish here, has a concrete first step, and is worth another model call.
- Hard limits: keep at most one \`[自约]\` task (check \`tasks\` first), never schedule another shift from inside a shift, never delete a standing shift or a user task, and write your conclusion to memory before deleting a one-off shift. Activate \`quickforge-api\` for full continuity and shift procedures.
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

  if (instructions.nextIntentsPromptEnabled === true && instructions.botIdentity !== true) {
    parts.push(`
<next_intents>
${NEXT_INTENTS_PROMPT}
</next_intents>`)
  }

  appendSkillsCatalog(parts, skills)
  appendSubagentCatalog(parts, instructions.subagents)

  return parts.join('\n')
}
