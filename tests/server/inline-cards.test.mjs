import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import { applySqliteMigrations } from '../../server/sqlite/migrations.mjs'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'
import {
  inlineCardItemId,
  parseSafeInlineCardReply,
} from '../../server/inline-cards/parser.mjs'
import {
  listSessionInlineCards,
  patchInlineCardValues,
} from '../../server/inline-cards/repository.mjs'
import {
  buildPendingInlineCardContextPrompt,
  commitSessionInlineCardAction,
  formatCardSubmissionReply,
  formatMessageInlineCardsForCompaction,
  getSubmittedInlineCardReply,
  syncAssistantMessageInlineCards,
} from '../../server/inline-cards/service.mjs'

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

describe('server inline cards parser and fence protection', () => {
  it('parses bare <card> blocks and explicit ```card fences while protecting ordinary code blocks', () => {
    const reply = [
      'Here is a React example:',
      '```tsx',
      '<Card title="Demo"><Button>Click</Button></Card>',
      '```',
      '',
      'Here is raw HTML:',
      '```html',
      '<card title="Ignored"><stat label="A" value="1" /></card>',
      '```',
      '',
      'And a real card:',
      '<card title="Real Metrics">',
      '<stat label="Latency" value="12ms" tone="good" />',
      '</card>',
      '',
      'And an explicit card fence:',
      '```card',
      '<card title="Explicit Fence">',
      '<badge tone="success">OK</badge>',
      '</card>',
      '```',
    ].join('\n')

    const parsed = parseSafeInlineCardReply(reply, { streaming: false })
    const cards = parsed.segments.filter((segment) => segment.type === 'card')
    const texts = parsed.segments.filter((segment) => segment.type === 'text').map((segment) => segment.text).join('\n')

    expect(cards).toHaveLength(2)
    expect(cards[0].card.header?.title).toBe('Real Metrics')
    expect(cards[1].card.header?.title).toBe('Explicit Fence')
    expect(texts).toContain('<Card title="Demo"><Button>Click</Button></Card>')
    expect(texts).toContain('<card title="Ignored"><stat label="A" value="1" /></card>')
  })

  it('does not stall streaming when an unclosed tsx code fence contains <Card>', () => {
    const streamingReply = 'Example:\n```tsx\n<Card title="InProgress"'
    const parsed = parseSafeInlineCardReply(streamingReply, { streaming: true })

    expect(parsed.pending).toBe(false)
    expect(parsed.segments.every((segment) => segment.type === 'text')).toBe(true)
    expect(parsed.segments[0].text).toContain('<Card title="InProgress"')
  })
})

