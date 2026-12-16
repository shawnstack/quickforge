import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applySqliteMigrations } from '../../server/sqlite/migrations.mjs'
import { parseSafeInlineCardReply } from '../../server/inline-cards/parser.mjs'
import { buildPendingInlineCardContextPrompt, syncAssistantMessageInlineCards } from '../../server/inline-cards/service.mjs'

function createTestDb() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  applySqliteMigrations(db)
  return db
}

function seedSessionRow(db, { scope = 'global', projectId = '', sessionId = 'sess-1' } = {}) {
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO sessions (
      scope, project_id, session_id, title, title_source, created_at, updated_at,
      message_count, state_version, body_json, meta_json, revision, updated_at_ms
    ) VALUES (?, ?, ?, 'Test', 'manual', ?, ?, 0, 1, '{}', '{}', 1, ?)`,
  ).run(scope, projectId, sessionId, now, now, Date.now())
}

function createFakeSession({ scope = 'global', projectId = '', sessionId = 'sess-1', messages = [] } = {}) {
  return {
    scope,
    projectId: projectId || null,
    sessionId,
    projectContext: null,
    pendingInlineCardIssues: null,
    agent: { state: { messages } },
  }
}

describe('server inline cards v0.3.1 parser recovery', () => {
  let db

  beforeEach(() => {
    db = createTestDb()
    seedSessionRow(db)
  })

  afterEach(() => {
    db.close()
  })

  it('recovers from an unclosed half-written tag with card_cut while preserving subsequent prose and cards', async () => {
    const text = [
      '<card title="Truncated"><stat label="Done" value="1" />',
      '<item title="unterminated',
      '',
      '后续正文继续展示。',
      '',
      '<card title="Follow-up"><toggle name="ok" label="Proceed" /><button primary submit action="go">Go</button></card>',
    ].join('\n')

    const parsed = parseSafeInlineCardReply(text, { streaming: false })
    const texts = parsed.segments.filter((segment) => segment.type === 'text').map((segment) => segment.text).join('\n')
    expect(texts).toContain('后续正文继续展示。')

    const msg = { role: 'assistant', timestamp: 1700000044444, content: [{ type: 'text', text }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [msg] })
    const synced = await syncAssistantMessageInlineCards(session, msg, 0, { force: true, emit: false, database: db })

    expect(synced.issues.some((issue) => issue.code === 'card_cut')).toBe(true)
    expect(synced.created).toHaveLength(1)
    expect(synced.created[0].card.header?.title).toBe('Follow-up')
    expect(await buildPendingInlineCardContextPrompt(session, { force: true, database: db })).toContain('<inline_card_syntax_feedback>')
  })

  it('closes a tag missing /> before the next line tag instead of swallowing following elements', () => {
    const text = [
      '<card title="Metrics">',
      '<stat label="Total" value="42"',
      '<stat label="Active" value="18" />',
      '</card>',
    ].join('\n')

    const parsed = parseSafeInlineCardReply(text, { streaming: false })
    const cardSegments = parsed.segments.filter((segment) => segment.type === 'card')
    expect(cardSegments).toHaveLength(1)
    const stats = cardSegments[0].card.body.elements.filter((element) => element.tag === 'stat')
    expect(stats.length).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(cardSegments[0].card)).toContain('Active')
  })
})
