// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CodeBlock } from '@/components/chat/surface/CodeBlock'

const SVG_SOURCE = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" /></svg>'
const realOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')

describe('CodeBlock lightbox keyboard entry', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) {
        return this.ownerDocument?.body ?? null
      },
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root.render(createElement(CodeBlock, {
        language: 'svg',
        source: SVG_SOURCE,
        isAssistant: true,
        isStreaming: false,
      }))
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    if (realOffsetParent) {
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', realOffsetParent)
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetParent
    }
  })

  async function openLightbox(): Promise<HTMLElement> {
    const preview = container.querySelector<HTMLElement>('.quickforge-svg-code-preview img')
    expect(preview).not.toBeNull()
    await act(async () => {
      preview?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const lightbox = document.body.querySelector<HTMLElement>('.quickforge-svg-code-lightbox')
    expect(lightbox).not.toBeNull()
    return lightbox as HTMLElement
  }

  it('打开 lightbox 后挂载到 document.body、容器可聚焦，并成为焦点落点', async () => {
    const lightbox = await openLightbox()
    expect(lightbox.parentElement).toBe(document.body)
    expect(container.contains(lightbox)).toBe(false)
    expect(lightbox.getAttribute('role')).toBe('dialog')
    expect(lightbox.getAttribute('aria-modal')).toBe('true')
    expect(lightbox.getAttribute('tabindex')).toBe('-1')
    expect(document.activeElement).toBe(lightbox)
  })

  it('Esc 关闭 lightbox', async () => {
    await openLightbox()
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.body.querySelector('.quickforge-svg-code-lightbox')).toBeNull()
  })
})