describe('server inline cards persistence, concurrency, context injection, and compaction', () => {
  let db

  beforeEach(() => {
    db = createTestDb()
    seedSessionRow(db, { scope: 'global', projectId: '', sessionId: 'sess-1' })
  })

  afterEach(() => {
    db.close()
  })

  it('materializes interactive cards idempotently, merges concurrent field patches without dropping edits, and enforces CAS version checks', async () => {
    const text = [
      'Please confirm deployment settings:',
      '<card title="Deploy Config">',
      '<input name="owner" label="Owner" required />',
      '<toggle name="canary" label="Canary rollout" />',
      '<button primary submit action="deploy">Deploy</button>',
      '</card>',
    ].join('\n')
    const assistantMsg = {
      role: 'assistant',
      timestamp: 1700000000000,
      content: [{ type: 'text', text }],
    }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [assistantMsg] })

    const first = await syncAssistantMessageInlineCards(session, assistantMsg, 0, {
      force: true,
      emit: false,
      database: db,
    })
    expect(first.created).toHaveLength(1)
    const cardId = first.created[0].id

    const second = await syncAssistantMessageInlineCards(session, assistantMsg, 0, {
      force: true,
      emit: false,
      database: db,
    })
    expect(second.created).toHaveLength(0)

    const patchA = patchInlineCardValues({
      cardId,
      scope: 'global',
      projectId: '',
      sessionId: 'sess-1',
      valuesPatch: { owner: 'Alice' },
      now: '2026-12-14T10:00:01.000Z',
    }, db)
    expect(patchA.ok).toBe(true)
    expect(patchA.record.version).toBe(2)

    const patchB = patchInlineCardValues({
      cardId,
      scope: 'global',
      projectId: '',
      sessionId: 'sess-1',
      valuesPatch: { canary: true },
      now: '2026-12-14T10:00:02.000Z',
    }, db)
    expect(patchB.ok).toBe(true)
    expect(patchB.record.version).toBe(3)
    expect(patchB.record.values).toEqual({ owner: 'Alice', canary: true })
    expect(Object.keys(patchB.record.valuesEditedAt)).toEqual(['owner', 'canary'])

    const staleSubmit = await commitSessionInlineCardAction(session, cardId, {
      action_id: first.created[0].actions[0].id,
      version: 1,
      form_value: { owner: 'Alice', canary: true },
    }, { emit: false, database: db })
    expect(staleSubmit.ok).toBe(false)
    expect(staleSubmit.code).toBe('VERSION_CONFLICT')
    expect(staleSubmit.record.version).toBe(3)

    const missingRequired = await commitSessionInlineCardAction(session, cardId, {
      action_id: first.created[0].actions[0].id,
      version: 3,
      form_value: { owner: '' },
    }, { emit: false, database: db })
    expect(missingRequired.ok).toBe(false)
    expect(missingRequired.code).toBe('VALIDATION_FAILED')
    expect(missingRequired.feedback.errors.owner).toBeTruthy()

    const committed = await commitSessionInlineCardAction(session, cardId, {
      action_id: first.created[0].actions[0].id,
      version: 3,
      button_text: 'Deploy',
      form_value: { owner: 'Alice', canary: true },
    }, { emit: false, database: db })
    expect(committed.ok).toBe(true)
    expect(committed.record.status).toBe('done')
    expect(committed.record.version).toBe(4)
    expect(committed.replyText).toContain('Alice')

    const duplicate = await commitSessionInlineCardAction(session, cardId, {
      action_id: first.created[0].actions[0].id,
      version: 4,
    }, { emit: false, database: db })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.code).toBe('ALREADY_SUBMITTED')
  })

  it('injects unseen silent checklist edits once and formats compaction text with persisted values', async () => {
    const text = [
      'Pre-release checklist:',
      '<card title="Checklist">',
      '<toggle name="tests" label="Run unit tests" />',
      '<toggle name="docs" label="Update docs" />',
      '</card>',
    ].join('\n')
    const assistantMsg = {
      role: 'assistant',
      timestamp: 1700000001234,
      content: [{ type: 'text', text }],
    }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [assistantMsg] })
    const { created } = await syncAssistantMessageInlineCards(session, assistantMsg, 0, {
      force: true,
      emit: false,
      database: db,
    })
    const cardId = created[0].id

    patchInlineCardValues({
      cardId,
      scope: 'global',
      projectId: '',
      sessionId: 'sess-1',
      valuesPatch: { tests: true },
      now: '2026-12-14T10:05:00.000Z',
    }, db)

    const contextPrompt = await buildPendingInlineCardContextPrompt(session, { force: true, database: db })
    expect(contextPrompt).toContain('<inline_card_updates>')
    expect(contextPrompt).toContain('Run unit tests')

    const secondPrompt = await buildPendingInlineCardContextPrompt(session, { force: true, database: db })
    expect(secondPrompt).toBeNull()

    const cards = listSessionInlineCards({ scope: 'global', projectId: '', sessionId: 'sess-1' }, db)
    const itemId = inlineCardItemId(assistantMsg, 0)
    const itemCards = cards.filter((card) => card.source.itemId === itemId)
    const compacted = formatMessageInlineCardsForCompaction(text, itemCards)
    expect(compacted).not.toContain('<card')
    expect(compacted).toContain('Checklist')
    expect(compacted).toContain('Run unit tests')
  })

  it('cascades deletion of inline cards when the parent session row is deleted', async () => {
    const text = '<card title="Quick Pick"><choice name="env" options="Staging|Prod" /></card>'
    const assistantMsg = { role: 'assistant', timestamp: 1700000002000, content: [{ type: 'text', text }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [assistantMsg] })

    await syncAssistantMessageInlineCards(session, assistantMsg, 0, { force: true, emit: false, database: db })
    expect(listSessionInlineCards({ scope: 'global', projectId: '', sessionId: 'sess-1' }, db)).toHaveLength(1)

    db.prepare('DELETE FROM sessions WHERE scope = ? AND project_id = ? AND session_id = ?').run('global', '', 'sess-1')
    expect(listSessionInlineCards({ scope: 'global', projectId: '', sessionId: 'sess-1' }, db)).toHaveLength(0)
  })

  it('works end-to-end against the default getSqliteStorage() controlled handle without explicit db injection', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'qf-inline-cards-db-'))
    try {
      const handle = await initializeSqliteStorage({ dataDir: tempDir })
      seedSessionRow(handle, { scope: 'global', projectId: '', sessionId: 'sess-live' })
      const text = '<card title="Live Handle"><toggle name="ok" label="Verified" /><button primary submit action="go">Go</button></card>'
      const assistantMsg = { role: 'assistant', timestamp: 1700000009999, content: [{ type: 'text', text }] }
      const session = createFakeSession({ sessionId: 'sess-live', messages: [assistantMsg] })

      const synced = await syncAssistantMessageInlineCards(session, assistantMsg, 0, { force: true, emit: false })
      expect(synced.created).toHaveLength(1)
      const cardId = synced.created[0].id

      const patched = patchInlineCardValues({
        cardId,
        scope: 'global',
        projectId: '',
        sessionId: 'sess-live',
        valuesPatch: { ok: true },
      })
      expect(patched.ok).toBe(true)
      expect(patched.record.values.ok).toBe(true)

      const committed = await commitSessionInlineCardAction(session, cardId, {
        action_id: synced.created[0].actions[0].id,
        version: patched.record.version,
        form_value: { ok: true },
      }, { emit: false })
      expect(committed.ok).toBe(true)
      expect(committed.record.status).toBe('done')
    } finally {
      await closeSqliteStorage()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('strips unclicked non-submit button lines from submission replies so the chosen action is unambiguous', async () => {
    const text = [
      '<card title="Release Schedule">',
      '<input name="batch" label="Batches" type="number" default="3" required />',
      '<button primary submit action="confirm">Confirm</button>',
      '<button danger action="cancel">Cancel</button>',
      '</card>',
    ].join('\n')
    const assistantMsg = { role: 'assistant', timestamp: 1700000012345, content: [{ type: 'text', text }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [assistantMsg] })
    const { created } = await syncAssistantMessageInlineCards(session, assistantMsg, 0, {
      force: true,
      emit: false,
      database: db,
    })
    const confirmAction = created[0].actions.find((item) => item.actionName === 'confirm')
    const committed = await commitSessionInlineCardAction(session, created[0].id, {
      action_id: confirmAction.id,
      version: 1,
      button_text: 'Confirm',
      form_value: { batch: '3' },
    }, { emit: false, database: db })

    expect(committed.ok).toBe(true)
    const reply = formatCardSubmissionReply(committed.record)
    expect(reply).toContain('已点击操作：Confirm (confirm)')
    expect(reply).not.toContain('［Cancel］')
    expect(committed.userMessage?.details?.inlineCardSubmission).toMatchObject({
      cardTitle: 'Release Schedule',
      kind: 'button',
      actionLabel: 'Confirm',
      actionName: 'confirm',
      fields: [{ name: 'batch', label: 'Batches', value: '3' }],
    })
  })

  it('produces compact structured choice receipt omitting static body text and supports retry-dispatch with note', async () => {
    const text = [
      '<card title="Deploy Strategy">',
      'Long background paragraph that should not be repeated verbatim in the user bubble.',
      '<choice name="mode" label="Mode" options="Canary|BlueGreen" />',
      '</card>',
    ].join('\n')
    const assistantMsg = { role: 'assistant', timestamp: 1700000018888, content: [{ type: 'text', text }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [assistantMsg] })
    const { created } = await syncAssistantMessageInlineCards(session, assistantMsg, 0, {
      force: true,
      emit: false,
      database: db,
    })
    const cardId = created[0].id
    const beforeSubmit = getSubmittedInlineCardReply(session, cardId, { database: db })
    expect(beforeSubmit.ok).toBe(false)
    expect(beforeSubmit.code).toBe('NOT_SUBMITTED')

    const canaryAction = created[0].actions.find((item) => item.optionValue === 'Canary')
    const committed = await commitSessionInlineCardAction(session, cardId, {
      action_id: canaryAction.id,
      version: 1,
      button_text: 'Canary',
      form_value: { mode: 'Canary' },
      note: 'Please keep batch timeout at 60s',
    }, { emit: false, database: db })

    expect(committed.ok).toBe(true)
    expect(committed.submission).toMatchObject({
      cardTitle: 'Deploy Strategy',
      kind: 'choice',
      actionLabel: 'Canary',
      fields: [],
      note: 'Please keep batch timeout at 60s',
    })
    expect(committed.replyText).toContain('[卡片回答] Deploy Strategy')
    expect(committed.replyText).toContain('已选择：Canary')
    expect(committed.replyText).toContain('补充说明：Please keep batch timeout at 60s')
    expect(committed.replyText).not.toContain('Long background paragraph')

    const retried = getSubmittedInlineCardReply(session, cardId, {
      note: 'Please keep batch timeout at 60s',
      database: db,
    })
    expect(retried.ok).toBe(true)
    expect(retried.record.version).toBe(committed.record.version)
    expect(retried.userMessage.details.inlineCardSubmission.note).toBe('Please keep batch timeout at 60s')
  })

  it('collects initial values, validates numeric bounds/steps, and formats receipts for v0.2 slider, rating, and checklist fields', async () => {
    const text = [
      '<card title="Recipe Tuning">',
      '<slider name="dose" label="用量" min="1" max="10" step="0.5" unit="g" default="2.5" />',
      '<rating name="score" label="口感评分" required />',
      '<checklist title="准备工作">',
      '  <toggle name="preheat" label="预热设备" checked />',
      '  <toggle name="weigh" label="称量豆子" />',
      '</checklist>',
      '<calc name="water" value="{dose * 15}" />',
      '<stat label="建议水量" value="{water}" unit="ml" />',
      '<button primary submit action="save">保存配方</button>',
      '</card>',
    ].join('\n')
    const assistantMsg = { role: 'assistant', timestamp: 1700000019999, content: [{ type: 'text', text }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [assistantMsg] })

    const { created } = await syncAssistantMessageInlineCards(session, assistantMsg, 0, {
      force: true,
      emit: false,
      database: db,
    })
    expect(created).toHaveLength(1)
    expect(created[0].values).toEqual({ dose: 2.5, preheat: true })

    const saveAction = created[0].actions.find((item) => item.actionName === 'save')
    expect(saveAction).toBeTruthy()

    const invalid = await commitSessionInlineCardAction(session, created[0].id, {
      action_id: saveAction.id,
      version: 1,
      button_text: '保存配方',
      form_value: { dose: 2.3, score: '' },
    }, { emit: false, database: db })
    expect(invalid.ok).toBe(false)
    expect(invalid.feedback?.errors?.dose).toBeTruthy()
    expect(invalid.feedback?.errors?.score).toBeTruthy()

    const committed = await commitSessionInlineCardAction(session, created[0].id, {
      action_id: saveAction.id,
      version: 1,
      button_text: '保存配方',
      form_value: { dose: 3.5, score: 4, preheat: true, weigh: false },
    }, { emit: false, database: db })
    expect(committed.ok).toBe(true)
    expect(committed.submission.fields).toEqual([
      { name: 'dose', label: '用量', value: '3.5 g' },
      { name: 'score', label: '口感评分', value: '4/5' },
      { name: 'preheat', label: '预热设备', value: '是' },
      { name: 'weigh', label: '称量豆子', value: '否' },
    ])
    expect(committed.replyText).toContain('- 用量：3.5 g')
    expect(committed.replyText).toContain('- 口感评分：4/5')
    expect(committed.replyText).toContain('- 预热设备：是')
  })
})

describe('system prompt pluggable inline-cards injection', () => {
  it('omits <inline_cards> when disabled and injects sanitized prompt with ask_user boundary when enabled', () => {
    const disabledPrompt = composeSystemPrompt({ enabledPluginFeatures: [] })
    expect(disabledPrompt).not.toContain('<inline_cards>')

    const enabledPrompt = composeSystemPrompt({ enabledPluginFeatures: ['inline-cards'] })
    expect(enabledPrompt).toContain('<inline_cards>')
    expect(enabledPrompt).toContain('ask_user')
    expect(enabledPrompt).toContain('inline-cards')
    expect(enabledPrompt).not.toContain('hob-cards')
  })
})
