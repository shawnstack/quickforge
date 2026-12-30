import { describe, expect, it } from 'vitest'
import {
  MAX_PROMPT_HIGHLIGHTS,
  MAX_PROMPT_HIGHLIGHTS_CHARS,
  buildNoteHighlights,
} from '../../server/note-recall.mjs'
import { goalRoundPromptV2 } from '../../server/goal/prompts.mjs'
import { BASE_SYSTEM_PROMPT, CONFIRMATION_PROMPT, composeSystemPrompt } from '../../server/system-prompt.mjs'

describe('system prompt', () => {
  it('omits the removed implementation-minimalism instructions', () => {
    const prompt = composeSystemPrompt()

    expect(prompt).not.toContain('Prefer the simplest solution that satisfies the request')
    expect(prompt).not.toContain('Make surgical changes only')
    expect(prompt).not.toContain('Make minimal, focused changes')
  })

  it('omits the removed scope/style/visual/context-gathering instructions', () => {
    const prompt = composeSystemPrompt()

    expect(prompt).not.toContain('Do not refactor unrelated code')
    expect(prompt).not.toContain('Match existing style')
    expect(prompt).not.toContain('whether an SVG diagram can improve understanding')
    expect(prompt).not.toContain('gather sufficient context')
  })

  it('starts with BASE_SYSTEM_PROMPT and omits tool-duplicated todo/background instructions', () => {
    const prompt = composeSystemPrompt()

    expect(prompt.startsWith(BASE_SYSTEM_PROMPT)).toBe(true)
    expect(prompt).not.toContain('When todo_write is available')
    expect(prompt).not.toContain('For multi-step work, use a brief plan.')
    expect(prompt).not.toContain('run_in_background: true')
  })

  it('does not advertise confirmation or Goal mode to Bot sessions', () => {
    const prompt = composeSystemPrompt({ botIdentity: true })

    expect(prompt.startsWith(BASE_SYSTEM_PROMPT)).toBe(true)
    expect(prompt).not.toContain('When todo_write is available')
    expect(prompt).not.toContain('Confirm with the user before high-impact')
    expect(prompt).not.toContain('authorizes automatic execution')
    expect(prompt).toContain('<bot_identity>')
  })

  it('scopes static confirmation to high-impact or ambiguous actions and injects goal execution authorization only in goal rounds', () => {
    const prompt = composeSystemPrompt()
    expect(prompt).toContain(CONFIRMATION_PROMPT)
    expect(prompt).toContain('proceed directly on clear, reversible local work')
    expect(prompt).not.toContain('authorizes automatic execution')
    expect(prompt).not.toContain('Before taking action, confirm with the user.')
    expect(prompt).toContain('Do not assume requirements. If ambiguous, state assumptions or ask.')

    const goalPrompt = goalRoundPromptV2({ objective: 'Fix all lint warnings', maxRounds: 5 }, 1)
    expect(goalPrompt).toContain('The active goal authorizes automatic execution within this objective\'s scope')
    expect(goalPrompt).toContain('do not ask for plan confirmation again')
    expect(goalPrompt).toContain('while still asking necessary questions for ambiguous requirements')
    expect(goalPrompt).toContain('never bypassing tool approvals or safety boundaries')
  })

  it('omits over-prescriptive shell, python, and blanket background-command rules', () => {
    const prompt = composeSystemPrompt()

    expect(prompt).not.toContain('When possible, prefer running commands in the background')
    expect(prompt).not.toContain('Use Python through the shell')
    expect(prompt).not.toContain('do not write temporary helper scripts to disk')
    expect(prompt).toContain('avoid leaving temporary helper scripts in the workspace')
  })

  it('agent approval hook explicitly exempts todo_write and goal control tools without classifying them as safe reads', async () => {
    const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../../server/agent-session-lifecycle.mjs', import.meta.url), 'utf8'))
    const normalized = source.replace(/\s+/g, ' ')
    expect(normalized).toContain(
      "if ( toolName === 'ask_user' || toolName === 'todo_write' || toolName === 'get_goal' || toolName === 'create_goal' || toolName === 'update_goal' ) return undefined",
    )
  })

  it('keeps <available_subagents> focused on universal delegation rules without repeating per-profile descriptions', () => {
    expect(BASE_SYSTEM_PROMPT).not.toContain('prefer Explore')
    expect(BASE_SYSTEM_PROMPT).not.toContain('Use General')

    const prompt = composeSystemPrompt({
      subagents: [
        {
          name: 'explore',
          description: 'Explore description',
          allowedTools: ['read_file', 'grep_files', 'run_command'],
        },
        {
          name: 'general',
          description: 'General description',
          allowedTools: ['read_file', 'grep_files', 'write_file', 'edit_file', 'run_command'],
        },
      ],
    })

    expect(prompt).toContain('Delegate bounded work via `run_subagent` by profile name')
    expect(prompt).toContain('`run_workflow` for fan-out / staged pipelines')
    expect(prompt).toContain('inspect known files directly')
    expect(prompt).toContain('Treat subagent output as advisory')
    expect(prompt).toContain('cannot nest')
    expect(prompt).toContain('parent approval policy')
    expect(prompt).not.toContain('prefer `explore` for broad or unfamiliar repository exploration')
    expect(prompt).not.toContain('use `general` for bounded multi-step assistance')
    expect(prompt).toContain('<description>Explore description</description>')
    expect(prompt).toContain('<description>General description</description>')
  })

  it('injects global user memory as escaped context with a memory policy', () => {
    const prompt = composeSystemPrompt({
      globalMemory: {
        enabled: true,
        source: '~/.quickforge/MEMORY.md',
        content: '## Profile\n\n- User prefers <Shawn> & Chinese.',
      },
    })

    expect(prompt).toContain('<memory_policy>')
    expect(prompt).toContain('User memory stores durable background, preferences, habits, and goals')
    expect(prompt).toContain('never secrets, credentials, tokens, keys, or sensitive file contents')
    expect(prompt).toContain('Proactively save durable, high-confidence info')
    expect(prompt).toContain('skip temporary task details, single-action inferences, or uncertain claims')
    expect(prompt).toContain('ask first when unsure')
    expect(prompt).toContain('Update only on meaningful changes')
    expect(prompt).toContain('current copy in <global_user_memory> below')
    expect(prompt).toContain('deduplicate, resolve conflicts, preserve unrelated content')
    expect(prompt).toContain('Current messages, higher-priority instructions, and verified code/docs always override older memory')
    expect(prompt).toContain('<global_user_memory source="~/.quickforge/MEMORY.md">')
    expect(prompt).toContain('&lt;Shawn&gt; &amp; Chinese')
    expect(prompt).not.toContain('- User prefers <Shawn> & Chinese.')
  })

  it('keeps memory policy available when memory is enabled but empty', () => {
    const prompt = composeSystemPrompt({
      globalMemory: { enabled: true, source: '~/.quickforge/MEMORY.md', content: null },
    })
    expect(prompt).toContain('<memory_policy>')
    expect(prompt).not.toContain('<global_user_memory source')
  })

  it('does not include memory context when memory is disabled', () => {
    const prompt = composeSystemPrompt({ globalMemory: null })
    expect(prompt).not.toContain('<memory_policy>')
    expect(prompt).not.toContain('<global_user_memory')
  })

  it('injects the working memory folder and on-demand rules without duplicating write-note style', () => {
    const prompt = composeSystemPrompt({
      workingMemory: {
        enabled: true,
        path: '/tmp/qf/working-memory',
        prompt: 'One note per topic <the name is the summary>',
      },
    })

    expect(prompt).toContain('<working_memory>')
    expect(prompt).toContain('/tmp/qf/working-memory')
    expect(prompt).toContain('workspace file tools cannot reach it')
    expect(prompt).toContain('Look before starting when prior context may help')
    expect(prompt).toContain('`list_memory_notes`')
    expect(prompt).toContain('open only matching notes, otherwise skip')
    expect(prompt).toContain('when finishing, write or update a note only if')
    expect(prompt).toContain('skip if nothing qualifies')
    expect(prompt).toContain('Never store secrets')
    expect(prompt).not.toContain('How to write a note:')
    expect(prompt).not.toContain('One note per topic')
    expect(prompt).not.toContain('system-maintained recall footer')
    expect(prompt.match(/<working_memory>/g)).toHaveLength(1)
    expect(prompt).not.toContain('list the folder with run_command')
  })

  it('keeps the working memory section out of the prompt while disabled', () => {
    const prompt = composeSystemPrompt({ workingMemory: null })
    expect(prompt).not.toContain('<working_memory>')
    expect(prompt).not.toContain('Shared cross-project notes')
  })

  it('injects the experience library as a pointer plus an on-demand lookup cue', () => {
    const prompt = composeSystemPrompt({
      experiences: { path: '/tmp/qf/experiences', displayPath: '~/.quickforge/memory/experiences', count: 3 },
    })

    expect(prompt).toContain('<experiences>')
    expect(prompt).toContain('~/.quickforge/memory/experiences')
    expect(prompt).toContain('index: index.md')
    expect(prompt).not.toContain('- 构建失败先清 dist 再重新跑')
    expect(prompt).toContain('When a task matches a highlight or familiar recurring pattern')
    expect(prompt).toContain('`list_memory_notes` (scope "experience")')
    expect(prompt).toContain('otherwise skip browsing')
    expect(prompt).toContain('（特殊）')
    expect(prompt).toContain('★')
    expect(prompt).not.toContain('system-maintained recall footer')
  })

  it('renders bounded active highlights and caps prompt highlight budget', () => {
    expect(MAX_PROMPT_HIGHLIGHTS).toBe(8)
    expect(MAX_PROMPT_HIGHLIGHTS_CHARS).toBe(500)

    const manyEntries = Array.from({ length: 20 }, (_, index) => ({
      title: `entry-${index + 1}`,
    }))
    expect(buildNoteHighlights(manyEntries)).toHaveLength(MAX_PROMPT_HIGHLIGHTS)

    const longEntries = Array.from({ length: 8 }, (_, index) => ({
      title: `long-${index + 1}-${'x'.repeat(120)}`,
    }))
    const charBounded = buildNoteHighlights(longEntries)
    expect(charBounded.length).toBeGreaterThan(0)
    expect(charBounded.join('\n').length).toBeLessThanOrEqual(MAX_PROMPT_HIGHLIGHTS_CHARS)

    const prompt = composeSystemPrompt({
      workingMemory: {
        enabled: true,
        path: '/tmp/qf/notes',
        prompt: 'One note per topic',
        count: 8,
        highlights: ['[quickforge] 构建先清 dist', '测试需隔离 dataDir'],
      },
      experiences: {
        path: '/tmp/qf/experiences',
        displayPath: '~/.quickforge/memory/experiences',
        count: 5,
        highlights: ['★ 改配置前先备份', '本项目构建步骤（特殊）'],
      },
    })

    expect(prompt).toContain('Active working-memory highlights (top 2 of 8')
    expect(prompt).toContain('- [quickforge] 构建先清 dist')
    expect(prompt).toContain('Active experience highlights (top 2 of 5')
    expect(prompt).toContain('- ★ 改配置前先备份')
    expect(prompt).not.toContain('system-maintained recall footer')
  })

  it('keeps the experience section out of the prompt when the library is empty', () => {
    expect(composeSystemPrompt({ experiences: null })).not.toContain('<experiences>')
  })

  it('injects a one-sentence continuity trigger only when the quickforge-api skill is available', () => {
    expect(composeSystemPrompt({ skills: [] })).not.toContain('<continuity>')
    expect(composeSystemPrompt({ skills: [{ name: 'skill-creator' }] })).not.toContain('<continuity>')

    const prompt = composeSystemPrompt({ skills: [{ name: 'quickforge-api' }] })
    expect(prompt).toContain('<continuity>')
    expect(prompt).toContain('schedule a `[自约]` shift via `quickforge-api`')
    expect(prompt).toContain('silence beats noise')
    expect(prompt).toContain('activate `quickforge-api` first for shift rules and hard limits')
    expect(prompt).not.toContain('Two kinds of shift')
    expect(prompt).not.toContain('task-add --self-scheduled')
  })

  it('injects bot identity unconditionally for bots, scopes project delegation to quickforge-api, and omits continuity', () => {
    const withoutSkill = composeSystemPrompt({ botIdentity: true, skills: [] })
    expect(withoutSkill).toContain('<bot_identity>')
    expect(withoutSkill).toContain('You are a resident bot, not a one-off chat')
    expect(withoutSkill).toContain('During autonomous `[心跳]` turns')
    expect(withoutSkill).toContain('do not create standing [自约] scheduled tasks')
    expect(withoutSkill).toContain('`quickforge-api` skill is not enabled')
    expect(withoutSkill).not.toContain('spawn --project <project id>')
    expect(withoutSkill).not.toContain('<continuity>')

    const withSkill = composeSystemPrompt({ botIdentity: true, skills: [{ name: 'quickforge-api' }] })
    expect(withSkill).toContain('<bot_identity>')
    expect(withSkill).toContain('a question about its code, a bug to investigate, a change to make')
    expect(withSkill).toContain('let it research or implement there')
    expect(withSkill).toContain('spawn --project <project id>')
    expect(withSkill).toContain('verify it yourself')
    expect(withSkill).not.toContain('<continuity>')
  })

  it('uses dedicated bot_memory_policy and bot_memory sections for bot sessions', () => {
    const prompt = composeSystemPrompt({
      botIdentity: true,
      globalMemory: {
        enabled: true,
        source: 'bot workspace MEMORY.md',
        content: '## 在做的事\n- 巡检构建',
      },
    })
    expect(prompt).toContain('<bot_memory_policy>')
    expect(prompt).toContain('<bot_memory source="bot workspace MEMORY.md">')
    expect(prompt).toContain('## 在做的事')
    expect(prompt).not.toContain('<memory_policy>')
    expect(prompt).not.toContain('<global_user_memory')
  })

  it('keeps the bot identity block out of ordinary sessions even when the skill is on', () => {
    const withSkill = composeSystemPrompt({ skills: [{ name: 'quickforge-api' }] })
    expect(withSkill).toContain('<continuity>')
    expect(withSkill).not.toContain('<bot_identity>')

    const noArgs = composeSystemPrompt()
    expect(noArgs).not.toContain('<bot_identity>')
  })
})
