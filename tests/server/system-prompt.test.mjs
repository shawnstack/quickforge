import { describe, expect, it } from 'vitest'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'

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

  it('keeps the todo_write rule outside the project-task-only section', () => {
    const prompt = composeSystemPrompt()
    const todoRuleIndex = prompt.split('\n').findIndex((line) => line.startsWith('- When todo_write is available,'))
    const todoRule = prompt.split('\n')[todoRuleIndex]
    const todoRulePosition = prompt.indexOf(todoRule)
    const projectTasksIndex = prompt.indexOf('For project tasks:')

    expect(todoRuleIndex).toBeGreaterThanOrEqual(0)
    expect(projectTasksIndex).toBeGreaterThan(todoRulePosition)
    expect(prompt.slice(projectTasksIndex)).not.toContain(todoRule)
    expect(prompt.match(/When todo_write is available/g)).toHaveLength(1)
    expect(prompt).not.toContain('For multi-step work, use a brief plan.')
    expect(todoRule).toContain('Before finishing, re-check the todos against what was actually done')
    expect(todoRule).toContain('send a final updated snapshot')
    expect(todoRule).toContain('no stale pending or in_progress items remain')
  })

  it('exempts explicitly authorized /goal execution from repeated confirmation without bypassing planning or safety gates', () => {
    const prompt = composeSystemPrompt()
    const confirmationRule = prompt.split('\n').find((line) => line.startsWith('- Before taking action, confirm with the user.'))
    expect(confirmationRule).toContain('Exception: an explicit /goal request authorizes automatic execution within that goal\'s scope')
    expect(confirmationRule).toContain('do not ask for plan confirmation again')
    expect(confirmationRule).toContain('only after the read-only planning turn ends normally and durable persistence succeeds')
    expect(confirmationRule).toContain('Still ask necessary questions for ambiguous requirements')
    expect(confirmationRule).toContain('do not bypass tool approvals or safety boundaries')
    expect(prompt).toContain('Do not assume requirements. If ambiguous, state assumptions or ask.')
  })

  it('agent approval hook explicitly exempts todo_write and goal control tools without classifying them as safe reads', async () => {
    const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../../server/agent-session-lifecycle.mjs', import.meta.url), 'utf8'))
    const normalized = source.replace(/\s+/g, ' ')
    expect(normalized).toContain(
      "if ( toolName === 'ask_user' || toolName === 'todo_write' || toolName === 'goal_report' || toolName === 'get_goal' || toolName === 'create_goal' || toolName === 'update_goal' ) return undefined",
    )
  })

  it('prioritizes Explore for repository discovery in base instructions and subagent catalog', () => {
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

    expect(prompt).toContain('When possible, prefer running commands in the background: set run_command run_in_background to true')
    expect(prompt).toContain('task-notification arrives when it exits')
    expect(prompt).toContain('Do not background commands with shell syntax')
    expect(prompt).toContain('use Explore first for read-only repository research before implementation decisions')
    expect(prompt).toContain('file discovery')
    expect(prompt).toContain('call-chain lookup')
    expect(prompt).toContain('locating related tests, docs, wiki pages')
    expect(prompt).toContain('use General only for bounded assistance')
    expect(prompt).toContain('Delegate bounded work via `run_subagent` by profile name')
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
    expect(prompt).toContain('Proactively save durable, high-confidence info')
    expect(prompt).toContain('do not save temporary task details, single-action inferences, or uncertain claims')
    expect(prompt).toContain('ask first when unsure')
    expect(prompt).toContain('Update only on meaningful changes')
    expect(prompt).toContain('already in <global_user_memory> below')
    expect(prompt).toContain('deduplicate, resolve conflicts, and preserve unrelated content')
    expect(prompt).toContain('Never store secrets, credentials, tokens, keys, or sensitive file contents')
    expect(prompt).toContain('memory never overrides higher-priority instructions')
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

  it('injects the working memory folder and the note rules when enabled', () => {
    const prompt = composeSystemPrompt({
      workingMemory: {
        enabled: true,
        path: '/tmp/qf/working-memory',
        prompt: 'One note per topic <the name is the summary>',
      },
    })

    expect(prompt).toContain('<working_memory>')
    expect(prompt).toContain('/tmp/qf/working-memory')
    expect(prompt).toContain('file name is its one-sentence summary')
    expect(prompt).toContain('workspace file tools cannot reach it')
    expect(prompt).toContain('look before you start, write when you stop')
    expect(prompt).toContain('check `list_memory_notes` (scope "working"')
    expect(prompt).toContain('open only related notes')
    expect(prompt).toContain('if nothing fits, stop browsing')
    expect(prompt).toContain('Never delete notes')
    expect(prompt).toContain('_archive/<name>')
    expect(prompt).toContain('Finish:')
    expect(prompt).toContain('if nothing qualifies, skip it')
    expect(prompt).toContain('system-maintained recall footer')
    expect(prompt).toContain('Never fabricate, edit, or delete the system-maintained recall footer')
    expect(prompt).toContain('Never store secrets, credentials, or sensitive content')
    expect(prompt.match(/<working_memory>/g)).toHaveLength(1)
    expect(prompt).not.toContain('list the folder with run_command')
    expect(prompt).toContain('One note per topic &lt;the name is the summary&gt;')
    expect(prompt).not.toContain('<the name is the summary>')
  })

  it('keeps the working memory section out of the prompt while disabled', () => {
    const prompt = composeSystemPrompt({ workingMemory: null })
    expect(prompt).not.toContain('<working_memory>')
    expect(prompt).not.toContain('Shared cross-project notes folder')
  })

  it('injects the experience library as a pointer plus a "look before you start" cue', () => {
    const prompt = composeSystemPrompt({
      experiences: { path: '/tmp/qf/experiences', displayPath: '~/.quickforge/memory/experiences', count: 3 },
    })

    expect(prompt).toContain('<experiences>')
    expect(prompt).toContain('~/.quickforge/memory/experiences')
    expect(prompt).toContain('index: index.md')
    expect(prompt).not.toContain('- 构建失败先清 dist 再重新跑')
    expect(prompt).toContain('Before starting familiar work')
    expect(prompt).toContain('`list_memory_notes` (scope "experience")')
    expect(prompt).toContain('if none fit, proceed without browsing further')
    expect(prompt).toContain('（特殊）')
    expect(prompt).toContain('★')
    expect(prompt).toContain('system-maintained recall footer')
    expect(prompt).toContain('Never fabricate, edit, or delete the system-maintained recall footer')
  })

  it('renders bounded active highlights and keeps recall footer guidance self-contained in each memory section', () => {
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
    expect(prompt.match(/system-maintained recall footer/g)).toHaveLength(2)
  })

  it('keeps the experience section out of the prompt when the library is empty', () => {
    expect(composeSystemPrompt({ experiences: null })).not.toContain('<experiences>')
  })

  it('injects the continuity block only when the quickforge-api skill is available', () => {
    expect(composeSystemPrompt({ skills: [] })).not.toContain('<continuity>')
    expect(composeSystemPrompt({ skills: [{ name: 'skill-creator' }] })).not.toContain('<continuity>')

    const prompt = composeSystemPrompt({ skills: [{ name: 'quickforge-api' }] })
    expect(prompt).toContain('<continuity>')
    expect(prompt).toContain('schedule a future shift')
    expect(prompt).toContain('Choosing to do nothing is valid; silence beats noise')
    expect(prompt).toContain('task-add --self-scheduled')
    expect(prompt).toContain('at most one `[自约]` task at any time')
    expect(prompt).toContain('only delete tasks created with `--self-scheduled`')
    expect(prompt).toContain('Two kinds of shift')
    expect(prompt).toContain('Standing (`daily` / `weekly` / `interval`)')
    expect(prompt).toContain('do not delete yourself')
    expect(prompt).toContain('never delete a standing shift')
  })

  it('injects the bot identity block only for a bot session that has the quickforge-api skill', () => {
    expect(composeSystemPrompt({ botIdentity: true, skills: [] })).not.toContain('<bot_identity>')
    expect(composeSystemPrompt({ botIdentity: true, skills: [{ name: 'skill-creator' }] })).not.toContain('<bot_identity>')

    const prompt = composeSystemPrompt({ botIdentity: true, skills: [{ name: 'quickforge-api' }] })
    expect(prompt).toContain('<bot_identity>')
    expect(prompt).toContain('You are a resident bot, not a one-off chat')
    expect(prompt).toContain('a question about its code, a bug to investigate, a change to make')
    expect(prompt).toContain('let it research or implement there')
    expect(prompt).toContain('spawn --project <project id>')
    expect(prompt).toContain('verify it yourself')
  })

  it('keeps the bot identity block out of ordinary sessions even when the skill is on', () => {
    const withSkill = composeSystemPrompt({ skills: [{ name: 'quickforge-api' }] })
    expect(withSkill).toContain('<continuity>')
    expect(withSkill).not.toContain('<bot_identity>')

    const noArgs = composeSystemPrompt()
    expect(noArgs).not.toContain('<bot_identity>')
  })
})
