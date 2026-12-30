import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, Model } from '@earendil-works/pi-ai'
import { SideChatAgent } from '../../src/components/workspace/side-chat-agent'
import { createSideChatSessionPool } from '../../src/hooks/useSideChatPanel'
import { createSessionInspectorStateStore } from '../../src/components/workspace/inspector-state-client'
import {
  normalizePersistedPanelTabs,
  readPersistedInspectorOpen,
  serializePanelTabs,
  writePersistedInspectorOpen,
  writePersistedPanelTabs,
  type WorkspacePanelTab,
} from '../../src/components/workspace/workspace-inspector-tabs'

const model = {
  id: 'model-1',
  name: 'Model 1',
  api: 'openai-completions',
  provider: 'provider-1',
  baseUrl: 'https://example.test/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 100_000,
  maxTokens: 4096,
} as Model<Api>

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
      removeItem: (key: string) => { map.delete(key) },
    },
  }
}

describe('side-chat session pool and hydrate race protection', () => {
  it('isolates agents and drafts across sessions and protects streaming sessions from LRU eviction', async () => {
    const { storage } = createMemoryStorage()
    const streamGate = deferred<void>()
    const pool = createSideChatSessionPool({
      maxEntries: 2,
      storage,
      createAgent: (sessionId, agentModel) => new SideChatAgent({
        model: agentModel,
        sessionId,
        stream: sessionId === 'session-a' ? () => streamGate.promise : async () => {},
      }),
    })

    const entryA = pool.getOrCreate('session-a', model)
    pool.setDraft('session-a', 'draft-A')
    const runningA = entryA.agent.prompt('still streaming')
    expect(entryA.agent.state.isStreaming).toBe(true)

    const entryB = pool.getOrCreate('session-b', model)
    pool.setDraft('session-b', 'draft-B')
    const entryC = pool.getOrCreate('session-c', model)
    pool.setDraft('session-c', 'draft-C')

    // session-a is streaming so LRU eviction removes idle session-b instead.
    expect(pool.getOrCreate('session-a', model).agent).toBe(entryA.agent)
    expect(pool.getDraft('session-a')).toBe('draft-A')
    expect(pool.getDraft('session-c')).toBe('draft-C')
    expect(pool.getOrCreate('session-c', model).agent).toBe(entryC.agent)
    expect(pool.getOrCreate('session-b', model).agent).not.toBe(entryB.agent)

    // Clearing one session leaves others intact.
    pool.clearSession('session-c')
    expect(pool.getDraft('session-c')).toBe('')
    expect(pool.getDraft('session-a')).toBe('draft-A')

    streamGate.resolve()
    await runningA
    pool.abortAll()
  })

  it('rejects stale hydrate responses after local prompt or reset (out-of-order response guard)', async () => {
    const agent = new SideChatAgent({
      model,
      sessionId: 'session-1',
      stream: async (_req, options) => {
        options.onDelta?.('fresh answer')
      },
    })

    const versionBeforeFetch = agent.getMutationVersion()
    await agent.prompt('new question')

    // Stale server history response arrives after the user already sent a new question.
    const applied = agent.hydrate([{ role: 'user', content: 'stale question', timestamp: 1 }], versionBeforeFetch)
    expect(applied).toBe(false)
    expect(agent.state.messages).toHaveLength(2)
    expect(agent.state.messages[0]).toMatchObject({ role: 'user', content: 'new question' })

    // Fresh hydrate with current version succeeds when idle.
    const currentVersion = agent.getMutationVersion()
    expect(agent.hydrate([
      { role: 'user', content: 'persisted q', timestamp: 10 },
      { role: 'assistant', content: 'persisted a', timestamp: 11, stopReason: 'stop' },
    ], currentVersion)).toBe(true)
    expect(agent.state.messages).toHaveLength(2)
    expect(agent.state.messages[1]).toMatchObject({ role: 'assistant', stopReason: 'stop' })
  })
})

