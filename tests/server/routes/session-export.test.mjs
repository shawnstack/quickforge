import { describe, expect, it, vi } from 'vitest'
import { sessionExportPage } from '../../../server/routes/session-export.mjs'

vi.mock('../../../server/agent-manager.mjs', () => ({ getSessionState: vi.fn() }))
vi.mock('../../../server/agent-session-store.mjs', () => ({ agentSessions: new Map() }))
vi.mock('../../../server/session-state-service.mjs', () => ({ readSessionStateRecord: vi.fn(), readSessionStateTail: vi.fn() }))
vi.mock('../../../server/sqlite/session-state-repository.mjs', () => ({ createSessionStateRepository: vi.fn() }))
vi.mock('../../../server/message-attachment-lookup.mjs', () => ({}))
vi.mock('../../../server/utils/logger.mjs', () => ({ logger: {} }))

const user = content => ({ role: 'user', content })
const record = { sessionId: 's', scope: 'global', projectId: null, revision: 2, state: { messageStorage: 'split', contextCompaction: { summary: 'PRIVATE' } } }

describe('session export read projection', () => {
  it('dispatches GET through the private session route and never requests a tail or a runtime', async () => {
    const { handleSessionViewApi } = await import('../../../server/routes/session-view.mjs')
    const { readSessionStateRecord, readSessionStateTail } = await import('../../../server/session-state-service.mjs')
    const { createSessionStateRepository } = await import('../../../server/sqlite/session-state-repository.mjs')
    const response = { writeHead: vi.fn(), end: vi.fn() }
    const url = new URL('http://localhost/api/sessions/s/export?from=0')
    readSessionStateRecord.mockReturnValue(record)
    createSessionStateRepository.mockReturnValue({ readMessagesPage: ({ offset, limit }) => ({
      total: 5001, messages: Array.from({ length: limit }, (_, i) => ({ seq: offset + i, message: user(`row-${i}`) })),
    }) })
    await handleSessionViewApi({ method: 'GET' }, response, url)
    expect(readSessionStateRecord).toHaveBeenCalledWith('s')
    expect(readSessionStateTail).not.toHaveBeenCalled()
    expect(response.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'cache-control': 'no-store' }))
    const page = JSON.parse(response.end.mock.calls[0][0])
    expect(page.total).toBe(5001)
    expect(page.messages[0].parts[0].text).toBe('row-0')
    await expect(handleSessionViewApi({ method: 'POST' }, response, url)).rejects.toMatchObject({ statusCode: 405 })
  })

  it('reads a global cold split log in sequence across the 5000 row boundary and never uses a summary', () => {
    const rows = Array.from({ length: 5101 }, (_, seq) => ({ seq, message: user(`Message ${seq}`) }))
    const source = {
      readRecord: () => record,
      readPage: vi.fn(({ offset, limit }) => ({ total: rows.length, messages: rows.slice(offset, offset + limit) })),
    }
    const result = []
    while (result.length < rows.length) result.push(...sessionExportPage('s', result.length, source).messages)
    expect(result.map(row => row.parts[0].text)).toEqual(rows.map(row => row.message.content))
    expect(source.readPage).toHaveBeenCalledWith({ scope: 'global', sessionId: 's', projectId: null, offset: 0, limit: 128 })
    rows[127].seq = 128
    expect(() => sessionExportPage('s', 0, source)).toThrow()
  })

  it('joins a lazy prefix with the current live suffix, fails closed on revision change or missing data', () => {
    const session = { agent: { state: { messages: [user('live')] } }, unmaterializedPrefixCount: 1, persistedStorageRevision: 2 }
    const source = { session, readRecord: () => ({ ...record, state: { messages: [user('first'), user('old')] } }) }
    expect(sessionExportPage('s', 0, source).messages.map(row => row.parts[0].text)).toEqual(['first', 'live'])
    session.persistedStorageRevision++
    expect(() => sessionExportPage('s', 0, source)).toThrow()
    expect(() => sessionExportPage('s', 0, { readRecord: () => null })).toThrow()
    expect(() => sessionExportPage('s', 0, { session: { ...session, status: 'running' } , readRecord: () => record })).toThrow()
  })

  it('continues a byte-limited page without losing the middle or the final record', () => {
    const file = { type: 'image', mimeType: 'image/png', preview: 'AAAA', fileName: '/private/photo.png' }
    const path = '/private/report.md'
    const messages = [
      { role: 'user-with-attachments', content: 'first', attachments: [{ ...file, content: 'A'.repeat(8 * 1024 * 1024) }] },
      { ...user(`${path} token=PRIVATE`), details: { pastedFilePaths: [{ start: 0, end: path.length }] } },
      { role: 'user-with-attachments', content: 'last', attachments: [file] },
    ]
    const source = { session: { agent: { state: { messages } } } }
    const first = sessionExportPage('s', 0, source)
    expect(first.messages).toHaveLength(1)
    const next = sessionExportPage('s', first.messages.length, source)
    expect(next.version).toBe(first.version)
    expect(next.messages[0].parts[0].text).toBe('report.md token=[REDACTED]')
    expect(next.messages[1].parts[1]).toMatchObject({ name: 'photo.png', preview: true, data: 'AAAA' })
  })

  it('preserves project scope and rejects fields other than display text and image bytes', () => {
    const sensitive = 'PRIVATE'
    const messages = [
      { role: 'developer', content: sensitive }, { role: 'assistant', content: [{ type: 'thinking', thinking: sensitive }, { type: 'text', text: 'public' }, { type: 'toolCall', name: 'read_file', arguments: { path: sensitive } }] },
      { role: 'toolResult', isError: true, content: sensitive }, { ...user(sensitive), hidden: true },
      { ...user(sensitive), details: { inlineCardSubmission: { actionLabel: 'OK', fields: [{ name: 'password', label: 'field', value: sensitive }] } } },
      user('Cookie: foo=PRIVATE; baz=PRIVATE\nAuthorization: Basic PRIVATE\npassword="PRIVATE"\nBearer PRIVATE'),
      { role: 'user-with-attachments', content: 'text', attachments: [{ type: 'document', path: sensitive, content: sensitive, assetUrl: sensitive, extractedText: sensitive }] },
    ]
    const readPage = vi.fn(() => ({ total: messages.length, messages: messages.map((message, seq) => ({ seq, message })) }))
    const page = sessionExportPage('s', 0, { readRecord: () => ({ ...record, scope: 'project', projectId: 'authorized' }), readPage })
    expect(readPage.mock.calls[0][0]).toMatchObject({ scope: 'project', projectId: 'authorized' })
    expect(JSON.stringify(page)).not.toContain(sensitive)
    expect(page.messages[1].parts).toEqual([{ type: 'text', text: 'public' }, { type: 'tool', name: 'read_file' }])
    expect(page.messages[2].failed).toBe(true)
  })
})
