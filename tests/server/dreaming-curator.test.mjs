import { describe, expect, it } from 'vitest'
import {
  CURATOR_MAX_TOOL_CALLS,
  createCuratorToolGuard,
  curatorSessionIdFor,
  housekeepingSessionIdFor,
} from '../../server/dreaming/curator.mjs'
import {
  CURATOR_SYSTEM_PROMPT,
  HOUSEKEEPING_SYSTEM_PROMPT,
  buildCuratorUserPrompt,
  buildHousekeepingUserPrompt,
} from '../../server/dreaming/prompt.mjs'
import { MAX_NOTE_NAME_CHARS, formatLocalDateTime } from '../../server/note-store.mjs'
import { MEMORY_NOTE_TOOL_NAMES } from '../../server/tools/memory-notes.mjs'

/**
 * The curator edits the user's memory unattended, so the parts worth testing are
 * the ones that hold even when the model misbehaves: which tools it can reach, how
 * much it can do, and what the prompt promises it cannot do.
 */

const toolCall = (name) => ({ toolCall: { id: 't1', name, arguments: {} } })

describe('curator tool guard', () => {
  it('allows only the memory note tools', async () => {
    const guard = createCuratorToolGuard()
    for (const name of MEMORY_NOTE_TOOL_NAMES) {
      await expect(guard.beforeToolCall(toolCall(name))).resolves.toBeUndefined()
    }
    for (const name of ['run_command', 'write_file', 'read_file', 'activate_skill']) {
      await expect(guard.beforeToolCall(toolCall(name))).resolves.toMatchObject({ block: true })
    }
    expect(guard.state.blocked.every((entry) => entry.reason === 'not_allowed')).toBe(true)
  })

  it('stops at the tool-call budget instead of running forever', async () => {
    const guard = createCuratorToolGuard({ maxToolCalls: 2 })
    await expect(guard.beforeToolCall(toolCall('list_memory_notes'))).resolves.toBeUndefined()
    await expect(guard.beforeToolCall(toolCall('read_memory_note'))).resolves.toBeUndefined()
    await expect(guard.beforeToolCall(toolCall('read_memory_note'))).resolves.toMatchObject({ block: true })
    expect(guard.state.toolCalls).toBe(3)
    expect(guard.state.blocked.at(-1)?.reason).toBe('over_budget')
    expect(CURATOR_MAX_TOOL_CALLS).toBeGreaterThan(2)
  })

  it('uses a namespaced agent session id so curator turns never appear as chats', () => {
    expect(curatorSessionIdFor('run1', 'sess1')).toBe('dreaming:run1:sess1')
  })
})

describe('curator prompt contract', () => {
  it('says one session only and forbids touching the skills folder', () => {
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/one finished session/i)
    expect(CURATOR_SYSTEM_PROMPT).toContain('~/.quickforge/skills')
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/never create or edit/i)
  })

  it('forbids deleting and names archiving as the way out', () => {
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/Never delete/)
    expect(CURATOR_SYSTEM_PROMPT).toContain('_archive/')
    expect(CURATOR_SYSTEM_PROMPT).toContain(`at most ${MAX_NOTE_NAME_CHARS} characters`)
  })

  it('tells the model the index is generated, so it must not write it', () => {
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/index\.md.*generated|generated.*index\.md/is)
  })

  it('assigns directory-level retirement of finished one-off notes', () => {
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/archive the notes whose whole point is a completed one-off event/i)
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/Old but true is not stale/)
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/When unsure, keep/)
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/Rewrite that status line/i)
    const sweep = CURATOR_SYSTEM_PROMPT.match(/working memory only, never to the experience library/i)
    expect(sweep).not.toBeNull()
  })

  it('organizes and archives by time and recall with stricter rules for experiences', () => {
    expect(CURATOR_SYSTEM_PROMPT).toContain('Organizing and archiving by time and recall')
    expect(CURATOR_SYSTEM_PROMPT).toContain('Current time')
    expect(CURATOR_SYSTEM_PROMPT).toContain('3+ times')
    expect(CURATOR_SYSTEM_PROMPT).toContain('> 30 days')
    expect(CURATOR_SYSTEM_PROMPT).toContain('> 60 days')
    expect(CURATOR_SYSTEM_PROMPT).toContain('> 90 days')
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/Never archive an experience solely because/i)
    expect(CURATOR_SYSTEM_PROMPT).toMatch(/Do not fabricate, edit, or reset recall timestamps/i)
  })

  it('puts the session header, current time, language directive and transcript in the user message', () => {
    const now = new Date(2026, 11, 11, 10, 23, 49).getTime()
    const prompt = buildCuratorUserPrompt({
      session: {
        sessionId: 'sess-1',
        projectId: 'proj-1',
        title: '发布小版本',
        updatedAt: Date.UTC(2026, 0, 2),
        messageCount: 12,
      },
      transcript: 'user: 发布一个小版本',
      periodFrom: Date.UTC(2026, 0, 2),
      periodTo: Date.UTC(2026, 0, 3),
      now,
      contentLanguage: 'zh',
    })
    expect(prompt).toContain(`Current time: ${formatLocalDateTime(now)}`)
    expect(prompt).toContain('Session: sess-1')
    expect(prompt).toContain('Project: proj-1')
    expect(prompt).toContain('发布小版本')
    expect(prompt).toContain('Simplified Chinese')
    expect(prompt).toContain('<transcript>')
  })

  it('leaves the language unconstrained when detection failed', () => {
    const prompt = buildCuratorUserPrompt({
      session: { sessionId: 's', projectId: null, title: '', updatedAt: 0, messageCount: 1 },
      transcript: 'user: hi',
      periodFrom: 0,
      periodTo: 1,
      contentLanguage: null,
    })
    expect(prompt).toContain('the language the user uses')
  })

  it('defines a dedicated Phase 2 housekeeping prompt and namespaced session id', () => {
    expect(housekeepingSessionIdFor('run1')).toBe('dreaming:run1:housekeeping')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('sort: "oldest"')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('sort: "most_recalled"')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('archived: true')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('3+ times')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('> 30 days')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('> 60 days')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain('> 90 days')
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toMatch(/Never archive an experience solely because/i)
    expect(HOUSEKEEPING_SYSTEM_PROMPT).toContain(`within ${MAX_NOTE_NAME_CHARS} characters`)

    const now = new Date(2026, 11, 11, 3, 0, 0).getTime()
    const userPrompt = buildHousekeepingUserPrompt({
      periodFrom: now - 86_400_000,
      periodTo: now,
      now,
      sessionsProcessed: 0,
      contentLanguage: 'zh',
    })
    expect(userPrompt).toContain(`Current time: ${formatLocalDateTime(now)}`)
    expect(userPrompt).toContain('Sessions processed before housekeeping: 0')
    expect(userPrompt).toContain('Simplified Chinese')

    const expOnlyCurator = buildCuratorUserPrompt({
      session: { sessionId: 's', projectId: null, title: '', updatedAt: 0, messageCount: 1 },
      transcript: 'user: hi',
      periodFrom: 0,
      periodTo: 1,
      allowWorkingMemoryScope: false,
    })
    expect(expOnlyCurator).toContain('Operate ONLY on `scope: "experience"`')

    const expOnlyHousekeeping = buildHousekeepingUserPrompt({
      periodFrom: now - 86_400_000,
      periodTo: now,
      now,
      sessionsProcessed: 0,
      allowWorkingMemoryScope: false,
    })
    expect(expOnlyHousekeeping).toContain('ONLY `scope: "experience"`')
  })
})
