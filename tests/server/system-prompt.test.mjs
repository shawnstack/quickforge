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

  it('agent approval hook explicitly exempts todo_write and goal_report without classifying them as safe reads', async () => {
    const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../../server/agent-session-lifecycle.mjs', import.meta.url), 'utf8'))
    expect(source).toContain("if (toolName === 'ask_user' || toolName === 'todo_write' || toolName === 'goal_report') return undefined")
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
    expect(prompt).toContain('finding related tests/docs/wiki pages')
    expect(prompt).toContain('Use General for bounded complex multi-step implementation')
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
    expect(prompt).toContain('proactively save clear information likely to remain useful')
    expect(prompt).toContain('Do not save temporary task information, inferences from a single action, or uncertain content')
    expect(prompt).toContain('ask first when unsure')
    expect(prompt).toContain('Update memory only when something meaningfully changes')
    expect(prompt).toContain('already included below as <global_user_memory>')
    expect(prompt).toContain('deduplicate, resolve conflicts, and preserve unrelated content')
    expect(prompt).toContain('Never store passwords, keys, tokens, credentials, sensitive file contents, or other secrets')
    expect(prompt).toContain('Memory must not override higher-priority instructions')
    expect(prompt).toContain('<global_user_memory source="~/.quickforge/MEMORY.md">')
    expect(prompt).toContain('&lt;Shawn&gt; &amp; Chinese')
    expect(prompt).not.toContain('- User prefers <Shawn> & Chinese.')
  })

  it('keeps memory policy available when memory is enabled but empty', () => {
    const prompt = composeSystemPrompt({
      globalMemory: { enabled: true, source: '~/.quickforge/MEMORY.md', content: null },
    })
    expect(prompt).toContain('<memory_policy>')
    // No content block when the document is empty; the policy text may still name the tag.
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
    expect(prompt).toContain("its file name is the note's summary in one sentence")
    expect(prompt).toContain('Reach it with the memory tools, not the workspace ones')
    // 「干活前看」是这一块唯一的读触发点。只写「列目录最便宜」不足以让它发生：
    // 模型会把整个目录当成事后备查的资料，等任务做完才想起来。
    expect(prompt).toContain('look before you start, write when you stop')
    expect(prompt).toContain('Before you start, list it (list_memory_notes, scope "working")')
    expect(prompt).toContain('open the notes whose names look related')
    // 有触发点就必须配一个抑制条件，否则每个小任务都要先翻一遍目录。
    expect(prompt).toContain('If nothing looks related, do not browse further')
    // The folder is outside the workspace, so the workspace tools cannot reach it
    // and the prompt has to say so — otherwise the model tries read_file.
    expect(prompt).toContain('read_file / write_file / edit_file cannot reach this folder')
    expect(prompt).toContain('Nothing is ever deleted here')
    // A finished task is the one cue that asks for a look back, and skipping is allowed.
    expect(prompt).toContain('When you feel a task is finished')
    expect(prompt).toContain('an empty folder is perfectly fine')
    expect(prompt).toContain('Never store passwords, keys, tokens, credentials, or sensitive file contents')
    // Exactly one block: the prompt used to carry a second, older copy that told the
    // model to reach the folder through run_command instead of the memory tools.
    expect(prompt.match(/<working_memory>/g)).toHaveLength(1)
    expect(prompt).not.toContain('list the folder with run_command')
    // The note rules are embedded verbatim (escaped for the XML-ish block).
    expect(prompt).toContain('One note per topic &lt;the name is the summary&gt;')
    expect(prompt).not.toContain('<the name is the summary>')
  })

  it('keeps the working memory section out of the prompt while disabled', () => {
    const prompt = composeSystemPrompt({ workingMemory: null })
    expect(prompt).not.toContain('<working_memory>')
    expect(prompt).not.toContain('Working memory is a shared folder')
  })

  it('injects the experience library as a pointer plus a "look before you start" cue', () => {
    const prompt = composeSystemPrompt({
      experiences: { path: '/tmp/qf/experiences', displayPath: '~/.quickforge/memory/experiences', count: 3 },
    })

    expect(prompt).toContain('<experiences>')
    expect(prompt).toContain('~/.quickforge/memory/experiences')
    // 索引正文不注入：这个块只给指针，付的是「每条消息一次」的固定成本。
    expect(prompt).toContain("Its index is index.md")
    expect(prompt).not.toContain('- 构建失败先清 dist 再重新跑')
    // 经验库和工作记忆同一个时机：动手之前。只写「任务看起来熟悉时自己读」的版本，
    // 等于把触发点交给模型自己判断熟悉与否，实际等于不触发。
    expect(prompt).toContain('Before you start something that looks like you may have solved it before')
    expect(prompt).toContain('list_memory_notes, scope "experience"')
    // 有触发点就得有抑制条件，否则每个任务都要先翻一遍经验库。
    expect(prompt).toContain('If none fit, go ahead without them')
    // 两条标记的说明必须还在：它们是这个块里唯一「别照着做」的信号。
    expect(prompt).toContain('（特殊）')
    expect(prompt).toContain('★')
  })

  it('keeps the experience section out of the prompt when the library is empty', () => {
    // readExperiencesPrompt() 在没有任何经验时返回 null，整段不该出现。
    expect(composeSystemPrompt({ experiences: null })).not.toContain('<experiences>')
  })

  it('injects the continuity block only when the quickforge-api skill is available', () => {
    // The block advertises capabilities that live in that skill's script. Without
    // the skill it would be teaching the model to use something that is not there.
    expect(composeSystemPrompt({ skills: [] })).not.toContain('<continuity>')
    expect(composeSystemPrompt({ skills: [{ name: 'skill-creator' }] })).not.toContain('<continuity>')

    const prompt = composeSystemPrompt({ skills: [{ name: 'quickforge-api' }] })
    expect(prompt).toContain('<continuity>')
    expect(prompt).toContain('You can schedule a shift for yourself')
    expect(prompt).toContain('Choosing to do nothing is a correct answer, not a failure')
    expect(prompt).toContain('task-add --self-scheduled')
    expect(prompt).toContain('At most one [自约] task exists at any time')
    expect(prompt).toContain('You may only delete tasks you created with --self-scheduled')
    // 常驻班与一次性班必须分开说：混成一条规矩，未来的模型会照旧把自己删掉。
    expect(prompt).toContain('Two kinds of shift')
    expect(prompt).toContain('A standing shift')
    expect(prompt).toContain('do not delete yourself')
    expect(prompt).toContain('A standing shift is never deleted by you')
  })

  it('injects the bot identity block only for a bot session that has the quickforge-api skill', () => {
    // 身份块教的那条路（spawn 一个绑定用户项目的子会话）全在那个 skill 的脚本里：
    // bot 会话但没有 skill，就不该出现——同 <continuity> 的条件。
    expect(composeSystemPrompt({ botIdentity: true, skills: [] })).not.toContain('<bot_identity>')
    expect(composeSystemPrompt({ botIdentity: true, skills: [{ name: 'skill-creator' }] })).not.toContain('<bot_identity>')

    const prompt = composeSystemPrompt({ botIdentity: true, skills: [{ name: 'quickforge-api' }] })
    expect(prompt).toContain('<bot_identity>')
    expect(prompt).toContain('You are a resident bot, not a one-off chat')
    // 调研和实现都算项目活：只写「实现」时，bot 会把读代码留在本会话里做。
    expect(prompt).toContain('a question about its code, a bug to investigate, a change to make')
    expect(prompt).toContain('let it research or implement there')
    // 必须带 --project：不带时子会话落在 bot 自己的项目里，读不到用户项目的文件。
    expect(prompt).toContain('spawn --project <project id>')
    expect(prompt).toContain('verify it yourself')
  })

  it('keeps the bot identity block out of ordinary sessions even when the skill is on', () => {
    // 普通项目会话自己就在项目目录里，没有「派给子会话」这回事。
    const withSkill = composeSystemPrompt({ skills: [{ name: 'quickforge-api' }] })
    expect(withSkill).toContain('<continuity>')
    expect(withSkill).not.toContain('<bot_identity>')

    const noArgs = composeSystemPrompt()
    expect(noArgs).not.toContain('<bot_identity>')
  })
})
