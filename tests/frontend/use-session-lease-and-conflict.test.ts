// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'

const sse = vi.hoisted(() => ({ handlers: new Map<string, Set<(event: Record<string, unknown>) => void>>() }))

vi.mock('../../src/lib/global-agent-sse-client', () => ({
  globalAgentSseClient: {
    subscribe: (sessionId: string, _baseUrl: string, handler: (event: Record<string, unknown>) => void) => {
      const set = sse.handlers.get(sessionId) ?? new Set()
      set.add(handler)
      sse.handlers.set(sessionId, set)
      return () => set.delete(handler)
    },
  },
  subscribeToAgentEvents: () => () => {},
  subscribeSseConnectionState: () => () => {},
  getSseConnectionState: () => null,
  requestSseReconnectNow: () => {},
}))

const leaseMocks = vi.hoisted(() => ({
  acquireLease: vi.fn(),
  takeOverLease: vi.fn(),
  releaseLease: vi.fn(),
  getClientId: vi.fn(() => 'client-a'),
}))

vi.mock('../../src/lib/session-lease-client', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/session-lease-client')>('../../src/lib/session-lease-client')
  return {
    ...actual,
    acquireLease: leaseMocks.acquireLease,
    takeOverLease: leaseMocks.takeOverLease,
    releaseLease: leaseMocks.releaseLease,
    getClientId: leaseMocks.getClientId,
  }
})

import { ServerAgent } from '../../src/lib/server-agent'
import { SessionLeaseController } from '../../src/lib/session-lease-controller'
import type { SessionLeaseSnapshot } from '../../src/lib/session-lease-client'
import { useSessionLease } from '../../src/components/chat/panel-host/use-session-lease'
import { runSendMessage } from '../../src/components/chat/surface/ChatSurface'

