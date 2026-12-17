// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MobileServerConnectPage } from '@/components/mobile/MobileServerConnectPage'
import { applyAppearanceSettings } from '@/lib/appearance-settings'
import { applyAppLanguageFromSnapshot } from '@/lib/i18n'

applyAppLanguageFromSnapshot('zh')

const STORAGE_KEY = 'quickforge:mobile-server-settings:v1'
const FIRST_URL = 'https://box-a.tail1234.ts.net:5176'
const SECOND_URL = 'https://box-b.tail1234.ts.net:5176'

describe('MobileServerConnectPage UI improvements', () => {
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
    window.localStorage.removeItem(STORAGE_KEY)
    vi.useRealTimers()
    delete (window as Window & { QuickForgeBridge?: unknown }).QuickForgeBridge
  })

  it('orders the last-used server first and renders a scrollable container', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      urls: [FIRST_URL, SECOND_URL],
      lastUsedUrl: SECOND_URL,
      aliases: { [FIRST_URL]: 'A 节点', [SECOND_URL]: 'B 节点' },
    }))
    await act(async () => { root.render(createElement(MobileServerConnectPage)) })

    const main = container.querySelector('main')
    expect(main?.className).toContain('overflow-y-auto')

    const serverButtons = Array.from(container.querySelectorAll('button')).filter((btn) =>
      (btn.getAttribute('title') ?? '').startsWith('连接 '),
    )
    expect(serverButtons.map((btn) => btn.getAttribute('title'))).toEqual(['连接 B 节点', '连接 A 节点'])
  })

  it('allows cancelling the connecting transition before navigation fires', async () => {
    vi.useFakeTimers()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      urls: [FIRST_URL],
      lastUsedUrl: FIRST_URL,
      aliases: { [FIRST_URL]: 'A 节点' },
    }))
    await act(async () => { root.render(createElement(MobileServerConnectPage)) })

    const connectBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.getAttribute('title') === '连接 A 节点',
    )
    expect(connectBtn).toBeDefined()
    await act(async () => {
      connectBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.textContent).toContain('正在建立连接')

    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => (btn.textContent ?? '').trim() === '取消',
    )
    expect(cancelBtn).toBeDefined()
    await act(async () => {
      cancelBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.textContent).not.toContain('正在建立连接')
  })

  it('syncs theme-color meta and Android QuickForgeBridge system bar theme', () => {
    const meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    meta.setAttribute('content', '#ffffff')
    document.head.appendChild(meta)
    const setSystemBarTheme = vi.fn()
    ;(window as Window & { QuickForgeBridge?: { setSystemBarTheme: (dark: boolean) => void } }).QuickForgeBridge = {
      setSystemBarTheme,
    }

    try {
      applyAppearanceSettings({ theme: 'dark' })
      expect(meta.getAttribute('content')).toBe('#141518')
      expect(setSystemBarTheme).toHaveBeenLastCalledWith(true)

      applyAppearanceSettings({ theme: 'light' })
      expect(meta.getAttribute('content')).toBe('#ffffff')
      expect(setSystemBarTheme).toHaveBeenLastCalledWith(false)
    } finally {
      meta.remove()
    }
  })
})
