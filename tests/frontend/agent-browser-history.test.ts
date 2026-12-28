// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebPreviewContent } from '@/components/preview/WebPreviewContent'
import { useAppEventBridges } from '@/hooks/useAppEventBridges'
import {
  dispatchOpenAgentBrowser,
  type BrowserHistoryResponse,
  type PersistedBrowserAction,
  type PersistedBrowserState,
} from '@/lib/browser-history-client'
import type { LiveBrowserState } from '@/lib/browser-stream-client'
import { applyAppLanguageFromSnapshot } from '@/lib/i18n'
import { McpToolRenderer } from '@/lib/tool-renderers/mcp-tool-renderer'

const { agentEventListeners } = vi.hoisted(() => ({
  agentEventListeners: new Set<(event: Record<string, unknown>) => void>(),
}))

vi.mock('@/lib/server-agent', () => ({
  subscribeToAgentEvents: vi.fn((listener: (event: Record<string, unknown>) => void) => {
    agentEventListeners.add(listener)
    return () => agentEventListeners.delete(listener)
  }),
}))

class FakeBrowserWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeBrowserWebSocket[] = []

  url: string
  readyState = FakeBrowserWebSocket.CONNECTING
  sent: Array<Record<string, unknown>> = []
  closed = false
  listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(url: string) {
    this.url = url
    FakeBrowserWebSocket.instances.push(this)
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  emit(type: string, event: unknown = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }

  open() {
    this.readyState = FakeBrowserWebSocket.OPEN
    this.emit('open')
  }

  send(raw: string) {
    this.sent.push(JSON.parse(raw))
  }

  receive(payload: Record<string, unknown>) {
    this.emit('message', { data: JSON.stringify(payload) })
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.readyState = FakeBrowserWebSocket.CLOSED
    this.emit('close')
  }
}

function makeState(overrides: Partial<LiveBrowserState> = {}): LiveBrowserState {
  return {
    available: true,
    mode: 'launch',
    unavailableReason: null,
    running: true,
    url: 'https://example.com/',
    title: 'Example',
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    generation: 1,
    hasSnapshot: false,
    zoom: 100,
    viewportWidth: 1024,
    viewportHeight: 768,
    activeAction: null,
    error: null,
    ...overrides,
  }
}

function makeAction(overrides: Partial<PersistedBrowserAction>): PersistedBrowserAction {
  return {
    id: 'act-1',
    sessionId: 'sess-1',
    browserSessionId: 'agent-browser:sess-1',
    seq: 1,
    toolName: 'navigate',
    status: 'ok',
    args: { url: 'https://example.com/' },
    resultSummary: 'Opened',
    url: 'https://example.com/',
    title: 'Example',
    screenshotAssetId: null,
    screenshotUrl: null,
    highlight: null,
    durationMs: 100,
    createdAt: 1000,
    ...overrides,
  }
}

function makePersistedState(overrides: Partial<PersistedBrowserState>): PersistedBrowserState {
  return {
    sessionId: 'sess-1',
    browserSessionId: 'agent-browser:sess-1',
    lastUrl: 'https://example.com/',
    lastTitle: 'Example',
    lastScreenshotAssetId: null,
    lastScreenshotUrl: null,
    lastTool: 'navigate',
    lastError: null,
    stepCount: 1,
    updatedAt: 1000,
    ...overrides,
  }
}

