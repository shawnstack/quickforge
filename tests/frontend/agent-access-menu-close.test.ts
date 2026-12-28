// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  registerAgentAccessMenuCloser,
  removeAgentAccessMenu,
} from '../../src/components/chat/panel-decoration/agent-access-menu'
import { AgentAccessMenu } from '../../src/components/chat/surface/ComposerAccessControls'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

describe('agent access menu close handshake', () => {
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
    registerAgentAccessMenuCloser(null)
  })

  function Harness({ open }: { open: boolean }) {
    return open
      ? createElement(AgentAccessMenu, {
          mode: 'default',
          anchor: null,
          menuRef: { current: null } as never,
          onSelect: () => {},
        })
      : null
  }

  it('closes through the registered callback instead of touching the DOM', () => {
    const closer = vi.fn()
    registerAgentAccessMenuCloser(closer)

    removeAgentAccessMenu(document.createElement('div'))

    expect(closer).toHaveBeenCalledTimes(1)
  })

  it('is a no-op when scoped and no surface registered a closer', () => {
    const element = document.createElement('div')
    expect(() => removeAgentAccessMenu(element, true)).not.toThrow()
    expect(document.body.querySelector('.quickforge-agent-access-menu')).toBeNull()
  })

  it('leaves the React menu mounted, so the unmount stays clean', () => {
    let open = true
    act(() => { root.render(createElement(Harness, { open })) })
    expect(document.body.querySelector('.quickforge-agent-access-menu')).not.toBeNull()

    registerAgentAccessMenuCloser(() => {
      open = false
      act(() => { root.render(createElement(Harness, { open })) })
    })
    removeAgentAccessMenu(document.createElement('div'))

    expect(document.body.querySelector('.quickforge-agent-access-menu')).toBeNull()
    expect(() => act(() => root.unmount())).not.toThrow()
    root = createRoot(container)
  })
})
