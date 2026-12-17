import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import * as pluginRegistry from '../../server/plugins/registry.mjs'
import * as agentManager from '../../server/agent-manager.mjs'
import { agentSessions } from '../../server/agent-session-store.mjs'
import { inlineCardItemId } from '../../server/inline-cards/parser.mjs'
import { listSessionInlineCards, patchInlineCardValues } from '../../server/inline-cards/repository.mjs'
import {
  buildPendingInlineCardContextPrompt,
  listAndEnsureSessionInlineCards,
  syncAssistantMessageInlineCards,
} from '../../server/inline-cards/service.mjs'

function seedSessionRow(db, { scope = 'global', projectId = '', sessionId = 'sess-1' } = {}) {
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO sessions (
      scope, project_id, session_id, title, title_source, created_at, updated_at,
      message_count, state_version, body_json, meta_json, revision, updated_at_ms
    ) VALUES (?, ?, ?, 'Test', 'manual', ?, ?, 0, 1, '{}', '{}', 1, ?)`,
  ).run(scope, projectId, sessionId, now, now, Date.now())
}

function cardMsg(timestamp, text) {
  return {
    role: 'assistant',
    timestamp,
    content: [{ type: 'text', text }],
  }
}

describe('server inline cards rollback cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('deletes only rolled-back assistant inline cards on rollbackSessionMessages, preserves earlier cards, and stops ghost draft injection', async () => {
    vi.spyOn(pluginRegistry, 'isPluginFeatureEnabled').mockResolvedValue(true)
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'qf-inline-cards-rollback-'))
    const previousDataDir = process.env.QUICKFORGE_DATA_DIR
    process.env.QUICKFORGE_DATA_DIR = tempDir
    try {
      const handle = await initializeSqliteStorage({ dataDir: tempDir })
      seedSessionRow(handle, { scope: 'global', projectId: '', sessionId: 'sess-rollback-cards' })

      const templateMarkup = [
        '<card title="Deploy Form">',
        '<input name="owner" label="Owner" required />',
        '<button primary submit action="deploy">Deploy</button>',
        '</card>',
      ].join('\n')

      const messages = [
        { role: 'user', timestamp: 1700000400000, content: 'turn 1' },
        cardMsg(1700000400001, templateMarkup),
        { role: 'user', timestamp: 1700000400002, content: 'turn 2' },
        cardMsg(1700000400003, templateMarkup),
      ]
      const session = {
        scope: 'global',
        projectId: null,
        sessionId: 'sess-rollback-cards',
        status: 'idle',
        projectContext: null,
        contextCompaction: null,
        pendingInlineCardIssues: 'old syntax issue',
        agent: {
          state: { isStreaming: false, messages },
          replaceMessages(next) {
            this.state.messages = next
          },
        },
        messageHistoryMaterialized: true,
        subscribers: new Set(),
        eventBus: { emit: vi.fn() },
        stateVersion: 1,
        logVersion: 1,
        model: { provider: 'mock', id: 'mock-model', contextWindow: 128000 },
        thinkingLevel: 'off',
        createdAt: new Date().toISOString(),
      }
      agentSessions.set('sess-rollback-cards', session)

      const synced = await listAndEnsureSessionInlineCards(session, { force: true, database: handle })
      expect(synced).toHaveLength(2)
      const turn1Card = synced.find((card) => card.source.itemId === inlineCardItemId(messages[1], 1))
      const turn2Card = synced.find((card) => card.source.itemId === inlineCardItemId(messages[3], 3))
      expect(turn1Card).toBeDefined()
      expect(turn2Card).toBeDefined()

      patchInlineCardValues({
        cardId: turn1Card.id,
        scope: 'global',
        projectId: '',
        sessionId: 'sess-rollback-cards',
        valuesPatch: { owner: 'KeepTurn1' },
        now: '2026-12-16T10:00:00.000Z',
      }, handle)
      await buildPendingInlineCardContextPrompt(session, { force: true, database: handle })

      patchInlineCardValues({
        cardId: turn2Card.id,
        scope: 'global',
        projectId: '',
        sessionId: 'sess-rollback-cards',
        valuesPatch: { owner: 'GhostTurn2Draft' },
        now: '2026-12-16T10:05:00.000Z',
      }, handle)

      await agentManager.rollbackSessionMessages('sess-rollback-cards', 2)

      const remaining = listSessionInlineCards({ scope: 'global', projectId: '', sessionId: 'sess-rollback-cards' }, handle)
      expect(remaining).toHaveLength(1)
      expect(remaining[0].id).toBe(turn1Card.id)
      expect(remaining[0].values).toEqual({ owner: 'KeepTurn1' })

      const promptAfterRollback = await buildPendingInlineCardContextPrompt(session, { force: true, database: handle })
      expect(promptAfterRollback).toBeNull()

      const regeneratedAssistant = cardMsg(1700000400099, templateMarkup)
      session.agent.state.messages.push(
        { role: 'user', timestamp: 1700000400090, content: 'turn 2 retry' },
        regeneratedAssistant,
      )
      const regenSync = await syncAssistantMessageInlineCards(session, regeneratedAssistant, 3, {
        force: true,
        emit: false,
        database: handle,
      })
      expect(regenSync.created).toHaveLength(1)
      expect(regenSync.created[0].id).not.toBe(turn2Card.id)
      expect(regenSync.created[0].values).toEqual({})
    } finally {
      agentSessions.delete('sess-rollback-cards')
      await closeSqliteStorage()
      if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
      else process.env.QUICKFORGE_DATA_DIR = previousDataDir
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
