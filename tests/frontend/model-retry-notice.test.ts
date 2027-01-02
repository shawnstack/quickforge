// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ModelRetryNotice } from '../../src/components/chat/surface/ConnectionNotices'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => {
    const map: Record<string, string> = {
      modelStreamRetryingLabel: '模型连接重试中…',
    }
    return map[key] ?? key
  },
}))

describe('model retry notice rendering', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
  })

  function render(info: { attempt: number; maxAttempts: number } | null) {
    act(() => {
      root.render(createElement(ModelRetryNotice, { info }))
    })
  }

  const notice = () => container.querySelector<HTMLElement>('.quickforge-model-retry')

  it('renders a centered retry row with the attempt count', () => {
    render({ attempt: 1, maxAttempts: 2 })

    expect(notice()).not.toBeNull()
    expect(notice()!.getAttribute('role')).toBe('status')
    expect(notice()!.querySelector('.quickforge-reconnect-count')!.textContent).toBe('1/2')
    expect(notice()!.querySelector('.quickforge-reconnect-icon')).not.toBeNull()
  })

  it('updates the count in place on subsequent attempts', () => {
    render({ attempt: 1, maxAttempts: 2 })
    const first = notice()

    render({ attempt: 2, maxAttempts: 2 })

    expect(notice()).toBe(first)
    expect(notice()!.querySelector('.quickforge-reconnect-count')!.textContent).toBe('2/2')
  })

  it('plays the leave animation then unmounts the row', () => {
    vi.useFakeTimers()
    render({ attempt: 2, maxAttempts: 2 })
    expect(notice()).not.toBeNull()

    act(() => {
      root.render(createElement(ModelRetryNotice, { info: null }))
    })
    expect(notice()).not.toBeNull()
    expect(notice()!.classList.contains('quickforge-model-retry-leaving')).toBe(true)
    expect(notice()!.querySelector('.quickforge-reconnect-count')!.textContent).toBe('2/2')

    act(() => { vi.advanceTimersByTime(340) })
    expect(notice()).toBeNull()
  })

  it('renders nothing without retry info', () => {
    render(null)
    expect(notice()).toBeNull()
  })
})