describe('session inspector state store synchronization invariants', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const { storage } = createMemoryStorage()
    vi.stubGlobal('localStorage', storage)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('merges partial patches (open + tabs) without clobbering and flushes pending debounced saves immediately on unmount/switch', async () => {
    const savedCalls: Array<{ sessionId: string; payload: unknown; keepalive?: boolean }> = []
    const store = createSessionInspectorStateStore({
      debounceMs: 250,
      fetchState: async () => null,
      saveState: async (sessionId, payload, options) => {
        savedCalls.push({ sessionId, payload, keepalive: options?.keepalive })
        return true
      },
    })

    store.patchState('proj-1', 'session-1', {
      tabs: [{ id: 'side-chat-1', kind: 'side-chat' }],
      activePanelTabId: 'side-chat-1',
      readerNavigationVisible: false,
    })
    store.patchState('proj-1', 'session-1', { open: true })

    // Not yet sent while debouncing.
    expect(savedCalls).toHaveLength(0)

    // Unmount / session switch flushes immediately with both merged fields intact.
    await store.flushSession('session-1', true)
    expect(savedCalls).toHaveLength(1)
    expect(savedCalls[0]).toEqual({
      sessionId: 'session-1',
      keepalive: true,
      payload: {
        open: true,
        tabs: [{ id: 'side-chat-1', kind: 'side-chat' }],
        activePanelTabId: 'side-chat-1',
        readerNavigationVisible: false,
      },
    })

    // Advancing timer after flush must not send a duplicate write.
    await vi.advanceTimersByTimeAsync(500)
    expect(savedCalls).toHaveLength(1)
  })

  it('drops stale hydrate responses when local mutations happen while GET is in flight', async () => {
    const remoteGate = deferred<{
      open: boolean
      tabs: WorkspacePanelTab[]
      activePanelTabId?: string
      readerNavigationVisible: boolean
    } | null>()
    const notified: unknown[] = []
    const store = createSessionInspectorStateStore({
      debounceMs: 250,
      fetchState: () => remoteGate.promise,
      saveState: async () => true,
    })
    store.subscribe((sessionId, snapshot) => notified.push({ sessionId, snapshot }))

    const hydratePromise = store.hydrateSession('proj-1', 'session-race')
    // User closes the panel locally before the slow GET resolves.
    store.patchState('proj-1', 'session-race', { open: false })

    remoteGate.resolve({
      open: true,
      tabs: [{ id: 'files-1', kind: 'files' }],
      activePanelTabId: 'files-1',
      readerNavigationVisible: true,
    })
    const result = await hydratePromise

    expect(result?.open).toBe(false)
    expect(notified).toHaveLength(0)
    expect(readPersistedInspectorOpen('proj-1', 'session-race')).toBe(false)
  })

  it('round-trips all 12 tab kinds and preserves open state across writePersistedInspectorOpen / writePersistedPanelTabs', () => {
    const { storage } = createMemoryStorage()
    const tabs: WorkspacePanelTab[] = [
      { id: 'files-1', kind: 'files' },
      { id: 'review-2', kind: 'review', reviewView: 'review' },
      { id: 'terminal-3', kind: 'terminal', terminalSessionId: 'term-1' },
      { id: 'background-tasks-4', kind: 'background-tasks' },
      { id: 'browser-5', kind: 'browser', url: 'https://example.test', browserSessionId: 'agent-browser:s1' },
      { id: 'side-chat-6', kind: 'side-chat' },
      {
        id: 'reader-7',
        kind: 'reader',
        activeReaderTabId: 'file:src/a.ts',
        readerTabs: [{ id: 'file:src/a.ts', mode: 'file', path: 'src/a.ts', loading: false }],
      },
      {
        id: 'reader-8',
        kind: 'reader',
        activeReaderTabId: 'file:/logs/cmd.log',
        readerTabs: [{ id: 'file:/logs/cmd.log', mode: 'file', path: '/logs/cmd.log', source: 'command-log', sessionId: 's1', label: 'npm test', loading: false }],
      },
      { id: 'document-9', kind: 'document', document: { path: 'doc.pdf', format: 'pdf' } },
      { id: 'goal-10', kind: 'goal', goal: { sessionId: 's1', goalId: 'g1', view: 'edit' } },
      { id: 'bot-process-11', kind: 'bot-process', botProcess: { turnKey: 't1', anchorMessageIndex: 0, turnNumber: 1 } },
      { id: 'subagent-12', kind: 'subagent', subagentRun: { runId: 'sub-1', name: 'explore', label: 'Explore', task: 'scan', context: '', expectedOutput: '', status: 'done', statusLabel: 'Done', allowedTools: [], traceMessages: [], tools: [], pendingToolCalls: [], input: '', details: '', output: 'ok', errorMessage: '', detailed: false, fingerprint: 'fp-1' } },
      { id: 'workflow-13', kind: 'workflow', workflowRun: { runId: 'wf-1', script: 'return 1', detailed: false, fingerprint: 'wfp-1', view: { runId: 'wf-1', status: 'done', durationMs: 10, agentCount: 0, completedAgentCount: 0, failedAgentCount: 0, toolCount: 0, failedToolCount: 0, phases: [], agents: [], tools: [], logs: [], resultPreview: '1', error: '' } } },
    ]

    const serialized = serializePanelTabs(tabs, 'side-chat-6', false, true)
    expect(serialized.open).toBe(true)
    expect(serialized.tabs).toHaveLength(13)
    const restored = normalizePersistedPanelTabs(serialized.tabs, 's1')
    expect(restored.map((tab) => tab.kind)).toEqual(tabs.map((tab) => tab.kind))

    writePersistedPanelTabs('proj-1', 's1', tabs, 'side-chat-6', true, storage, true)
    expect(readPersistedInspectorOpen('proj-1', 's1', storage)).toBe(true)
    writePersistedInspectorOpen('proj-1', 's1', false, storage)
    expect(readPersistedInspectorOpen('proj-1', 's1', storage)).toBe(false)
    // Tabs remain intact after updating open flag only.
    const savedRaw = JSON.parse(storage.getItem('quickforge:workspace-inspector-tabs:v2:proj-1:s1')!)
    expect(savedRaw.tabs).toHaveLength(13)
  })
})
