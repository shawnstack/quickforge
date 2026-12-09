// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThinkingBlock } from '../../src/components/chat/surface/ThinkingBlock'
import { decorateProcessThinkingBlocks } from '../../src/components/chat/panel-decoration/process-folding'
import '../../src/lib/tool-renderers/shared'

type AnimateCall = [Array<{ transform: string }>, KeyframeAnimationOptions]

function styleOf(element: Element | null | undefined): CSSStyleDeclaration {
  return (element as HTMLElement).style
}

function marqueeViews(hint: Element): HTMLElement[] {
  return Array.from(hint.querySelectorAll<HTMLElement>('.quickforge-marquee-view'))
}

function visibleViews(hint: Element): HTMLElement[] {
  return marqueeViews(hint).filter((view) => styleOf(view).visibility !== 'hidden')
}

function rollCalls(animate: ReturnType<typeof vi.fn>): AnimateCall[] {
  return (animate.mock.calls as unknown as AnimateCall[]).filter((call) => (
    Array.isArray(call[0]) && String(call[0][0]?.transform ?? '').startsWith('translateY')
  ))
}

describe('thinking tail hint: same-line growth stays in place (no duplicate sentence)', () => {
  let container: HTMLDivElement
  let root: Root
  let animate: ReturnType<typeof vi.fn>

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    vi.setSystemTime(0)
    animate = vi.fn(() => ({ finished: new Promise(() => undefined), cancel: () => undefined }))
    ;(Element.prototype as unknown as { animate: unknown }).animate = animate
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
    delete (Element.prototype as unknown as { animate?: unknown }).animate
  })

  function renderTree(): void {
    act(() => {
      root.render(
        createElement(
          'div',
          { className: 'qf-chat-panel' },
          createElement(
            'div',
            { className: 'qf-message-list' },
            createElement(
              'div',
              { className: 'qf-assistant-message' },
              createElement(
                'div',
                { className: 'flex flex-col' },
                createElement(
                  'div',
                  { className: 'quickforge-process-group' },
                  createElement(
                    'div',
                    { className: 'quickforge-process-body' },
                    createElement(ThinkingBlock, { content: 'first line\nsecond', isStreaming: true }),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    })
  }

  /** 模拟流式帧：bridge 上镜像最新 message.content（thinking 累积文本）与 isStreaming。 */
  function streamTo(thinking: string, streaming = true): void {
    const bridge = container.querySelector<HTMLElement & { message?: unknown; isStreaming?: boolean }>(
      '.qf-assistant-message',
    )
    if (!bridge) throw new Error('assistant bridge missing')
    bridge.message = { role: 'assistant', content: [{ type: 'thinking', thinking }] }
    bridge.isStreaming = streaming
  }

  function decorate(): HTMLElement {
    const group = container.querySelector<HTMLElement>('.quickforge-process-group')
    if (!group) throw new Error('process group missing')
    decorateProcessThinkingBlocks(group)
    const hint = container.querySelector<HTMLElement>('.quickforge-process-thinking-hint')
    if (!hint) throw new Error('hint slot missing')
    return hint
  }

  it('keeps exactly one visible copy while the line grows, and still rolls on a new line', () => {
    renderTree()
    streamTo('first line\nsecond')
    const hint = decorate()

    expect(hint.tagName.toLowerCase()).toBe('quickforge-tool-marquee')
    expect(marqueeViews(hint)).toHaveLength(2)
    expect(hint.getAttribute('text')).toBe('second')
    expect(visibleViews(hint)).toHaveLength(1)

    vi.setSystemTime(1000)
    streamTo('first line\nsecond line grows')
    const grown = decorate()

    expect(grown).toBe(hint)
    expect(hint.getAttribute('text')).toBe('second line grows')
    expect(rollCalls(animate)).toHaveLength(0)
    expect(visibleViews(hint)).toHaveLength(1)
    expect(hint.getAttribute('roll')).toBe('false')
    expect(visibleViews(hint)[0].querySelector('.quickforge-marquee-static')?.textContent)
      .toBe('second line grows')

    vi.setSystemTime(2000)
    streamTo('first line\nsecond line grows more')
    decorate()

    expect(rollCalls(animate)).toHaveLength(0)
    expect(visibleViews(hint)).toHaveLength(1)

    streamTo('first line\nsecond line grows more\nthird')
    expect(decorate()).toBe(hint)

    expect(hint.getAttribute('text')).toBe('third')
    expect(hint.getAttribute('roll')).toBe('true')
    expect(rollCalls(animate)).toHaveLength(2)
    expect(styleOf(marqueeViews(hint)[0]).transform).toBe('translateY(0)')
    expect(styleOf(marqueeViews(hint)[1]).transform).toBe('translateY(100%)')
    expect(marqueeViews(hint)[1].querySelector('.quickforge-marquee-static')?.textContent).toBe('third')

    streamTo('first line\nsecond line grows more\nthird', false)
    decorate()

    expect(hint.classList.contains('quickforge-process-thinking-hint-visible')).toBe(false)
    expect(hint.getAttribute('text')).toBe('')
  })
})
