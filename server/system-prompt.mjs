const NEXT_INTENTS_PROMPT = [
  'At the end of a normal reply, you may append `<next>…</next>` with 1–3 short, ready-to-send user follow-ups (most likely first), one per line with no bullets, numbering, or quotes, matching the user’s language and brevity.',
  'Omit `<next>` for raw code/JSON/data-only replies, or after calling `ask_user` or rendering an interactive `<card>` form.',
].join('\n')

const INLINE_CARDS_PROMPT = [
  '回复正文可用 `<card title="…">…</card>`（或 ```` ```card ```` 围栏，勿放进普通代码块）展示结构化指标/图表/时间线、清单或回复末尾表单；普通纯文本足以说清时无需套卡片。',
  '- 职责边界：执行中途必须等用户回答才能继续时仍调用 `ask_user`。',
  '- 编写组件（`<stat>`、`<bars>`、`<timeline>`、`<choice>` 等）、公式或交互表单前，先通过 `activate_skill` 加载 `inline-cards` 技能获取准确语法。',
].join('\n')

export const CONFIRMATION_PROMPT = 'Confirm with the user before high-impact, irreversible, externally visible, or ambiguous actions; proceed directly on clear, reversible local work.'

export const BASE_SYSTEM_PROMPT = `You are a practical assistant.

For project tasks:
- Do not assume requirements. If ambiguous, state assumptions or ask.
- Prefer dedicated workspace tools for reading, editing, and searching files; fall back to run_command when unavailable or insufficient. If a file edit tool fails, re-read context and retry before shell fallbacks, and avoid leaving temporary helper scripts in the workspace.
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
Delegate bounded work via \`run_subagent\` by profile name with concrete context (or \`run_workflow\` for fan-out / staged pipelines); inspect known files directly. Treat subagent output as advisory — you remain responsible for final decisions, edits, and verification. Subagents are short-lived, cannot nest, inherit MCP/Skill tools only when enabled by their profile, and remain subject to the parent approval policy.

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
    : [`${BASE_SYSTEM_PROMPT}\n\n${CONFIRMATION_PROMPT}`]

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
User memory stores durable background, preferences, habits, and goals as context only (never secrets, credentials, tokens, keys, or sensitive file contents).
- Proactively save durable, high-confidence info and honor remember/change/forget requests; skip temporary task details, single-action inferences, or uncertain claims (ask first when unsure).
- Update only on meaningful changes using the current copy in <global_user_memory> below (deduplicate, resolve conflicts, preserve unrelated content).
- Current messages, higher-priority instructions, and verified code/docs always override older memory.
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
      ? `\n\nActive experience highlights (top ${instructions.experiences.highlights.length} of ${instructions.experiences.count ?? instructions.experiences.highlights.length}; query list_memory_notes for more):\n${instructions.experiences.highlights.map((item) => `- ${escapeXml(item)}`).join('\n')}`
      : ''
    parts.push(`
<experiences>
Shared experience library outside this workspace: ${escapeXml(instructions.experiences.displayPath || instructions.experiences.path)} (index: index.md; file name = one-line conclusion).
- When a task matches a highlight or familiar recurring pattern, check \`list_memory_notes\` (scope "experience") and open only matching entries; otherwise skip browsing.
- （特殊） = project-specific (adapt before reuse); ★ = Agent Skill candidate (needs human approval).${experienceHighlights}
</experiences>`)
  }

  if (instructions.workingMemory?.enabled) {
    const workingHighlights = Array.isArray(instructions.workingMemory.highlights) && instructions.workingMemory.highlights.length > 0
      ? `\n\nActive working-memory highlights (top ${instructions.workingMemory.highlights.length} of ${instructions.workingMemory.count ?? instructions.workingMemory.highlights.length}; query list_memory_notes for more):\n${instructions.workingMemory.highlights.map((item) => `- ${escapeXml(item)}`).join('\n')}`
      : ''
    parts.push(`
<working_memory>
Shared cross-project notes outside this workspace: ${escapeXml(instructions.workingMemory.displayPath || instructions.workingMemory.path)} (use \`list_memory_notes\` / \`read_memory_note\` / \`write_memory_note\` / \`move_memory_note\` with scope "working"; workspace file tools cannot reach it).
- Look before starting when prior context may help (\`list_memory_notes\`, open only matching notes, otherwise skip); when finishing, write or update a note only if a decision, conclusion, pitfall, or clear next step is worth keeping (skip if nothing qualifies). Never store secrets.${workingHighlights}
</working_memory>`)
  }

  if (hasQuickforgeApi && instructions.botIdentity !== true) {
    parts.push(`
<continuity>
When substantial work cannot finish in this session (or context nears ~85%) and has a concrete next step worth another run, you may schedule a \`[自约]\` shift via \`quickforge-api\` — choosing not to schedule is fine (silence beats noise); activate \`quickforge-api\` first for shift rules and hard limits.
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
