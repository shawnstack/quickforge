// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ReconnectNotice, unreachableStripOwns } from '../../src/components/chat/surface/ConnectionNotices'
import type { SseConnectionStatus } from '../../src/lib/server-agent'

type MockStatus = SseConnectionStatus

const connectionState = vi.hoisted(() => ({
  current: null as unknown,
  listeners: new Set<(status: unknown) => void>(),
  retryNowCalls: 0,
}))

vi.mock('@/lib/server-agent', () => ({
  getSseConnectionState: () => connectionState.current,
  subscribeSseConnectionState: (handler: (status: unknown) => void) => {
    connectionState.listeners.add(handler)
    return () => connectionState.listeners.delete(handler)
  },
  requestSseReconnectNow: () => {
    connectionState.retryNowCalls += 1
  },
}))

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) => {
    const map: Record<string, string> = {
      sseReconnectingLabel: 'Reconnecting…',
      sseReconnectNextRetry: `Retrying in ${params?.seconds}s`,
      sseUnreachableTitle: "Can't reach the local service",
      sseUnreachableDetail: `Health check failed · retrying in ${params?.seconds}s`,
      sseUnreachableStripTitle: `Local service unreachable for ${params?.duration}`,
      sseUnreachableHelpToggle: 'How to recover',
      sseReconnectedLabel: 'Reconnected',
      sseReconnectedRestarted: 'Reconnected · server restarted',
      sseReconnectFailedLabel: `Connection failed after ${params?.maxAttempts} attempts`,
      sseReconnectRetryNow: 'Retry now',
    }
    return map[key] ?? key
  },
}))

