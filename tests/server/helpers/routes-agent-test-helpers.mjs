import { Readable } from 'node:stream'
import { vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  restoreAgent: vi.fn(),
  getSessionState: vi.fn(),
  getSessionEventBus: vi.fn(),
  tryAcquireSse: vi.fn(),
  touchSession: vi.fn(),
  runPrompt: vi.fn(),
  requestSessionCompaction: vi.fn(async () => ({ sessionId: 'session-1', scheduled: true, compacted: false })),
  isSessionFileRollbackBusy: vi.fn(() => false),
  releaseSse: vi.fn(),
  destroyAgent: vi.fn(),
  rollbackSessionMessages: vi.fn(),
  acquireSessionLease: vi.fn(() => ({ ok: true, lease: { clientId: 'client-a' }, acquired: true })),
  takeOverSessionLease: vi.fn(() => ({ ok: true, lease: { clientId: 'client-a' }, acquired: true })),
  releaseSessionLease: vi.fn(() => ({ ok: true, released: true })),
  getSessionLease: vi.fn(() => null),
  canWriteSession: vi.fn(() => ({ ok: true })),
  agentEvents: null,
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn(), child() { return this } },
}))

const attachmentMocks = vi.hoisted(() => ({
  createTextAttachment: vi.fn(),
  isTextAttachmentPath: vi.fn(),
  isSessionTextAttachmentPath: vi.fn(),
  openPathInFileManager: vi.fn(),
}))

const commandLogMocks = vi.hoisted(() => ({
  isCommandLogPath: vi.fn(),
  readCommandLog: vi.fn(),
}))

const fileBackupMocks = vi.hoisted(() => ({
  getSessionTurnRollbackPreview: vi.fn(),
  rollbackSessionTurn: vi.fn(),
}))

/** Minimal event emitter used by SSE route tests without Node listener warnings. */
export class TestEventEmitter {
  constructor() {
    this.listeners = new Map()
  }

  on(event, listener) {
    const listeners = this.listeners.get(event) || []
    listeners.push(listener)
    this.listeners.set(event, listeners)
    return this
  }

  emit(event, ...args) {
    for (const listener of [...(this.listeners.get(event) || [])]) listener(...args)
  }

  removeListener(event, listener) {
    this.listeners.set(event, (this.listeners.get(event) || []).filter((candidate) => candidate !== listener))
    return this
  }

  removeAllListeners(event) {
    if (event) this.listeners.delete(event)
    else this.listeners.clear()
  }

  listenerCount(event) {
    return (this.listeners.get(event) || []).length
  }
}

vi.mock('../../../server/agent-manager.mjs', () => ({
  abortRun: vi.fn(),
  abortToolCall: vi.fn(),
  agentEvents: (() => {
    const events = new TestEventEmitter()
    mocks.agentEvents = events
    return events
  })(),
  approveToolCall: vi.fn(),
  continueSession: vi.fn(),
  createAgent: vi.fn(),
  destroyAgent: mocks.destroyAgent,
  followUpAgent: vi.fn(),
  getSessionEventBus: mocks.getSessionEventBus,
  getSessionState: mocks.getSessionState,
  getSessionStatus: vi.fn(),
  isSessionFileRollbackBusy: mocks.isSessionFileRollbackBusy,
  isSseConnected: vi.fn(),
  listSessions: vi.fn(() => []),
  rejectToolCall: vi.fn(),
  releaseSse: mocks.releaseSse,
  requestSessionCompaction: mocks.requestSessionCompaction,
  restoreAgent: mocks.restoreAgent,
  ensureFullyMaterialized: vi.fn(async (session) => session.agent.state.messages),
  rollbackSessionMessages: mocks.rollbackSessionMessages,
  runPrompt: mocks.runPrompt,
  steerAgent: vi.fn(),
  touchSession: mocks.touchSession,
  tryAcquireSse: mocks.tryAcquireSse,
  updateSessionAccessMode: vi.fn(),
  updateSessionModel: vi.fn(),
  updateSessionThinkingLevel: vi.fn(),
  updateSessionTitle: vi.fn(),
  updateSessionYoloMode: vi.fn(),
  stripSplitSessionState: (state) => {
    if (!state || state.messageStorage !== 'split' || !Array.isArray(state.messages)) return state
    const next = { ...state }
    delete next.messages
    next.messagesSummary = { count: state.messages.length }
    return next
  },
}))

vi.mock('../../../server/agent-session-lease.mjs', () => ({
  acquireSessionLease: mocks.acquireSessionLease,
  takeOverSessionLease: mocks.takeOverSessionLease,
  releaseSessionLease: mocks.releaseSessionLease,
  getSessionLease: mocks.getSessionLease,
  canWriteSession: mocks.canWriteSession,
  clearSessionLease: vi.fn(),
}))

vi.mock('../../../server/utils/logger.mjs', () => ({
  logger: mocks.logger,
}))

vi.mock('../../../server/text-attachments.mjs', () => ({
  createTextAttachment: attachmentMocks.createTextAttachment,
  isTextAttachmentPath: attachmentMocks.isTextAttachmentPath,
  isSessionTextAttachmentPath: attachmentMocks.isSessionTextAttachmentPath,
}))

vi.mock('../../../server/utils/platform.mjs', () => ({
  openPathInFileManager: attachmentMocks.openPathInFileManager,
}))

vi.mock('../../../server/utils/command-log.mjs', () => ({
  isCommandLogPath: commandLogMocks.isCommandLogPath,
  readCommandLog: commandLogMocks.readCommandLog,
}))

vi.mock('../../../server/session-file-backups.mjs', () => ({
  getSessionTurnRollbackPreview: fileBackupMocks.getSessionTurnRollbackPreview,
  rollbackSessionTurn: fileBackupMocks.rollbackSessionTurn,
}))

export function request(body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = {}
  return req
}

export function getRequest() {
  const req = Readable.from([])
  req.method = 'GET'
  req.headers = {}
  req.url = undefined
  return req
}

export function response() {
  return {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(body = '') { this.body = body },
  }
}

export function resetSseMocks() {
  mocks.restoreAgent.mockReset()
  mocks.getSessionState.mockReset()
  mocks.getSessionEventBus.mockReset()
  mocks.tryAcquireSse.mockReset()
  mocks.touchSession.mockReset()
  mocks.releaseSse.mockReset()
  for (const method of Object.values(mocks.logger)) {
    if (typeof method.mockReset === 'function') method.mockReset()
  }
  mocks.agentEvents?.removeAllListeners()
}

export function createSessionStream() {
  const eventBus = new TestEventEmitter()
  mocks.getSessionEventBus.mockReturnValue(eventBus)
  mocks.tryAcquireSse.mockReturnValue(true)
  mocks.getSessionState.mockReturnValue(null)
  const req = new TestEventEmitter()
  req.method = 'GET'
  req.headers = {}
  const chunks = []
  const res = new TestEventEmitter()
  res.writableEnded = false
  res.writableLength = 0
  res.writeHead = vi.fn()
  res.write = vi.fn((chunk) => { chunks.push(chunk) })
  res.end = vi.fn(() => { res.writableEnded = true })
  return { eventBus, req, res, chunks }
}

export { attachmentMocks, commandLogMocks, fileBackupMocks, mocks }