function emitSse(sessionId: string, event: Record<string, unknown>) {
  for (const handler of sse.handlers.get(sessionId) ?? []) handler(event)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('multi-window non-blocking lease policy & real write conflict handling', () => {
  let container: HTMLDivElement
  let root: Root
  const fetchMock = vi.fn()

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    sse.handlers.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    leaseMocks.acquireLease.mockReset()
    leaseMocks.takeOverLease.mockReset()
    leaseMocks.releaseLease.mockReset()
    leaseMocks.releaseLease.mockResolvedValue({
      ok: true,
      snapshot: { status: 'owner', holder: null, isOwner: true, degraded: false },
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('does not eagerly acquire a session lease on mount so multiple windows stay writable without a banner', () => {
    const agent = new ServerAgent({ sessionId: 'multi-1', baseUrl: '', initialState: {} })
    const enableSpy = vi.spyOn(agent, 'enableSessionLease')
    let latest = { leaseObserver: false, leaseDegraded: false }

    function Probe() {
      const result = useSessionLease(agent as never, false, false)
      latest = { leaseObserver: result.leaseObserver, leaseDegraded: result.leaseDegraded }
      return null
    }

    act(() => {
      root.render(createElement(Probe))
    })

    expect(enableSpy).not.toHaveBeenCalled()
    expect(leaseMocks.acquireLease).not.toHaveBeenCalled()
    expect(latest).toEqual({ leaseObserver: false, leaseDegraded: false })
    expect(agent.canWrite()).toBe(true)

    // If an older or external client explicitly holds a lease, passive subscription still surfaces it.
    act(() => {
      emitSse('multi-1', { type: 'session_lease', lease: { clientId: 'legacy-tab' } })
    })
    expect(latest).toEqual({ leaseObserver: true, leaseDegraded: false })

    // Once the foreign lease clears, this window returns to normal writable mode.
    act(() => {
      emitSse('multi-1', { type: 'session_lease', lease: null })
    })
    expect(latest).toEqual({ leaseObserver: false, leaseDegraded: false })

    agent.dispose()
  })

  it('sends write headers after an explicit takeover without enable() and releases on pagehide or dispose', async () => {
    let snapshot: SessionLeaseSnapshot | undefined = {
      status: 'observer',
      holder: 'legacy-tab',
      isOwner: false,
      degraded: false,
    }
    const controller = new SessionLeaseController({
      baseUrl: '',
      sessionId: 'takeover-1',
      getSnapshot: () => snapshot,
      applySnapshot: (next) => { snapshot = next },
      isDisposed: () => false,
    })

    leaseMocks.takeOverLease.mockResolvedValue({
      ok: true,
      snapshot: { status: 'owner', holder: 'client-a', isOwner: true, degraded: false },
    })

    await expect(controller.takeOver()).resolves.toBe(true)
    expect(controller.writeHeaders()).toEqual({ 'x-quickforge-client-id': 'client-a' })

    window.dispatchEvent(new Event('pagehide'))
    expect(leaseMocks.releaseLease).toHaveBeenCalledWith('', 'takeover-1')

    controller.dispose()
  })

  it('handles 409 write conflict without polluting messages or clobbering a concurrent remote run', async () => {
    const responseGate = deferred<{ ok: boolean; status: number; json: () => Promise<unknown> }>()
    fetchMock.mockReturnValueOnce(responseGate.promise)

    const agent = new ServerAgent({
      sessionId: 'conflict-1',
      baseUrl: '',
      initialState: {
        messages: [{ role: 'assistant', content: 'ready' }] as AgentMessage[],
      },
    })

    const promptPromise = agent.prompt('window B message')
    expect(agent.state.isStreaming).toBe(true)
    expect(agent.state.messages).toHaveLength(2)

    // Simulate Window A winning the race: its SSE agent_start & user message arrive
    // before Window B's 409 HTTP response lands.
    emitSse('conflict-1', { type: 'agent_start' })
    emitSse('conflict-1', {
      type: 'message_end',
      message: { role: 'user', content: 'window A message', timestamp: 999 },
    })

    responseGate.resolve({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'Generation is still running. Stop it or wait until it finishes.',
        code: 'GENERATION_ALREADY_RUNNING',
      }),
    })

    await expect(promptPromise).resolves.toBe(false)

    // Rejected optimistic message from Window B is removed even though Window A's message shifted the tail.
    expect(agent.state.messages).not.toContainEqual(expect.objectContaining({ content: 'window B message' }))
    expect(agent.state.messages).toContainEqual(expect.objectContaining({ content: 'window A message' }))
    // No synthetic assistant error bubble should pollute the shared transcript on 409 conflict.
    expect(agent.state.messages.some((m) => m.role === 'assistant' && m.stopReason === 'error')).toBe(false)
    // Remote run's live streaming state must NOT be clobbered by Window B's late 409 response.
    expect(agent.state.isStreaming).toBe(true)

    agent.dispose()
  })

  it('resets local streaming state on 409 conflict when no remote agent_start has arrived yet and surfaces error via runSendMessage', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'Another operation is modifying this session. Please try again in a moment.',
        code: 'SESSION_WRITE_CONFLICT',
      }),
    })

    const agent = new ServerAgent({
      sessionId: 'conflict-2',
      baseUrl: '',
      initialState: { messages: [] },
    })

    const restoreEditor = vi.fn()
    const onError = vi.fn()

    await runSendMessage('concurrent draft', undefined, {
      getApiKey: async () => 'key',
      isStreaming: () => agent.state.isStreaming,
      getProvider: () => 'mock',
      clearEditor: vi.fn(),
      restoreEditor,
      enableAutoScroll: vi.fn(),
      prompt: (msg) => agent.prompt(msg as string),
      getErrorMessage: () => agent.state.errorMessage?.replace(/[.。]+$/, ''),
      onError,
    })

    expect(agent.state.isStreaming).toBe(false)
    expect(agent.state.messages).toHaveLength(0)
    expect(restoreEditor).toHaveBeenCalledWith('concurrent draft', undefined)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toContain(agent.state.errorMessage!.replace(/[.。]+$/, ''))

    agent.dispose()
  })
})
