import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  restoreAgent: vi.fn(),
  handleGoalAction: vi.fn(),
  isGoalModeAvailable: vi.fn(() => true),
  isGoalAction: (value) => ['pause', 'resume', 'extend_resume', 'cancel', 'revise', 'clear'].includes(value),
}))

vi.mock('../../../server/goal/engine.mjs', () => ({
  handleGoalAction: mocks.handleGoalAction,
  isGoalModeAvailable: mocks.isGoalModeAvailable,
  isGoalAction: mocks.isGoalAction,
}))

vi.mock('../../../server/agent-manager.mjs', () => ({
  abortRun: vi.fn(),
  abortToolCall: vi.fn(),
  agentEvents: { on: vi.fn(), removeListener: vi.fn(), emit: vi.fn(), listenerCount: vi.fn(() => 0), removeAllListeners: vi.fn() },
  approveToolCall: vi.fn(),
  continueSession: vi.fn(),
  createAgent: vi.fn(),
  destroyAgent: vi.fn(),
  followUpAgent: vi.fn(),
  getSessionEventBus: vi.fn(),
  getSessionState: vi.fn(),
  getSessionStatus: vi.fn(),
  isSessionFileRollbackBusy: vi.fn(() => false),
  isSseConnected: vi.fn(),
  listSessions: vi.fn(() => []),
  rejectToolCall: vi.fn(),
  releaseSse: vi.fn(),
  restoreAgent: mocks.restoreAgent,
  rollbackSessionMessages: vi.fn(),
  runPrompt: vi.fn(),
  steerAgent: vi.fn(),
  touchSession: vi.fn(),
  tryAcquireSse: vi.fn(),
  updateSessionAccessMode: vi.fn(),
  updateSessionModel: vi.fn(),
  updateSessionThinkingLevel: vi.fn(),
  updateSessionTitle: vi.fn(),
  updateSessionYoloMode: vi.fn(),
  stripSplitSessionState: (state) => state,
}))
vi.mock('../../../server/utils/logger.mjs', () => {
  const logger = { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
  logger.child = vi.fn(() => logger)
  return { logger }
})
vi.mock('../../../server/text-attachments.mjs', () => ({ createTextAttachment: vi.fn(), isTextAttachmentPath: vi.fn(), isSessionTextAttachmentPath: vi.fn() }))
vi.mock('../../../server/utils/platform.mjs', () => ({ openPathInFileManager: vi.fn() }))
vi.mock('../../../server/session-file-backups.mjs', () => ({
  getSessionFileChanges: vi.fn(),
  getSessionFileRollbackPreview: vi.fn(),
  rollbackSessionFiles: vi.fn(),
  rollbackSessionFile: vi.fn(),
  getSessionTurnRollbackPreview: vi.fn(),
  rollbackSessionTurn: vi.fn(),
}))
vi.mock('../../../server/model-catalog.mjs', () => ({ resolveModelBinding: vi.fn() }))

function request(body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = {}
  return req
}

function response() {
  return {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(body = '') { this.body = body },
  }
}

describe('agent goal route', () => {
  beforeEach(() => {
    mocks.restoreAgent.mockReset()
    mocks.handleGoalAction.mockReset()
    mocks.isGoalModeAvailable.mockReset()
    mocks.isGoalModeAvailable.mockReturnValue(true)
  })

  it('rejects unknown actions without touching the session', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    await expect(handleAgentApi(request({ action: 'explode' }), response(), new URL('http://localhost/api/agents/session-1/goal')))
      .rejects.toMatchObject({ statusCode: 400, errorCode: 'GOAL_ACTION_INVALID' })
    expect(mocks.handleGoalAction).not.toHaveBeenCalled()
  })

  it('returns 404 when the session cannot be restored', async () => {
    mocks.restoreAgent.mockResolvedValue(null)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    await expect(handleAgentApi(request({ action: 'pause' }), response(), new URL('http://localhost/api/agents/session-1/goal')))
      .rejects.toMatchObject({ statusCode: 404, errorCode: 'SESSION_NOT_FOUND' })
  })

  it('forwards v2 actions and returns the authoritative goal', async () => {
    const session = { sessionId: 'session-1', goal: { id: 'goal_1' } }
    const body = { action: 'extend_resume', goalId: 'goal_1', expectedRevision: 4 }
    const updated = { id: 'goal_1', phase: 'active', revision: 5 }
    mocks.restoreAgent.mockResolvedValue(session)
    mocks.handleGoalAction.mockResolvedValue(updated)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    await handleAgentApi(request(body), res, new URL('http://localhost/api/agents/session-1/goal'))
    expect(mocks.handleGoalAction).toHaveBeenCalledWith(session, 'extend_resume', undefined, null, body)
    expect(JSON.parse(res.body)).toEqual({ goal: updated })
  })

  it('rejects goal actions when the session is unavailable for Goal mode', async () => {
    mocks.restoreAgent.mockResolvedValue({ sessionId: 'session-1', source: 'acp' })
    mocks.isGoalModeAvailable.mockReturnValue(false)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    await expect(handleAgentApi(request({ action: 'pause' }), response(), new URL('http://localhost/api/agents/session-1/goal')))
      .rejects.toMatchObject({ statusCode: 409, errorCode: 'GOAL_UNAVAILABLE' })
    expect(mocks.handleGoalAction).not.toHaveBeenCalled()
  })
})
