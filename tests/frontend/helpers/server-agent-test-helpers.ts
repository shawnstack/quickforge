import { afterEach, beforeEach, vi } from 'vitest'

export const i18nState = { language: 'en' as 'en' | 'zh' }

export class MockEventSource {
  static instances: MockEventSource[] = []

  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  private listeners = new Map<string, Set<(event: MessageEvent) => void>>()

  constructor(public readonly url: string) {
    MockEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    let listeners = this.listeners.get(type)
    if (!listeners) {
      listeners = new Set()
      this.listeners.set(type, listeners)
    }
    listeners.add(listener)
  }

  emit(type: string, data: Record<string, unknown>): void {
    const event = { data: JSON.stringify(data) } as MessageEvent
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  close(): void {}
}

export const sampleGoal = {
  id: 'goal-1',
  sessionId: 'session-1',
  revision: 2,
  objective: 'Ship the goal UI',
  status: 'awaiting_confirmation',
  criteria: [{ id: 'c1', description: 'Builds', required: true, status: 'pending', evidenceIds: [] }],
  scope: ['src/**'],
  summary: '',
  budget: { maxIterations: 10, maxActiveDurationMs: 600000 },
  usage: { iterations: 0, activeDurationMs: 0 },
  evidence: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** Register shared virtual module mocks used by ServerAgent frontend tests. */
export function registerServerAgentMocks(): void {
  vi.doMock('@/lib/types', () => ({
    agentAccessModeFromYoloMode: (yoloMode?: boolean) => yoloMode ? 'full-access' : 'default',
    agentAccessModeToYoloMode: (accessMode: string) => accessMode === 'full-access',
    normalizeAgentAccessMode: (accessMode?: string, fallback = 'default') => accessMode ?? fallback,
  }))

  vi.doMock('@/lib/i18n', () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (key === 'goalRefreshFailed') return `Failed to refresh goal state (HTTP ${params?.status})`
      if (key === 'goalRefreshUnsafe') return 'Cannot safely refresh the current goal state'
      const messages = {
        en: {
          generationAlreadyRunning: 'Generation is still running. Stop it or wait until it finishes.',
          generationStillRunning: 'Generation is still running. Stop it or wait until it finishes before rolling back.',
        },
        zh: {
          generationAlreadyRunning: '生成仍在进行中。请停止生成或等待完成。',
          generationStillRunning: '生成仍在进行中。请停止生成或等待完成后再回滚。',
        },
      }
      return messages[i18nState.language][key as keyof typeof messages.en] ?? key
    },
  }))

  vi.doMock('@/lib/logger', () => ({
    logger: {
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    },
  }))

  vi.doMock('@/lib/random-id', () => ({
    randomId: () => '11111111-1111-4111-8111-111111111111',
  }))

  vi.doMock('@/lib/tool-execution-events', async () => {
    const actual = await vi.importActual<typeof import('../../../src/lib/tool-execution-events')>('../../../src/lib/tool-execution-events')
    return actual
  })
}

/** Install standard beforeEach/afterEach hooks for ServerAgent unit test suites. */
export function setupServerAgentTestLifecycle(): void {
  beforeEach(() => {
    vi.resetModules()
    registerServerAgentMocks()
    i18nState.language = 'en'
    MockEventSource.instances = []
    vi.stubGlobal('EventSource', MockEventSource)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
}

export async function createServerAgent(
  config: ConstructorParameters<typeof import('../../../src/lib/server-agent').ServerAgent>[0],
) {
  const { ServerAgent } = await import('../../../src/lib/server-agent')
  return new ServerAgent(config)
}

export async function flushPromises(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

/** Flush microtask and macrotask queues so fire-and-forget SSE reconcile chains settle. */
export async function flushAllAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setImmediate(resolve))
}

export function latestEventSource(): MockEventSource {
  const eventSource = MockEventSource.instances.at(-1)
  if (!eventSource) throw new Error('Expected an EventSource instance')
  return eventSource
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}
