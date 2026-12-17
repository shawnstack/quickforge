import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applySqliteMigrations } from '../../server/sqlite/migrations.mjs'
import { parseSafeInlineCardReply } from '../../server/inline-cards/parser.mjs'
import { patchInlineCardValues } from '../../server/inline-cards/repository.mjs'
import { commitSessionInlineCardAction, syncAssistantMessageInlineCards } from '../../server/inline-cards/service.mjs'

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

describe('server inline cards parser nested code-fence restoration', () => {
  it('restores masked <card> tags inside fenced code blocks nested within a <card> without leaking PUA sentinels', () => {
    const reply = [
      'Outer example:',
      '```tsx',
      '<Card title="OuterExample" />',
      '```',
      '',
      '<card title="Code Inside Card">',
      'See snippet:',
      '```html',
      '<card title="NestedLiteral"><stat label="A" value="1" /></card>',
      '```',
      '</card>',
    ].join('\n')

    const parsed = parseSafeInlineCardReply(reply, { streaming: false })
    const cards = parsed.segments.filter((segment) => segment.type === 'card')
    const texts = parsed.segments.filter((segment) => segment.type === 'text').map((segment) => segment.text).join('\n')

    expect(cards).toHaveLength(1)
    expect(texts).toContain('<Card title="OuterExample" />')
    expect(texts).not.toMatch(/[\uE000\uE001]/)
    const serializedCard = JSON.stringify(cards[0].card)
    expect(serializedCard).toContain('<card title=\\"NestedLiteral\\">')
    expect(serializedCard).not.toMatch(/[\uE000\uE001]/)
    expect(JSON.stringify(parsed.issues)).not.toMatch(/[\uE000\uE001]/)
  })
})

