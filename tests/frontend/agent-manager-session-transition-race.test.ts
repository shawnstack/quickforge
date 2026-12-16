// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { ServerAgent } from '../../src/lib/server-agent'
import { DeferredSessionAgent } from '../../src/lib/deferred-session-agent'
import { useAgentSessionStore } from '../../src/stores/agent-session-store'

const loaderMocks = vi.hoisted(() => ({
  loadOrRestoreServerAgent: vi.fn(),
  resolveRestoredSessionProject: vi.fn(),
  resolveSessionModelAndThinking: vi.fn(),
  syncSessionUrl: vi.fn(),
}))

vi.mock('../../src/hooks/agent-manager/session-loader', () => loaderMocks)
vi.mock('../../src/hooks/agent-manager/task-subscription', () => ({
  deriveCreatedTaskStatus: () => 'idle',
  deriveRestoredTaskStatus: () => 'idle',
  subscribeServerAgentTask: () => () => undefined,
}))
vi.mock('../../src/lib/message-queue-drainer', () => ({
  drainStoredMessageQueue: vi.fn(async () => undefined),
  pauseStoredMessageQueue: vi.fn(),
}))

import { useAgentManager, type AgentManager } from '../../src/hooks/useAgentManager'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeModel(id: string): Model<Api> {
  return { provider: 'custom', id } as Model<Api>
}

function makeFakeServerAgent(sessionId: string, model: Model<Api>, title: string) {
  const dispose = vi.fn()
  const syncState = vi.fn(async () => undefined)
  const agent = {
    sessionId,
    title,
    state: {
      model,
      thinkingLevel: 'off',
      accessMode: 'default',
      yoloMode: false,
      isStreaming: false,
      messages: [{ role: 'user', content: 'hello', timestamp: 1 }],
    },
    dispose,
    syncState,
    subscribe: vi.fn(() => () => undefined),
    updateModel: vi.fn(async () => undefined),
  } as unknown as ServerAgent
  return { agent, dispose, syncState }
}

function resetAgentSessionStore() {
  useAgentSessionStore.setState({
    currentSessionId: undefined,
    currentRuntimeScopeId: 'scope-initial',
    currentTitle: 'New chat',
    chatScope: 'global',
    currentToolProject: undefined,
    taskStatuses: {},
    chatPanelRevision: 0,
    loadingSessionId: undefined,
  })
}

