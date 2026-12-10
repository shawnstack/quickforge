import { beforeEach, expect, vi } from 'vitest'

vi.mock('../../../server/agent-manager.mjs', () => ({
  createAgent: vi.fn(async (sessionId, options = {}) => ({
    sessionId,
    title: options.title || 'Untitled',
    createdAt: new Date().toISOString(),
    agent: { state: { messages: [] } },
  })),
  resetIdleTimer: vi.fn(),
}))
vi.mock('../../../server/agent-persistence.mjs', () => ({
  persistSession: vi.fn(async () => {}),
}))
vi.mock('../../../server/agent-session-events.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    compactedSessionTitle: actual.compactedSessionTitle,
    assistantTextMessage: (text, model, details) => ({
      role: 'assistant',
      text,
      modelId: model?.id,
      details,
    }),
    userTextMessage: (text, details) => ({ role: 'user', text, details }),
    estimateTokenReduction: vi.fn(() => 50),
    emitSessionEvent: vi.fn(),
    updateSessionMessages: (session, messages) => {
      session.agent.state.messages = messages
    },
    getSessionContextUsage: vi.fn(() => ({ percent: 10 })),
  }
})
vi.mock('../../../server/conversation-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactConversation: vi.fn(),
    saveCompactBackup: vi.fn(async () => '/backup.json'),
  }
})
vi.mock('../../../server/auto-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactSessionInPlace: vi.fn(),
    readAutoCompactSettings: vi.fn(async () => ({ thresholdPercent: 65 })),
  }
})
vi.mock('../../../server/session-utils.mjs', () => ({
  generateAiTitle: vi.fn(async () => 'AI compacted title'),
}))
vi.mock('../../../server/agent-run-events.mjs', () => ({
  scheduleSessionTitleGeneration: vi.fn(),
}))
vi.mock('../../../server/bots.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    findBotBySessionId: vi.fn(async () => null),
  }
})

const {
  summarySession,
  compactSession,
  compactSessionNow,
  clearSession,
  resetSessionCompaction,
} = await import('../../../server/agent-compaction.mjs')
const { compactConversation, saveCompactBackup } = await import('../../../server/conversation-compaction.mjs')
const { compactSessionInPlace, readAutoCompactSettings, DEFAULT_AUTO_COMPACT_SETTINGS } = await import('../../../server/auto-compaction.mjs')
const { scheduleSessionTitleGeneration } = await import('../../../server/agent-run-events.mjs')
const { findBotBySessionId } = await import('../../../server/bots.mjs')
const { createAgent } = await import('../../../server/agent-manager.mjs')
const { persistSession } = await import('../../../server/agent-persistence.mjs')
const { emitSessionEvent } = await import('../../../server/agent-session-events.mjs')

export {
  summarySession,
  compactSession,
  compactSessionNow,
  clearSession,
  resetSessionCompaction,
  compactConversation,
  saveCompactBackup,
  compactSessionInPlace,
  readAutoCompactSettings,
  DEFAULT_AUTO_COMPACT_SETTINGS,
  scheduleSessionTitleGeneration,
  findBotBySessionId,
  createAgent,
  persistSession,
  emitSessionEvent,
}

export function textMessage(role, text) {
  return { role, content: [{ type: 'text', text }] }
}

export function makeSession(overrides = {}) {
  return {
    sessionId: 'session-1',
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    title: 'Original chat',
    titleSource: 'ai',
    titleGenerationId: 0,
    scope: 'global',
    projectId: null,
    accessMode: 'default',
    yoloMode: false,
    model: { provider: 'mock', id: 'mock-model' },
    modelRef: { provider: 'mock', id: 'mock-model' },
    modelAccessContext: null,
    thinkingLevel: 'off',
    getApiKey: undefined,
    agent: {
      state: {
        isStreaming: false,
        messages: [textMessage('user', 'hello'), textMessage('assistant', 'hi')],
        errorMessage: undefined,
        streamingMessage: undefined,
      },
    },
    contextCompaction: null,
    lastTransformedContextMessages: null,
    autoCompacting: false,
    ...overrides,
  }
}

export const initialUserMessage = textMessage('user', '/summary')

export function successfulCompactionResult() {
  const recentTail = [textMessage('user', 'u3'), textMessage('assistant', 'a3')]
  return {
    skipped: false,
    summary: 'Compact summary text',
    keepTurns: 1,
    originalCount: 6,
    recentTail,
    originalApproxChars: 2000,
    finalApproxChars: 200,
  }
}

export function emittedTypes() {
  return emitSessionEvent.mock.calls.map(([, event]) => event.type)
}

/** 主事件序列：剔除 `auto_compact_state`，用来钉住 message_end / agent_end / error 的原有顺序。 */
export function mainEmittedTypes() {
  return emittedTypes().filter((type) => type !== 'auto_compact_state')
}

/** 「正在整理上下文」提示的投影序列：每次 auto_compact_state 事件携带的 compactionNotice 的 phase，清除时为 null。 */
export function noticePhases() {
  return emitSessionEvent.mock.calls
    .filter(([, event]) => event.type === 'auto_compact_state')
    .map(([, event]) => event.compactionNotice?.phase ?? null)
}

/**
 * 断言「提示进 → 出」：
 * - 进：在 agent_start 之后发布一条 phase=summarizing 的 auto_compact_state；
 *   压缩带阈值（本次实际使用的那个，设置读取失败回退时是默认值），
 *   /summary 带 source=summary 且不带阈值；
 * - 出：所有退出路径上都清成 null，会话上的投影也为 null。
 */
export function expectNoticeEnterThenClear(session, { thresholdPercent = 65, source } = {}) {
  const types = emittedTypes()
  const enterIndex = types.indexOf('auto_compact_state')
  expect(enterIndex).toBeGreaterThan(types.indexOf('agent_start'))
  expect(noticePhases()).toEqual(['summarizing', null])
  const noticeEvents = emitSessionEvent.mock.calls.filter(([, event]) => event.type === 'auto_compact_state')
  expect(noticeEvents[0][1].compactionNotice).toMatchObject({
    phase: 'summarizing',
    ...(source ? { source } : { thresholdPercent }),
  })
  expect(noticeEvents[0][1].compactionNotice.requestedAt).toEqual(expect.any(String))
  expect(noticeEvents[1][1].compactionNotice).toBeNull()
  expect(session.compactionNotice).toBeNull()
}

export function setupCompactionTestHooks() {
  beforeEach(() => {
    vi.clearAllMocks()
    compactConversation.mockReset()
  })
}
