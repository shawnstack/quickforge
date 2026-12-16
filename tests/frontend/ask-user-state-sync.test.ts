import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleAskUserAnswered, handleAskUserRequired } from '../../src/lib/server-agent/sse-approvals'
import { doRefreshStateFromServer } from '../../src/lib/server-agent/state-sync'
import type { ServerAgentCore } from '../../src/lib/server-agent/core'

function makeCore(overrides: Partial<ServerAgentCore> = {}): ServerAgentCore {
  const state = {
    systemPrompt: '',
    model: null,
    thinkingLevel: 'off',
    tools: [],
    messages: [],
    accessMode: 'default',
    yoloMode: false,
    isStreaming: true,
    streamingMessage: undefined,
    pendingToolCalls: new Set<string>(),
    backgroundCommands: [],
    errorMessage: undefined,
    contextCompaction: null,
    contextUsage: null,
    compactionNotice: null,
    pendingToolApproval: null,
    pendingAsk: null,
    persistDegraded: undefined,
    goal: null,
  }
  return {
    sessionId: 'session-1',
    baseUrl: 'http://localhost:3000',
    state: state as never,
    sessionSource: undefined,
    title: 'New chat',
    stateVersion: 1,
    lastServerStateVersion: 1,
    lastSseEventAt: 0,
    pendingPrompt: false,
    syncingThinkingLevel: false,
    messageBaseSeq: 0,
    goalStateController: {
      capture: () => 0,
      adopt: () => ({ changed: false }),
      adoptNewerRevision: () => {},
    } as never,
    localMessageEndSeq: () => 0,
    applyLog: vi.fn(),
    notifyMessageMetadataChanged: vi.fn(),
    acceptFullGoalIterationMarkerSnapshot: vi.fn(),
    acceptGoalIterationMarkerSnapshot: vi.fn(),
    reconcileMessagesFromSummary: vi.fn(async () => {}),
    emitToListeners: vi.fn(),
    notifyGoalChanged: vi.fn(),
    applyServerStreaming: vi.fn((next: boolean) => {
      state.isStreaming = next
      return true
    }),
    stopStateWatchdog: vi.fn(),
    ...overrides,
  } as unknown as ServerAgentCore
}

describe('ask_user SSE CAS and HTTP /state sync', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('ignores a late ask_user_answered event for an older askId', () => {
    const core = makeCore()
    handleAskUserRequired(core, {
      askId: 'ask-2',
      toolCallId: 'call-2',
      questions: [{ question: 'Newer?' }],
    })
    expect(core.state.pendingAsk?.askId).toBe('ask-2')

    handleAskUserAnswered(core, { askId: 'ask-1' })
    expect(core.state.pendingAsk?.askId).toBe('ask-2')

    handleAskUserAnswered(core, { askId: 'ask-2' })
    expect(core.state.pendingAsk).toBeNull()
  })

  it('clears pendingAsk when ask_user_answered omits askId for legacy events', () => {
    const core = makeCore()
    handleAskUserRequired(core, {
      askId: 'ask-1',
      toolCallId: 'call-1',
      questions: [{ question: 'Legacy?' }],
    })
    handleAskUserAnswered(core, {})
    expect(core.state.pendingAsk).toBeNull()
  })

  it('syncs pendingAsk from GET /state during reconnect recovery and cross-window settlement', async () => {
    const core = makeCore()
    const pendingAsk = {
      askId: 'ask-recovered',
      toolCallId: 'call-9',
      questions: [{ question: 'Choose a target?' }],
      requestedAt: 1000,
      expiresAt: 2000,
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      stateVersion: 2,
      isStreaming: true,
      pendingAsk,
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    await doRefreshStateFromServer(core)
    expect(core.state.pendingAsk).toEqual(pendingAsk)

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      stateVersion: 3,
      isStreaming: true,
      pendingAsk: null,
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    await doRefreshStateFromServer(core)
    expect(core.state.pendingAsk).toBeNull()
  })
})