describe('useAgentManager bidirectional session transition race', () => {
  let container: HTMLDivElement
  let root: Root
  let manager!: AgentManager
  let activeModelRef: { current: Model<Api> }

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    resetAgentSessionStore()
    vi.clearAllMocks()

    activeModelRef = { current: makeModel('default-model') }
    loaderMocks.resolveRestoredSessionProject.mockImplementation(async ({ restoredAgent, isLatestRequest }) => {
      if (!isLatestRequest()) {
        restoredAgent.dispose()
        return { ok: false }
      }
      return { ok: true, project: undefined }
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    function Harness() {
      manager = useAgentManager({
        storageRef: { current: null },
        activeModelRef,
        agentAccessModeRef: { current: 'default' },
        activeProjectRef: { current: undefined },
        defaultWorkspaceRef: { current: undefined },
        setAgentAccessMode: vi.fn(),
        switchActiveProject: vi.fn(async () => ({ id: 'p1', name: 'P1', path: '/p1', lastOpenedAt: '' })),
        sessions: [],
        refreshSessions: vi.fn(async () => undefined),
        updateSessionTitle: vi.fn(),
      })
      return null
    }

    act(() => {
      root.render(createElement(Harness))
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    resetAgentSessionStore()
  })

  it('prevents a slow loadSession from pulling a newly started deferred session back to the old session', async () => {
    const s1Model = makeModel('s1-model')
    const newChatModel = makeModel('new-chat-model')
    const fakeS1 = makeFakeServerAgent('s1', s1Model, 'History S1')
    const slowLoadS1 = deferred<{ agent: ServerAgent; snapshot: Record<string, unknown>; loadedViaView: boolean } | null>()
    let capturedSignal: AbortSignal | undefined
    let capturedIsLatest: (() => boolean) | undefined

    loaderMocks.loadOrRestoreServerAgent.mockImplementation(async (_sessionId: string, signal: AbortSignal, isLatestRequest: () => boolean) => {
      capturedSignal = signal
      capturedIsLatest = isLatestRequest
      const loaded = await slowLoadS1.promise
      if (!loaded) return null
      if (!isLatestRequest()) {
        loaded.agent.dispose()
        return null
      }
      return loaded
    })
    loaderMocks.resolveSessionModelAndThinking.mockResolvedValue({
      model: newChatModel,
      thinkingLevel: 'off',
    })

    let loadPromise!: Promise<boolean>
    let deferredAgent!: DeferredSessionAgent

    await act(async () => {
      loadPromise = manager.loadSession('s1')
      deferredAgent = await manager.startDeferredSession({ scope: 'global' })
    })

    expect(capturedSignal?.aborted).toBe(true)
    expect(capturedIsLatest?.()).toBe(false)
    expect(manager.agentRef.current).toBe(deferredAgent)
    expect(manager.agentRef.current).toBeInstanceOf(DeferredSessionAgent)
    expect(manager.currentSessionIdRef.current).toBeUndefined()
    expect(useAgentSessionStore.getState().loadingSessionId).toBeUndefined()

    let loadResult = true
    await act(async () => {
      slowLoadS1.resolve({
        agent: fakeS1.agent,
        snapshot: { scope: 'global', title: 'History S1', status: 'idle', createdAt: '2026-01-01T00:00:00Z' },
        loadedViaView: false,
      })
      loadResult = await loadPromise
    })

    expect(loadResult).toBe(false)
    expect(fakeS1.dispose).toHaveBeenCalledTimes(1)
    expect(manager.agentRef.current).toBe(deferredAgent)
    expect(manager.currentSessionIdRef.current).toBeUndefined()
    expect(useAgentSessionStore.getState().currentSessionId).toBeUndefined()
    expect(useAgentSessionStore.getState().currentTitle).toBe('New chat')
    expect(manager.taskMapRef.current.has('s1')).toBe(false)
    expect(activeModelRef.current).toBe(newChatModel)
  })

  it('prevents a slow startDeferredSession from overwriting a session loaded while it was resolving', async () => {
    const s1Model = makeModel('s1-model')
    const staleDeferredModel = makeModel('stale-deferred-model')
    const fakeS1 = makeFakeServerAgent('s1', s1Model, 'History S1')
    const slowModelResolve = deferred<{ model: Model<Api>; thinkingLevel: 'off' }>()

    loaderMocks.resolveSessionModelAndThinking.mockReturnValue(slowModelResolve.promise)
    loaderMocks.loadOrRestoreServerAgent.mockImplementation(async (_sessionId: string, _signal: AbortSignal, isLatestRequest: () => boolean) => {
      if (!isLatestRequest()) return null
      return {
        agent: fakeS1.agent,
        snapshot: { scope: 'global', title: 'History S1', status: 'idle', createdAt: '2026-01-01T00:00:00Z' },
        loadedViaView: false,
      }
    })

    let deferredPromise!: Promise<DeferredSessionAgent>
    let loadResult = false

    await act(async () => {
      deferredPromise = manager.startDeferredSession({ scope: 'global' })
      loadResult = await manager.loadSession('s1')
    })

    expect(loadResult).toBe(true)
    expect(manager.agentRef.current).toBe(fakeS1.agent)
    expect(manager.currentSessionIdRef.current).toBe('s1')
    expect(useAgentSessionStore.getState().currentTitle).toBe('History S1')
    expect(loaderMocks.syncSessionUrl).toHaveBeenLastCalledWith('s1')

    await act(async () => {
      slowModelResolve.resolve({ model: staleDeferredModel, thinkingLevel: 'off' })
      await deferredPromise
    })

    expect(manager.agentRef.current).toBe(fakeS1.agent)
    expect(manager.currentSessionIdRef.current).toBe('s1')
    expect(useAgentSessionStore.getState().currentSessionId).toBe('s1')
    expect(useAgentSessionStore.getState().currentTitle).toBe('History S1')
    expect(loaderMocks.syncSessionUrl).toHaveBeenLastCalledWith('s1')
    expect(activeModelRef.current).toBe(s1Model)
  })
})
