import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  latestEventSource,
  MockEventSource,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

/** Flush microtasks so fire-and-forget health probe chains settle. */
async function settleHealthProbe() {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

/** Stub fetch for /api/health while returning empty 200 responses for other URLs. */
function stubHealthFetch(health: () => { ok: boolean; status: number; json: () => unknown }) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/api/health')) return health()
    return { ok: true, status: 200, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('ServerAgent', () => {
  setupServerAgentTestLifecycle()

  describe('SSE reconnect connection state', () => {
    it('counts attempts with backoff and notifies reconnecting progress', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
      const agent = await createServerAgent({ sessionId: 'sse-reconnect-1' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        const first = latestEventSource()
        first.onerror?.(new Event('error'))
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1, maxAttempts: 10 })
        expect((statuses.at(-1)!.nextRetryAt as number) - Date.now()).toBeLessThanOrEqual(1000)

        vi.advanceTimersByTime(1000)
        const second = latestEventSource()
        expect(second).not.toBe(first)
        second.onerror?.(new Event('error'))
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 2, maxAttempts: 10 })
        expect((statuses.at(-1)!.nextRetryAt as number) - Date.now()).toBeLessThanOrEqual(2000)
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('stops auto-reconnecting with a failed status after the attempt cap', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState, MAX_SSE_RECONNECT_ATTEMPTS } = await import('../../src/lib/server-agent')
      const agent = await createServerAgent({ sessionId: 'sse-reconnect-2' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        const instanceCount = () => MockEventSource.instances.length
        let delay = 1000
        for (let attempt = 1; attempt <= MAX_SSE_RECONNECT_ATTEMPTS; attempt++) {
          latestEventSource().onerror?.(new Event('error'))
          expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt })
          vi.advanceTimersByTime(delay)
          delay = Math.min(delay * 2, 30000)
        }
        const instancesAtCap = instanceCount()
        latestEventSource().onerror?.(new Event('error'))
        expect(statuses.at(-1)).toEqual({ status: 'failed', maxAttempts: MAX_SSE_RECONNECT_ATTEMPTS })

        vi.advanceTimersByTime(60000)
        expect(instanceCount()).toBe(instancesAtCap)
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('reports a recovered connection on open and resets the attempt counter', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
      const agent = await createServerAgent({ sessionId: 'sse-reconnect-3' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        latestEventSource().onerror?.(new Event('error'))
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })

        vi.advanceTimersByTime(1000)
        latestEventSource().onopen?.(new Event('open'))
        expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })

        latestEventSource().onerror?.(new Event('error'))
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('retries immediately from the failed state via requestSseReconnectNow', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState, requestSseReconnectNow } = await import('../../src/lib/server-agent')
      const agent = await createServerAgent({ sessionId: 'sse-reconnect-4' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        let delay = 1000
        for (let i = 0; i <= 10; i++) {
          latestEventSource().onerror?.(new Event('error'))
          if (i < 10) {
            vi.advanceTimersByTime(delay)
            delay = Math.min(delay * 2, 30000)
          }
        }
        expect(statuses.at(-1)).toMatchObject({ status: 'failed' })

        const instancesBeforeRetry = MockEventSource.instances.length
        requestSseReconnectNow()
        expect(MockEventSource.instances.length).toBe(instancesBeforeRetry + 1)
        const reopened = latestEventSource()

        reopened.onerror?.(new Event('error'))
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('keeps retrying past the cap with an unreachable flag when the health probe fails', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState, MAX_SSE_RECONNECT_ATTEMPTS } = await import('../../src/lib/server-agent')
      stubHealthFetch(() => ({ ok: false, status: 503, json: async () => ({}) }))
      const agent = await createServerAgent({ sessionId: 'sse-health-unreachable-1' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1, unreachable: true })

        let delay = 1000
        for (let attempt = 2; attempt <= MAX_SSE_RECONNECT_ATTEMPTS + 1; attempt++) {
          vi.advanceTimersByTime(delay)
          delay = Math.min(delay * 2, 30000)
          latestEventSource().onerror?.(new Event('error'))
          await settleHealthProbe()
          expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt, unreachable: true })
        }
        expect(statuses.some((status) => status.status === 'failed')).toBe(false)

        const instancesAtCap = MockEventSource.instances.length
        vi.advanceTimersByTime(30000)
        expect(MockEventSource.instances.length).toBe(instancesAtCap + 1)
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('still stops at the failed cap when the backend health check stays reachable', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState, MAX_SSE_RECONNECT_ATTEMPTS } = await import('../../src/lib/server-agent')
      stubHealthFetch(() => ({ ok: true, status: 200, json: async () => ({ ok: true, bootId: 'boot-green' }) }))
      const agent = await createServerAgent({ sessionId: 'sse-health-reachable-1' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        let delay = 1000
        for (let attempt = 1; attempt <= MAX_SSE_RECONNECT_ATTEMPTS; attempt++) {
          latestEventSource().onerror?.(new Event('error'))
          await settleHealthProbe()
          vi.advanceTimersByTime(delay)
          delay = Math.min(delay * 2, 30000)
        }
        latestEventSource().onerror?.(new Event('error'))
        expect(statuses.at(-1)).toEqual({ status: 'failed', maxAttempts: MAX_SSE_RECONNECT_ATTEMPTS })
        for (const status of statuses) {
          if (status.status === 'reconnecting') expect(status.unreachable).toBeUndefined()
        }
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('notifies restarted on recovery when the server bootId changed', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
      let bootId = 'boot-1'
      stubHealthFetch(() => ({ ok: true, status: 200, json: async () => ({ ok: true, bootId }) }))
      const agent = await createServerAgent({ sessionId: 'sse-health-bootid-1' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        latestEventSource().onopen?.(new Event('open'))
        await settleHealthProbe()
        expect(statuses).toHaveLength(0)

        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })

        vi.advanceTimersByTime(1000)
        bootId = 'boot-2'
        latestEventSource().onopen?.(new Event('open'))
        expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })
        await settleHealthProbe()
        expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true, restarted: true })
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('does not flag restarted when the bootId is unchanged on recovery', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
      stubHealthFetch(() => ({ ok: true, status: 200, json: async () => ({ ok: true, bootId: 'boot-same' }) }))
      const agent = await createServerAgent({ sessionId: 'sse-health-bootid-2' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        latestEventSource().onopen?.(new Event('open'))
        await settleHealthProbe()

        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        vi.advanceTimersByTime(1000)
        latestEventSource().onopen?.(new Event('open'))
        await settleHealthProbe()

        expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })
        expect(statuses.some((status) => status.restarted === true)).toBe(false)
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('stamps unreachableSince once per outage and clears it on recovery', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
      let reachable = false
      stubHealthFetch(() => ({ ok: reachable, status: reachable ? 200 : 503, json: async () => (reachable ? { ok: true, bootId: 'boot-since' } : {}) }))
      const agent = await createServerAgent({ sessionId: 'sse-health-since-1' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        const startedAt = Date.now()
        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        const since = statuses.at(-1)!.unreachableSince
        expect(since).toBeTypeOf('number')
        expect(since as number).toBeGreaterThanOrEqual(startedAt)
        expect(since as number).toBeLessThanOrEqual(Date.now())

        vi.advanceTimersByTime(1000)
        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        expect(statuses.at(-1)!.unreachableSince).toBe(since)

        reachable = true
        vi.advanceTimersByTime(2000)
        latestEventSource().onopen?.(new Event('open'))
        expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })
        await settleHealthProbe()

        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })
        expect(statuses.at(-1)!.unreachable).toBeUndefined()
        expect(statuses.at(-1)!.unreachableSince).toBeUndefined()
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })

    it('treats health probe fetch failures and timeouts as unreachable', async () => {
      vi.useFakeTimers()
      const statuses: Array<Record<string, unknown>> = []
      const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
      const agent = await createServerAgent({ sessionId: 'sse-health-error-1' })
      const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

      try {
        vi.stubGlobal('fetch', vi.fn(async () => {
          throw new TypeError('fetch failed')
        }))
        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1, unreachable: true })

        vi.advanceTimersByTime(1000)
        vi.stubGlobal('fetch', vi.fn((_input: unknown, init?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })))
        latestEventSource().onerror?.(new Event('error'))
        vi.advanceTimersByTime(5000)
        await settleHealthProbe()
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 2, unreachable: true })
      } finally {
        unsubscribe()
        agent.dispose()
        vi.useRealTimers()
      }
    })
  })
})