describe('agent browser history, dormant snapshots, and session switch recovery', () => {
  let container: HTMLDivElement
  let root: Root
  const originalWebSocket = globalThis.WebSocket
  const originalResizeObserver = globalThis.ResizeObserver

  beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    FakeBrowserWebSocket.instances = []
    agentEventListeners.clear()
    applyAppLanguageFromSnapshot('en')
    globalThis.WebSocket = FakeBrowserWebSocket as unknown as typeof WebSocket
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    globalThis.WebSocket = originalWebSocket
    globalThis.ResizeObserver = originalResizeObserver
  })

  it('resets auto-open guard across session switches and handles manual Open in AI Browser events from MCP tool cards', async () => {
    const requestWorkspaceInspector = vi.fn(() => true)
    const setArtifactPreviewOpen = vi.fn()

    function Harness({ sessionId }: { sessionId: string }) {
      useAppEventBridges({
        currentSessionId: sessionId,
        currentToolProjectId: 'project-1',
        pinnedSummaryGoal: null,
        pinnedSummaryGoalSessionId: '',
        requestWorkspaceInspector,
        setArtifactPreviewOpen,
      })
      const rendered = new McpToolRenderer('mcp__browser__navigate').render(
        { url: 'https://example.com' },
        { content: [{ type: 'text', text: 'Opened https://example.com' }], isError: false },
        false,
        { toolCallId: 'tc-nav-1' },
      )
      return rendered.content
    }

    await act(async () => {
      root.render(createElement(Harness, { sessionId: 'session-a' }))
    })
    for (const listener of agentEventListeners) {
      listener({ type: 'tool_execution_start', sessionId: 'session-a', toolName: 'mcp__browser__navigate' })
    }
    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(1)

    await act(async () => {
      root.render(createElement(Harness, { sessionId: 'session-b' }))
    })
    await act(async () => {
      root.render(createElement(Harness, { sessionId: 'session-a' }))
    })
    for (const listener of agentEventListeners) {
      listener({ type: 'tool_execution_start', sessionId: 'session-a', toolName: 'mcp__browser__click' })
    }
    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(2)

    const summary = container.querySelector('summary')!
    await act(async () => {
      summary.click()
    })
    const openBtn = container.querySelector('[data-open-agent-browser-tool-card="true"]') as HTMLButtonElement | null
    expect(openBtn).not.toBeNull()

    await act(async () => {
      openBtn?.click()
    })
    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith({
      projectId: 'project-1',
      kind: 'browser',
      browserSessionId: 'agent-browser:session-a',
      focusIfExisting: true,
    })

    await act(async () => {
      dispatchOpenAgentBrowser({ sessionId: 'session-other' })
    })
    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(3)
  })

  it('shows dormant persisted snapshot and activity timeline after idle recycle, supports step preview and explicit resume without reverse navigate', async () => {
    const historyPayload: BrowserHistoryResponse = {
      sessionId: 'session-dormant',
      browserSessionId: 'agent-browser:session-dormant',
      state: makePersistedState({
        sessionId: 'session-dormant',
        browserSessionId: 'agent-browser:session-dormant',
        lastUrl: 'https://docs.example/guide',
        lastTitle: 'Guide',
        lastScreenshotAssetId: '11111111-1111-4111-8111-111111111111.jpg',
        lastScreenshotUrl: '/api/session-assets/session-dormant/11111111-1111-4111-8111-111111111111.jpg',
        lastTool: 'click',
        stepCount: 2,
        updatedAt: Date.UTC(2026, 11, 28, 12, 0, 0),
      }),
      actions: [
        makeAction({
          id: 'act-2',
          sessionId: 'session-dormant',
          browserSessionId: 'agent-browser:session-dormant',
          seq: 2,
          toolName: 'click',
          args: { ref: 'e5@g1' },
          resultSummary: 'Clicked e5@g1 at 320,240.',
          url: 'https://docs.example/guide',
          title: 'Guide',
          screenshotAssetId: '22222222-2222-4222-8222-222222222222.jpg',
          screenshotUrl: '/api/session-assets/session-dormant/22222222-2222-4222-8222-222222222222.jpg',
          highlight: { x: 320, y: 240, viewportWidth: 1024, viewportHeight: 768, kind: 'click' },
          createdAt: Date.UTC(2026, 11, 28, 12, 0, 0),
        }),
        makeAction({
          id: 'act-1',
          sessionId: 'session-dormant',
          browserSessionId: 'agent-browser:session-dormant',
          seq: 1,
          toolName: 'navigate',
          args: { url: 'https://docs.example/guide' },
          url: 'https://docs.example/guide',
          title: 'Guide',
          screenshotAssetId: '11111111-1111-4111-8111-111111111111.jpg',
          screenshotUrl: '/api/session-assets/session-dormant/11111111-1111-4111-8111-111111111111.jpg',
          createdAt: Date.UTC(2026, 11, 28, 11, 59, 0),
        }),
      ],
      totalActions: 2,
      hasMore: false,
      liveRunning: false,
    }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => historyPayload,
    } as Response)

    try {
      await act(async () => {
        root.render(createElement(WebPreviewContent, {
          browserSessionId: 'agent-browser:session-dormant',
          url: '',
          onUrlChange: vi.fn(),
        }))
      })

      const ws = FakeBrowserWebSocket.instances[0]
      await act(async () => {
        ws.open()
        ws.receive({
          type: 'state',
          state: makeState({ running: false, url: '', title: '', activeAction: null, isLoading: false }),
        })
      })

      expect(ws.sent.some((message) => message.type === 'navigate')).toBe(false)
      expect(container.querySelector('[data-browser-dormant-snapshot="true"]')).not.toBeNull()
      expect((container.querySelector('input') as HTMLInputElement).value).toBe('https://docs.example/guide')
      expect(container.querySelector('[data-browser-history-panel="true"]')).not.toBeNull()
      expect(container.querySelectorAll('[data-browser-history-item]').length).toBe(2)

      const stepButton = container.querySelector('[data-browser-history-item="act-2"] button') as HTMLButtonElement
      await act(async () => {
        stepButton.click()
      })
      expect(container.querySelector('[data-browser-step-preview="true"]')).not.toBeNull()
      expect(container.querySelector('[data-snapshot-highlight="true"]')).not.toBeNull()

      const returnButton = container.querySelector('[data-browser-step-return="true"]') as HTMLButtonElement
      await act(async () => {
        returnButton.click()
      })
      expect(container.querySelector('[data-browser-dormant-snapshot="true"]')).not.toBeNull()

      const resumeButton = container.querySelector('[data-browser-dormant-resume="true"]') as HTMLButtonElement
      await act(async () => {
        resumeButton.click()
      })
      expect(ws.sent.some((message) => message.type === 'navigate' && message.url === 'https://docs.example/guide')).toBe(true)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('merges live WebSocket history action arriving before initial history fetch completes without dropping intermediate state', async () => {
    let resolveInitialFetch!: (value: Response) => void
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>((resolve) => {
      resolveInitialFetch = resolve
    }))

    try {
      await act(async () => {
        root.render(createElement(WebPreviewContent, {
          browserSessionId: 'agent-browser:session-race',
          url: '',
          onUrlChange: vi.fn(),
        }))
      })

      const ws = FakeBrowserWebSocket.instances[0]
      await act(async () => {
        ws.open()
        ws.receive({ type: 'state', state: makeState({ running: true, url: 'https://live.example/step-2' }) })
        ws.receive({
          type: 'history',
          state: makePersistedState({
            sessionId: 'session-race',
            browserSessionId: 'agent-browser:session-race',
            lastUrl: 'https://live.example/step-2',
            lastTool: 'click',
            stepCount: 2,
            updatedAt: 2000,
          }),
          action: makeAction({
            id: 'act-live-2',
            sessionId: 'session-race',
            browserSessionId: 'agent-browser:session-race',
            seq: 2,
            toolName: 'click',
            url: 'https://live.example/step-2',
            createdAt: 2000,
          }),
        })
      })

      await act(async () => {
        resolveInitialFetch({
          ok: true,
          json: async (): Promise<BrowserHistoryResponse> => ({
            sessionId: 'session-race',
            browserSessionId: 'agent-browser:session-race',
            state: makePersistedState({
              sessionId: 'session-race',
              browserSessionId: 'agent-browser:session-race',
              lastUrl: 'https://live.example/step-1',
              stepCount: 1,
              updatedAt: 1000,
            }),
            actions: [
              makeAction({
                id: 'act-db-1',
                sessionId: 'session-race',
                browserSessionId: 'agent-browser:session-race',
                seq: 1,
                url: 'https://live.example/step-1',
                createdAt: 1000,
              }),
            ],
            totalActions: 1,
            hasMore: false,
            liveRunning: true,
          }),
        } as Response)
      })

      const toggleButton = container.querySelector('[data-browser-history-toggle="true"]') as HTMLButtonElement
      await act(async () => {
        toggleButton.click()
      })

      const items = [...container.querySelectorAll('[data-browser-history-item]')].map((el) => el.getAttribute('data-browser-history-item'))
      expect(items).toEqual(['act-live-2', 'act-db-1'])
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('ignores out-of-order late history responses from a previous browserSessionId', async () => {
    const resolvers = new Map<string, (value: Response) => void>()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => new Promise<Response>((resolve) => {
      const requestUrl = String(input)
      if (requestUrl.includes('session-old')) resolvers.set('old', resolve)
      else if (requestUrl.includes('session-new')) resolvers.set('new', resolve)
    }))

    try {
      await act(async () => {
        root.render(createElement(WebPreviewContent, {
          browserSessionId: 'agent-browser:session-old',
          url: '',
          onUrlChange: vi.fn(),
        }))
      })
      await act(async () => {
        root.render(createElement(WebPreviewContent, {
          browserSessionId: 'agent-browser:session-new',
          url: '',
          onUrlChange: vi.fn(),
        }))
      })

      const wsNew = FakeBrowserWebSocket.instances[1]
      await act(async () => {
        wsNew.open()
        wsNew.receive({ type: 'state', state: makeState({ running: false, url: '', activeAction: null, isLoading: false }) })
      })

      await act(async () => {
        resolvers.get('new')?.({
          ok: true,
          json: async (): Promise<BrowserHistoryResponse> => ({
            sessionId: 'session-new',
            browserSessionId: 'agent-browser:session-new',
            state: makePersistedState({ sessionId: 'session-new', browserSessionId: 'agent-browser:session-new', lastUrl: 'https://new.example/', stepCount: 1, updatedAt: 3000 }),
            actions: [makeAction({ id: 'act-new', sessionId: 'session-new', browserSessionId: 'agent-browser:session-new', url: 'https://new.example/', createdAt: 3000 })],
            totalActions: 1,
            hasMore: false,
            liveRunning: false,
          }),
        } as Response)
      })

      await act(async () => {
        resolvers.get('old')?.({
          ok: true,
          json: async (): Promise<BrowserHistoryResponse> => ({
            sessionId: 'session-old',
            browserSessionId: 'agent-browser:session-old',
            state: makePersistedState({ sessionId: 'session-old', browserSessionId: 'agent-browser:session-old', lastUrl: 'https://old.example/', stepCount: 9, updatedAt: 9000 }),
            actions: [makeAction({ id: 'act-old', sessionId: 'session-old', browserSessionId: 'agent-browser:session-old', seq: 9, url: 'https://old.example/', createdAt: 9000 })],
            totalActions: 9,
            hasMore: false,
            liveRunning: false,
          }),
        } as Response)
      })

      expect((container.querySelector('input') as HTMLInputElement).value).toBe('https://new.example/')
      const items = [...container.querySelectorAll('[data-browser-history-item]')].map((el) => el.getAttribute('data-browser-history-item'))
      expect(items).toEqual(['act-new'])
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('hides history toggle when session has no AI actions and restores manual dormant URL on click', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async (): Promise<BrowserHistoryResponse> => ({
        sessionId: 'session-manual',
        browserSessionId: 'agent-browser:session-manual',
        state: null,
        actions: [],
        totalActions: 0,
        hasMore: false,
        liveRunning: false,
      }),
    } as Response)

    try {
      await act(async () => {
        root.render(createElement(WebPreviewContent, { browserSessionId: 'agent-browser:session-manual', url: 'https://localhost.example/app', onUrlChange: vi.fn() }))
      })
      const ws = FakeBrowserWebSocket.instances[0]
      await act(async () => {
        ws.open()
        ws.receive({ type: 'state', state: makeState({ running: false, url: '', title: '', activeAction: null, isLoading: false }) })
      })

      expect(container.querySelector('[data-browser-history-toggle="true"]')).toBeNull()
      expect(container.querySelector('[data-browser-dormant-snapshot="true"]')).not.toBeNull()
      expect(container.textContent).toContain('https://localhost.example/app')

      const resumeButton = container.querySelector('[data-browser-dormant-resume="true"]') as HTMLButtonElement | null
      await act(async () => { resumeButton?.click() })
      expect(ws.sent.some((message) => message.type === 'navigate' && message.url === 'https://localhost.example/app')).toBe(true)

      await act(async () => {
        ws.receive({
          type: 'history',
          state: makePersistedState({ sessionId: 'session-manual', browserSessionId: 'agent-browser:session-manual', lastUrl: 'https://localhost.example/app', stepCount: 1, updatedAt: 5000 }),
          action: makeAction({ id: 'act-first', sessionId: 'session-manual', browserSessionId: 'agent-browser:session-manual', seq: 1, url: 'https://localhost.example/app', createdAt: 5000 }),
        })
      })
      expect(container.querySelector('[data-browser-history-toggle="true"]')).not.toBeNull()
    } finally {
      fetchSpy.mockRestore()
    }
  })
})
