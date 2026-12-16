import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import {
  agentEvents,
  getActiveGlobalSseClientCount,
  registerActiveGlobalSseClient,
} from '../../server/agent-session-events.mjs'
import {
  finalizeNextIntentsBeforePersistSync,
  scheduleSidecarNextIntents,
} from '../../server/next-intents/service.mjs'
import {
  handleGlobalStream,
} from '../../server/routes/agent/stream.mjs'

function createFakeSession(overrides = {}) {
  return {
    sessionId: 'sess-live',
    source: null,
    agentProfile: null,
    activeHeartbeat: null,
    goalRun: null,
    goal: null,
    projectContext: { project: { id: 'p1', kind: 'project' } },
    planMode: false,
    sseConnected: false,
    eventBus: new EventEmitter(),
    persistedMessageStorage: null,
    nextIntentsGeneration: 0,
    nextIntentsTimer: null,
    nextIntentsAbortController: null,
    model: { provider: 'openai', id: 'gpt-4o-mini' },
    getApiKey: async () => 'test-key',
    agent: {
      state: {
        isStreaming: false,
        messages: [
          { role: 'user', content: '帮我看下结果' },
          { role: 'assistant', id: 'turn-live', content: [{ type: 'text', text: '已看完。' }] },
        ],
      },
    },
    ...overrides,
  }
}

function openFakeGlobalSse() {
  const req = new EventEmitter()
  req.headers = {}
  const res = new EventEmitter()
  res.writableEnded = false
  res.writeHead = vi.fn()
  res.flushHeaders = vi.fn()
  res.write = vi.fn()
  res.end = vi.fn(() => { res.writableEnded = true })
  handleGlobalStream(req, res, new URL('http://localhost/api/agents/events'))
  return { req, res, close: () => req.emit('close') }
}