describe('server inline cards allow-custom cross-layer contract', () => {
  let db

  beforeEach(() => {
    db = createTestDb()
    seedSessionRow(db, { scope: 'global', projectId: '', sessionId: 'sess-1' })
  })

  afterEach(() => {
    db.close()
  })

  it('resolves allow-custom quick-choice custom text without leaking __custom, blocks blank custom submission, and clears stale __custom on preset switch', async () => {
    const quickChoiceText = [
      '<card title="周末去哪">',
      '<choice name="spot" label="目的地" allow-custom>',
      '<option value="chengdu">成都</option>',
      '<option value="hangzhou">杭州</option>',
      '</choice>',
      '</card>',
    ].join('\n')
    const msgA = { role: 'assistant', timestamp: 1700000001100, content: [{ type: 'text', text: quickChoiceText }] }
    const msgB = { role: 'assistant', timestamp: 1700000001200, content: [{ type: 'text', text: quickChoiceText }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [msgA, msgB] })

    const syncedA = await syncAssistantMessageInlineCards(session, msgA, 0, { force: true, emit: false, database: db })
    const cardA = syncedA.created[0]
    const customActionA = cardA.actions.find((item) => item.optionValue === '__custom__')
    expect(customActionA).toBeTruthy()

    const blankQuickCustom = await commitSessionInlineCardAction(session, cardA.id, {
      action_id: customActionA.id,
      version: 1,
      form_value: { spot: '__custom__', spot__custom: '   ' },
    }, { emit: false, database: db })
    expect(blankQuickCustom.ok).toBe(false)
    expect(blankQuickCustom.code).toBe('VALIDATION_FAILED')
    expect(blankQuickCustom.feedback?.errors?.spot).toBeTruthy()

    const submittedCustom = await commitSessionInlineCardAction(session, cardA.id, {
      action_id: customActionA.id,
      version: 1,
      form_value: { spot: '__custom__', spot__custom: '大理古城' },
    }, { emit: false, database: db })
    expect(submittedCustom.ok).toBe(true)
    expect(submittedCustom.submission.actionLabel).toBe('大理古城')
    expect(submittedCustom.submission.fields).toEqual([])
    expect(submittedCustom.replyText).toContain('已选择：大理古城')
    expect(submittedCustom.replyText).not.toContain('spot__custom')
    expect(submittedCustom.replyText).not.toContain('自己写')

    const syncedB = await syncAssistantMessageInlineCards(session, msgB, 1, { force: true, emit: false, database: db })
    const cardB = syncedB.created[0]
    const presetActionB = cardB.actions.find((item) => item.optionValue === 'chengdu')
    expect(presetActionB).toBeTruthy()

    const patchedCustom = patchInlineCardValues({
      cardId: cardB.id,
      scope: 'global',
      projectId: '',
      sessionId: 'sess-1',
      valuesPatch: { spot: '__custom__', spot__custom: '丽江' },
      now: '2026-12-17T01:00:00.000Z',
    }, db)
    expect(patchedCustom.ok).toBe(true)
    expect(patchedCustom.record.values).toEqual({ spot: '__custom__', spot__custom: '丽江' })

    const submittedPreset = await commitSessionInlineCardAction(session, cardB.id, {
      action_id: presetActionB.id,
      version: patchedCustom.record.version,
      form_value: { spot: 'chengdu' },
    }, { emit: false, database: db })
    expect(submittedPreset.ok).toBe(true)
    expect(submittedPreset.record.values).toEqual({ spot: 'chengdu' })
    expect(submittedPreset.record.result.values).toEqual({ spot: 'chengdu' })
    expect(submittedPreset.submission.actionLabel).toBe('成都')
    expect(submittedPreset.submission.fields).toEqual([])
    expect(submittedPreset.replyText).toContain('已选择：成都')
    expect(submittedPreset.replyText).not.toContain('spot__custom')
    expect(submittedPreset.replyText).not.toContain('丽江')
  })

  it('validates required allow-custom form fields, clears __custom on PATCH preset/null, and preserves unrelated fields', async () => {
    const formText = [
      '<card title="行程表单">',
      '<choice name="spot" label="目的地" required allow-custom>',
      '<option value="chengdu">成都</option>',
      '<option value="hangzhou">杭州</option>',
      '</choice>',
      '<input name="note" label="备注" />',
      '<button primary submit action="confirm">确认</button>',
      '</card>',
    ].join('\n')
    const msg = { role: 'assistant', timestamp: 1700000001300, content: [{ type: 'text', text: formText }] }
    const session = createFakeSession({ sessionId: 'sess-1', messages: [msg] })
    const synced = await syncAssistantMessageInlineCards(session, msg, 0, { force: true, emit: false, database: db })
    const card = synced.created[0]
    const submitAction = card.actions.find((item) => item.submit === true)

    const blankFormCustom = await commitSessionInlineCardAction(session, card.id, {
      action_id: submitAction.id,
      version: 1,
      form_value: { spot: '__custom__', spot__custom: '   ' },
    }, { emit: false, database: db })
    expect(blankFormCustom.ok).toBe(false)
    expect(blankFormCustom.code).toBe('VALIDATION_FAILED')
    expect(blankFormCustom.feedback?.errors?.spot).toBeTruthy()

    const patch1 = patchInlineCardValues({
      cardId: card.id,
      scope: 'global',
      projectId: '',
      sessionId: 'sess-1',
      valuesPatch: { spot: '__custom__', spot__custom: '香格里拉', note: '周末', extra: 'keep', extra__custom: 'unrelated' },
      now: '2026-12-17T01:01:00.000Z',
    }, db)
    expect(patch1.record.values).toEqual({
      spot: '__custom__',
      spot__custom: '香格里拉',
      note: '周末',
      extra: 'keep',
      extra__custom: 'unrelated',
    })

    const patch2 = patchInlineCardValues({
      cardId: card.id,
      scope: 'global',
      projectId: '',
      sessionId: 'sess-1',
      valuesPatch: { spot: 'hangzhou', note: null, extra: 'updated' },
      now: '2026-12-17T01:02:00.000Z',
    }, db)
    expect(patch2.record.values).toEqual({
      spot: 'hangzhou',
      extra: 'updated',
      extra__custom: 'unrelated',
    })

    const committedFormCustom = await commitSessionInlineCardAction(session, card.id, {
      action_id: submitAction.id,
      version: patch2.record.version,
      form_value: { spot: '__custom__', spot__custom: '稻城亚丁', extra: null, extra__custom: null },
    }, { emit: false, database: db })
    expect(committedFormCustom.ok).toBe(true)
    expect(committedFormCustom.record.values).toEqual({ spot: '__custom__', spot__custom: '稻城亚丁' })
    expect(committedFormCustom.submission.fields).toEqual([
      { name: 'spot', label: '目的地', value: '稻城亚丁' },
    ])
    expect(committedFormCustom.replyText).toContain('- 目的地：稻城亚丁')
    expect(committedFormCustom.replyText).not.toContain('spot__custom')
  })
})