describe('reconnect notice rendering', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    connectionState.current = null
    connectionState.listeners.clear()
    connectionState.retryNowCalls = 0
    vi.useFakeTimers()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
  })

  function render(status: MockStatus | null) {
    act(() => {
      root.render(createElement(ReconnectNotice, { status }))
    })
  }

  const notice = () => container.querySelector<HTMLElement>('.quickforge-reconnect')

  function reconnecting(overrides: Partial<Extract<MockStatus, { status: 'reconnecting' }>> = {}) {
    return {
      status: 'reconnecting' as const,
      attempt: 8,
      maxAttempts: 10,
      nextRetryAt: Date.now() + 4000,
      ...overrides,
    }
  }

  it('renders a centered reconnecting row with the attempt count and countdown', () => {
    render(reconnecting())

    expect(notice()).not.toBeNull()
    expect(notice()!.dataset.state).toBe('reconnecting')
    expect(notice()!.getAttribute('role')).toBe('status')
    expect(notice()!.querySelector('.quickforge-reconnect-count')!.textContent).toBe('8/10')
    expect(notice()!.querySelector('.quickforge-reconnect-countdown')!.textContent).toBe('Retrying in 4s')
  })

  it('ticks the countdown down each second and clears it at the deadline', () => {
    render(reconnecting({ attempt: 3, nextRetryAt: Date.now() + 5000 }))
    const countdown = () => notice()!.querySelector('.quickforge-reconnect-countdown')!.textContent
    expect(countdown()).toBe('Retrying in 5s')

    act(() => { vi.advanceTimersByTime(1000) })
    expect(countdown()).toBe('Retrying in 4s')

    act(() => { vi.advanceTimersByTime(4000) })
    expect(countdown()).toBe('')
  })

  it('updates the attempt count in place for subsequent attempts', () => {
    render(reconnecting({ attempt: 1, nextRetryAt: Date.now() }))
    const first = notice()

    render(reconnecting({ attempt: 2, nextRetryAt: Date.now() }))

    expect(notice()).toBe(first)
    expect(notice()!.querySelector('.quickforge-reconnect-count')!.textContent).toBe('2/10')
  })

  it('shows a transient reconnected row and auto-dismisses it', () => {
    render(reconnecting({ attempt: 2, nextRetryAt: Date.now() }))
    render({ status: 'connected', recovered: true })

    expect(notice()!.dataset.state).toBe('reconnected')
    expect(notice()!.querySelector('.quickforge-reconnect-count')).toBeNull()
    expect(notice()!.querySelector('.quickforge-reconnect-text')!.textContent).toBe('Reconnected')

    act(() => { vi.advanceTimersByTime(2200) })
    expect(notice()!.classList.contains('quickforge-reconnect-leaving')).toBe(true)

    act(() => { vi.advanceTimersByTime(340) })
    expect(notice()).toBeNull()
  })

  it('renders the unreachable state as a two-line notice with a working retry button', () => {
    render(reconnecting({
      attempt: 4,
      nextRetryAt: Date.now() + 3000,
      unreachable: true,
      unreachableSince: Date.now(),
    }))

    expect(notice()!.dataset.state).toBe('unreachable')
    expect(notice()!.getAttribute('role')).toBe('status')
    expect(notice()!.querySelector('.quickforge-reconnect-title')!.textContent).toBe("Can't reach the local service")
    expect(notice()!.querySelector('.quickforge-reconnect-sub')!.textContent).toBe('Health check failed · retrying in 3s')
    expect(notice()!.querySelector('.quickforge-reconnect-count')).toBeNull()
    expect(notice()!.querySelector('.quickforge-reconnect-text')).toBeNull()

    act(() => { notice()!.querySelector<HTMLButtonElement>('.quickforge-reconnect-retry')!.click() })
    expect(connectionState.retryNowCalls).toBe(1)
  })

  it('hides the inline unreachable row after 30s so the persistent strip takes over', () => {
    const since = Date.now()
    render(reconnecting({
      attempt: 2,
      nextRetryAt: Date.now() + 60000,
      unreachable: true,
      unreachableSince: since,
    }))
    expect(notice()).not.toBeNull()

    act(() => { vi.advanceTimersByTime(29000) })
    expect(notice()).not.toBeNull()

    act(() => { vi.advanceTimersByTime(1000) })
    expect(notice()).toBeNull()

    render(reconnecting({
      attempt: 3,
      nextRetryAt: Date.now() + 30000,
      unreachable: true,
      unreachableSince: since,
    }))
    expect(notice()).toBeNull()
  })

  it('keeps the inline unreachable row when unreachableSince is missing', () => {
    render(reconnecting({ attempt: 1, nextRetryAt: Date.now() + 60000, unreachable: true }))
    act(() => { vi.advanceTimersByTime(60000) })
    expect(notice()).not.toBeNull()
  })

  it('upgrades the recovery row to the restarted label and restarts the hold timer', () => {
    render(reconnecting({ attempt: 2, nextRetryAt: Date.now() }))
    render({ status: 'connected', recovered: true })
    expect(notice()!.querySelector('.quickforge-reconnect-text')!.textContent).toBe('Reconnected')

    act(() => { vi.advanceTimersByTime(1000) })
    render({ status: 'connected', recovered: true, restarted: true })
    expect(notice()!.querySelector('.quickforge-reconnect-text')!.textContent).toBe('Reconnected · server restarted')

    act(() => { vi.advanceTimersByTime(3999) })
    expect(notice()!.classList.contains('quickforge-reconnect-leaving')).toBe(false)
    act(() => { vi.advanceTimersByTime(1) })
    expect(notice()!.classList.contains('quickforge-reconnect-leaving')).toBe(true)
  })

  it('ignores the restarted update after the row was dismissed', () => {
    render(reconnecting({ attempt: 2, nextRetryAt: Date.now() }))
    render({ status: 'connected', recovered: true })
    act(() => { vi.advanceTimersByTime(2200 + 340) })
    expect(notice()).toBeNull()

    render({ status: 'connected', recovered: true, restarted: true })
    expect(notice()).toBeNull()
  })

  it('renders the failed state as an alert with a working retry button', () => {
    render({ status: 'failed', maxAttempts: 10 })

    expect(notice()!.dataset.state).toBe('failed')
    expect(notice()!.getAttribute('role')).toBe('alert')
    expect(notice()!.querySelector('.quickforge-reconnect-text')!.textContent)
      .toBe('Connection failed after 10 attempts')

    act(() => { notice()!.querySelector<HTMLButtonElement>('.quickforge-reconnect-retry')!.click() })
    expect(connectionState.retryNowCalls).toBe(1)
  })

  it('ignores a stale connected snapshot on mount', () => {
    render({ status: 'connected', recovered: true })

    expect(notice()).toBeNull()
  })

  it('renders nothing while connected and recovered=false', () => {
    render({ status: 'connected', recovered: false })
    expect(notice()).toBeNull()
  })
})

describe('unreachableStripOwns', () => {
  it('hands over exactly at the 30s threshold', () => {
    const since = 1_000_000
    const status = { status: 'reconnecting' as const, attempt: 1, maxAttempts: 10, nextRetryAt: since, unreachable: true, unreachableSince: since }

    expect(unreachableStripOwns(status, since + 29999)).toBe(false)
    expect(unreachableStripOwns(status, since + 30000)).toBe(true)
    expect(unreachableStripOwns(null, since)).toBe(false)
    expect(unreachableStripOwns({ status: 'failed', maxAttempts: 10 }, since)).toBe(false)
  })
})
