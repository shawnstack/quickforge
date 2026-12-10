import { beforeEach, describe, expect, it } from 'vitest'
import { fileBackupMocks, mocks, request, response } from '../helpers/routes-agent-test-helpers.mjs'

describe('agent message rollback route', () => {
  beforeEach(() => {
    mocks.rollbackSessionMessages.mockReset()
  })

  it('surfaces the bot immutability 403 instead of rolling the transcript back', async () => {
    const error = Object.assign(new Error('bot 的会话是它的长期记忆，不能回滚。'), {
      statusCode: 403,
      errorCode: 'BOT_SESSION_IMMUTABLE',
    })
    mocks.rollbackSessionMessages.mockRejectedValueOnce(error)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await expect(handleAgentApi(
      request({ messageIndex: 3 }),
      res,
      new URL('http://localhost/api/agents/session-1/rollback'),
    )).rejects.toMatchObject({ statusCode: 403, errorCode: 'BOT_SESSION_IMMUTABLE' })
    expect(res.status).toBe(0)
    expect(mocks.rollbackSessionMessages).toHaveBeenCalledWith('session-1', 3)
  })
})

describe('agent turn rollback routes', () => {
  beforeEach(() => {
    fileBackupMocks.getSessionTurnRollbackPreview.mockReset()
    fileBackupMocks.rollbackSessionTurn.mockReset()
    mocks.isSessionFileRollbackBusy.mockClear()
  })

  it('returns the per-turn preview with a live busy guard', async () => {
    const preview = { revision: 'turn-rev', turnIds: ['turn-1', 'turn-1r'], canRollback: true, files: [{ path: 'C:\\ws\\a.ts', safe: true, reason: null, action: 'restore', created: false, beforeBytes: 3, afterBytes: 5 }] }
    fileBackupMocks.getSessionTurnRollbackPreview.mockResolvedValue(preview)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = request()
    req.method = 'GET'
    const res = response()
    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/rollback-turn/preview?turnIds=turn-1,turn-1r'))
    expect(fileBackupMocks.getSessionTurnRollbackPreview).toHaveBeenCalledWith('session-1', { turnIds: ['turn-1', 'turn-1r'], isSessionBusy: expect.any(Function) })
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual(preview)
    fileBackupMocks.getSessionTurnRollbackPreview.mock.calls.at(-1)[1].isSessionBusy()
    expect(mocks.isSessionFileRollbackBusy).toHaveBeenCalledWith('session-1')
  })

  it('parses turnIds as a deduplicated comma-separated list', async () => {
    fileBackupMocks.getSessionTurnRollbackPreview.mockResolvedValue({ revision: 'turn-rev', turnIds: ['turn-1'], canRollback: true, files: [] })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = request()
    req.method = 'GET'
    await handleAgentApi(req, response(), new URL('http://localhost/api/agents/session-1/rollback-turn/preview?turnIds=turn-1,,turn-1,'))
    expect(fileBackupMocks.getSessionTurnRollbackPreview).toHaveBeenCalledWith('session-1', { turnIds: ['turn-1'], isSessionBusy: expect.any(Function) })
  })

  it.each([['missing', ''], ['blank', ',,'], ['absent', null]])('rejects a per-turn preview without turnIds (%s)', async (_name, raw) => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = request()
    req.method = 'GET'
    const url = new URL('http://localhost/api/agents/session-1/rollback-turn/preview')
    if (raw !== null) url.searchParams.set('turnIds', raw)
    await expect(handleAgentApi(req, response(), url)).rejects.toMatchObject({ statusCode: 400 })
    expect(fileBackupMocks.getSessionTurnRollbackPreview).not.toHaveBeenCalled()
  })

  it.each([['completed', 200], ['partial', 200], ['blocked', 409], ['failed', 500]])('maps turn rollback %s to HTTP %s', async (status, code) => {
    const result = {
      status,
      rolledBack: status === 'completed' || status === 'partial' ? [{ path: 'C:\\ws\\a.ts', action: 'restore' }] : [],
      conflicts: status === 'partial' ? [{ path: 'C:\\ws\\b.ts', reason: 'modified-after-turn' }] : [],
      errors: [],
      preview: { revision: 'turn-rev', turnIds: ['turn-1', 'turn-1r'], canRollback: false, files: [] },
    }
    fileBackupMocks.rollbackSessionTurn.mockResolvedValue(result)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    await handleAgentApi(request({ turnIds: ['turn-1', 'turn-1r'], revision: 'turn-rev' }), res, new URL('http://localhost/api/agents/session-1/rollback-turn'))
    expect(fileBackupMocks.rollbackSessionTurn).toHaveBeenCalledWith('session-1', { turnIds: ['turn-1', 'turn-1r'], revision: 'turn-rev', isSessionBusy: expect.any(Function) })
    expect(res.status).toBe(code)
    expect(JSON.parse(res.body)).toEqual(result)
  })

  it.each([
    {},
    { turnIds: [] },
    { turnIds: 'turn-1' },
    { turnIds: [''] },
    { turnIds: ['turn-1', 42], revision: 'turn-rev' },
  ])('rejects turn rollback without a valid turnIds array: %j', async (body) => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    await expect(handleAgentApi(request(body), response(), new URL('http://localhost/api/agents/session-1/rollback-turn'))).rejects.toMatchObject({ statusCode: 400 })
    expect(fileBackupMocks.rollbackSessionTurn).not.toHaveBeenCalled()
  })
})
