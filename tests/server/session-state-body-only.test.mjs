import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import { createSessionStateRepository } from '../../server/sqlite/session-state-repository.mjs'
import {
  applySessionBatch,
  configureSessionStateService,
  saveSessionStatePair,
} from '../../server/session-state-service.mjs'

const CORRUPTED = 'CORRUPTED-ROW-MUST-SURVIVE'

function makeMessages(count) {
  const result = []
  for (let index = 0; index < count; index += 1) {
    result.push({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: `2026-01-01T00:00:0${index}.000Z` })
  }
  return result
}

const MESSAGES = makeMessages(3)

function stateOf(title, version = 1) {
  return { id: 's-body-only', scope: 'global', stateVersion: version, title, messages: MESSAGES, bodyOpaque: { keep: true } }
}

function metadataOf(title, version = 1) {
  return { id: 's-body-only', scope: 'global', stateVersion: version, title, messageCount: MESSAGES.length }
}

function corruptRow(storage, seq) {
  storage
    .prepare("UPDATE session_messages SET message_json = ?, message_digest = ? WHERE scope = 'global' AND project_id = '' AND session_id = ? AND seq = ?")
    .run(JSON.stringify({ role: 'system', content: CORRUPTED }), 'f'.repeat(64), 's-body-only', seq)
}

function rowJson(storage, seq) {
  return storage
    .prepare("SELECT message_json FROM session_messages WHERE scope = 'global' AND project_id = '' AND session_id = ? AND seq = ?")
    .get('s-body-only', seq)?.message_json
}

describe('body-only 计划不重写消息行（存储 v2）', () => {
  let directory
  let storage
  let repository

  beforeEach(async () => {
    await closeSqliteStorage()
    directory = await mkdtemp(path.join(os.tmpdir(), 'qf-body-only-'))
    storage = await initializeSqliteStorage({ databasePath: path.join(directory, 'state.sqlite3') })
    repository = createSessionStateRepository(storage)
    configureSessionStateService({ repository })
    await saveSessionStatePair({ state: stateOf('Original'), metadata: metadataOf('Original'), expectedRevision: 0 })
  })

  afterEach(async () => {
    await closeSqliteStorage()
    await rm(directory, { recursive: true, force: true })
  })

  it('消息未变、只改标题时：存 body 不动消息行', async () => {
    corruptRow(storage, 0)
    const revision = repository.findBySessionId('s-body-only').revision

    const saved = await saveSessionStatePair({
      state: stateOf('Renamed', 2),
      metadata: metadataOf('Renamed', 2),
      expectedRevision: revision,
    })

    expect(saved.messageStoragePlan).toBe('body-only')
    expect(rowJson(storage, 0)).toContain(CORRUPTED)
    const record = repository.findBySessionId('s-body-only')
    expect(record.state.title).toBe('Renamed')
    expect(record.state.messageStorage).toBe('split')
  })

  it('对照：append 只插新尾行，同样不该碰旧行', async () => {
    corruptRow(storage, 0)
    const revision = repository.findBySessionId('s-body-only').revision
    const grown = [...MESSAGES, { role: 'user', content: 'm3', timestamp: '2026-01-01T00:00:03.000Z' }]

    const saved = await saveSessionStatePair({
      state: { ...stateOf('Grown', 2), messages: grown },
      metadata: { ...metadataOf('Grown', 2), messageCount: grown.length },
      expectedRevision: revision,
    })

    expect(saved.messageStoragePlan).toBe('append')
    expect(rowJson(storage, 0)).toContain(CORRUPTED)
    expect(rowJson(storage, 3)).toContain('m3')
  })

  it('批量 set（存储 v2）：消息未变时同样不动消息行', async () => {
    corruptRow(storage, 0)
    const revision = repository.findBySessionId('s-body-only').revision

    const result = await applySessionBatch([
      {
        store: 'sessions',
        type: 'set',
        key: 's-body-only',
        value: { id: 's-body-only', scope: 'global', title: 'Batch renamed', messages: MESSAGES },
        expectedRevision: revision,
      },
      { store: 'sessions-metadata', type: 'set', key: 's-body-only', value: { title: 'Batch renamed' } },
    ])

    expect(result.saved).toBe(1)
    expect(rowJson(storage, 0)).toContain(CORRUPTED)
    const record = repository.findBySessionId('s-body-only')
    expect(record.state.title).toBe('Batch renamed')
    expect(record.state.messageStorage).toBe('split')
  })

  it('对照：批量 set 里的新尾行必须真的插进去', async () => {
    const revision = repository.findBySessionId('s-body-only').revision
    const grown = [...MESSAGES, { role: 'user', content: 'm3', timestamp: '2026-01-01T00:00:03.000Z' }]

    await applySessionBatch([
      {
        store: 'sessions',
        type: 'set',
        key: 's-body-only',
        value: { id: 's-body-only', scope: 'global', title: 'Batch grown', messages: grown },
        expectedRevision: revision,
      },
    ])

    expect(rowJson(storage, 3)).toContain('m3')
    expect(repository.findBySessionId('s-body-only').state.title).toBe('Batch grown')
  })
})