describe('next-intents sidecar live client gating', () => {
  it('skips sidecar prediction when only internal agentEvents listeners exist, and triggers for active global SSE clients or session eventBus listeners', async () => {
    const settings = { enabled: true, mode: 'sidecar', modelRef: null }
    expect(getActiveGlobalSseClientCount()).toBe(0)

    const idleSession = createFakeSession()
    const idleFin = finalizeNextIntentsBeforePersistSync(idleSession, { endStatus: 'idle', settingsOverride: settings })
    const idlePredictor = vi.fn(async () => [{ id: 'p0', label: '不应触发', prompt: '不应触发', kind: 'followup', source: 'model' }])
    const idleEmitted = []
    scheduleSidecarNextIntents(idleSession, {
      signature: idleFin.signature,
      turnMessages: idleFin.turnMessages,
      ruleItems: idleFin.items,
      settings,
      debounceMs: 0,
      isSessionActive: () => true,
      emitSessionEvent: (_s, event) => idleEmitted.push(event),
      predictor: idlePredictor,
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(idlePredictor).not.toHaveBeenCalled()
    expect(idleEmitted).toHaveLength(0)

    const internalHookListener = () => {}
    agentEvents.on('agent_event', internalHookListener)
    try {
      const internalOnlySession = createFakeSession()
      const internalOnlyFin = finalizeNextIntentsBeforePersistSync(internalOnlySession, { endStatus: 'idle', settingsOverride: settings })
      const internalOnlyPredictor = vi.fn(async () => [{ id: 'p-internal', label: '内部监听不应触发预测', prompt: '内部监听不应触发预测', kind: 'followup', source: 'model' }])
      const internalOnlyEmitted = []
      scheduleSidecarNextIntents(internalOnlySession, {
        signature: internalOnlyFin.signature,
        turnMessages: internalOnlyFin.turnMessages,
        ruleItems: internalOnlyFin.items,
        settings,
        debounceMs: 0,
        isSessionActive: () => true,
        emitSessionEvent: (_s, event) => internalOnlyEmitted.push(event),
        predictor: internalOnlyPredictor,
      })
      await Promise.resolve()
      await Promise.resolve()
      expect(internalOnlyPredictor).not.toHaveBeenCalled()
      expect(internalOnlyEmitted).toHaveLength(0)

      const globalSse = openFakeGlobalSse()
      try {
        expect(getActiveGlobalSseClientCount()).toBe(1)
        const globalSession = createFakeSession()
        const globalFin = finalizeNextIntentsBeforePersistSync(globalSession, { endStatus: 'idle', settingsOverride: settings })
        const globalPredictor = vi.fn(async () => [{ id: 'p1', label: '全局流触发预测', prompt: '全局流触发预测', kind: 'followup', source: 'model' }])
        const globalEmitted = []
        scheduleSidecarNextIntents(globalSession, {
          signature: globalFin.signature,
          turnMessages: globalFin.turnMessages,
          ruleItems: globalFin.items,
          settings,
          debounceMs: 0,
          isSessionActive: () => true,
          emitSessionEvent: (_s, event) => globalEmitted.push(event),
          predictor: globalPredictor,
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(globalPredictor).toHaveBeenCalledTimes(1)
        expect(globalEmitted).toHaveLength(1)
        expect(globalEmitted[0].type).toBe('next_intents_updated')
        expect(globalEmitted[0].items.map((i) => i.label)).toEqual(['全局流触发预测'])
      } finally {
        globalSse.close()
      }

      expect(getActiveGlobalSseClientCount()).toBe(0)
      const afterDisconnectSession = createFakeSession()
      const afterDisconnectFin = finalizeNextIntentsBeforePersistSync(afterDisconnectSession, { endStatus: 'idle', settingsOverride: settings })
      const afterDisconnectPredictor = vi.fn(async () => [{ id: 'p-after', label: '断开后不应触发', prompt: '断开后不应触发', kind: 'followup', source: 'model' }])
      scheduleSidecarNextIntents(afterDisconnectSession, {
        signature: afterDisconnectFin.signature,
        turnMessages: afterDisconnectFin.turnMessages,
        ruleItems: afterDisconnectFin.items,
        settings,
        debounceMs: 0,
        isSessionActive: () => true,
        emitSessionEvent: vi.fn(),
        predictor: afterDisconnectPredictor,
      })
      await Promise.resolve()
      await Promise.resolve()
      expect(afterDisconnectPredictor).not.toHaveBeenCalled()
    } finally {
      agentEvents.removeListener('agent_event', internalHookListener)
    }

    const busSession = createFakeSession()
    busSession.eventBus.on('agent_event', () => {})
    const busFin = finalizeNextIntentsBeforePersistSync(busSession, { endStatus: 'idle', settingsOverride: settings })
    const busPredictor = vi.fn(async () => [{ id: 'p2', label: '会话总线触发预测', prompt: '会话总线触发预测', kind: 'followup', source: 'model' }])
    const busEmitted = []
    scheduleSidecarNextIntents(busSession, {
      signature: busFin.signature,
      turnMessages: busFin.turnMessages,
      ruleItems: busFin.items,
      settings,
      debounceMs: 0,
      isSessionActive: () => true,
      emitSessionEvent: (_s, event) => busEmitted.push(event),
      predictor: busPredictor,
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(busPredictor).toHaveBeenCalledTimes(1)
    expect(busEmitted).toHaveLength(1)
    expect(busEmitted[0].type).toBe('next_intents_updated')
    expect(busEmitted[0].items.map((i) => i.label)).toEqual(['会话总线触发预测'])
  })

  it('keeps registerActiveGlobalSseClient unregister idempotent and never decrements below zero', () => {
    expect(getActiveGlobalSseClientCount()).toBe(0)
    const unregisterFirst = registerActiveGlobalSseClient()
    const unregisterSecond = registerActiveGlobalSseClient()
    expect(getActiveGlobalSseClientCount()).toBe(2)

    unregisterFirst()
    unregisterFirst()
    expect(getActiveGlobalSseClientCount()).toBe(1)

    unregisterSecond()
    unregisterSecond()
    expect(getActiveGlobalSseClientCount()).toBe(0)
  })
})
