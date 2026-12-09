// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { MessageEditor } from '../../src/components/chat/surface/MessageEditor'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'

describe('composer model trigger', () => {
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
  })

  function render(props: Record<string, unknown>) {
    act(() => {
      root.render(createElement(MessageEditor, { store: createComposerStore(), ...props }))
    })
  }

  const model = { id: 'model-1', name: 'Model 1', provider: 'test', reasoning: false } as never

  function trigger() {
    return container.querySelector<HTMLButtonElement>('.quickforge-model-trigger')
  }

  it('tags the model button as the composer model trigger', () => {
    render({ currentModel: model })

    const button = trigger()
    expect(button).not.toBeNull()
    expect(button!.getAttribute('aria-haspopup')).toBe('menu')
    expect(button!.textContent).toContain('model-1')
  })

  it('leaves aria-expanded to the model menu', () => {
    render({ currentModel: model })

    expect(trigger()!.hasAttribute('aria-expanded')).toBe(false)

    trigger()!.setAttribute('aria-expanded', 'true')
    render({ currentModel: model })
    expect(trigger()!.getAttribute('aria-expanded')).toBe('true')
  })

  it('renders the model trigger disabled for inert composer controls', () => {
    render({ currentModel: model, composerControlsDisabled: true })

    expect(trigger()!.disabled).toBe(true)
  })

  it('omits the trigger when the model selector is disabled', () => {
    render({ currentModel: model, showModelSelector: false })

    expect(trigger()).toBeNull()
  })

  it('omits the trigger when no model is set', () => {
    render({})

    expect(trigger()).toBeNull()
  })

  describe('thinking level suffix', () => {
    const reasoningModel = { id: 'model-1', name: 'Model 1', provider: 'test', reasoning: true } as never

    function suffix() {
      return container.querySelector<HTMLElement>('.quickforge-model-trigger-thinking')
    }

    it('appends the level after the model name for reasoning models', () => {
      render({ currentModel: reasoningModel, thinkingLevel: 'high' })

      expect(suffix()).not.toBeNull()
      expect(suffix()!.textContent).toContain('High')
      expect(suffix()!.parentElement?.classList.contains('ml-1')).toBe(true)
    })

    it('renders no suffix without a level', () => {
      render({ currentModel: reasoningModel })

      expect(suffix()).toBeNull()
      expect(trigger()!.textContent).not.toContain('·')
    })

    it('hides the suffix for non-reasoning models', () => {
      render({ currentModel: model, thinkingLevel: 'off' })

      expect(suffix()).toBeNull()
    })

    it.each([
      ['off', 'Off'],
      ['low', 'Low'],
      ['medium', 'Medium'],
      ['high', 'High'],
      ['xhigh', 'XHigh'],
      ['minimal', 'Low'],
      ['bogus', 'Off'],
    ])('maps %s to %s', (level, expectedLabel) => {
      render({ currentModel: reasoningModel, thinkingLevel: level as never })

      expect(suffix()!.textContent).toContain(expectedLabel)
    })

    it('separates the level from the model name with a middot', () => {
      render({ currentModel: reasoningModel, thinkingLevel: 'medium' })

      expect(suffix()!.textContent).toBe(' · Medium')
    })
  })
})
