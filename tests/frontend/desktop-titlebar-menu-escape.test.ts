// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useDesktopTitlebarMenu } from '../../src/hooks/useDesktopTitlebarMenu'

type TitlebarMenuApi = ReturnType<typeof useDesktopTitlebarMenu>

describe('useDesktopTitlebarMenu Escape', () => {
  let container: HTMLDivElement
  let root: Root
  let api: TitlebarMenuApi

  function Harness() {
    api = useDesktopTitlebarMenu({ openAboutSettings: () => {} })
    return null
  }

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => {
      root.render(createElement(Harness))
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('closes the open menu on window Escape and stays open for other keys', () => {
    act(() => {
      api.setDesktopTitlebarMenuOpen(true)
    })
    expect(api.desktopTitlebarMenuOpen).toBe(true)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    })
    expect(api.desktopTitlebarMenuOpen).toBe(true)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(api.desktopTitlebarMenuOpen).toBe(false)
  })
})
