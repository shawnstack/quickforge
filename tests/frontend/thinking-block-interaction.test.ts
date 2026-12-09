import React from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('lucide-react', () => ({ ChevronRight: () => null }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('../../src/components/chat/surface/Markdown', () => ({ MarkdownBlock: () => null }))

import { ThinkingBlock } from '../../src/components/chat/surface/ThinkingBlock'

type ToggleRequest = (previous: boolean) => boolean

type HookDispatcher = {
  useState: <S>(initial: S | (() => S)) => [S, (update: S | ((previous: S) => S)) => void]
}

const internals = (React as unknown as {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: HookDispatcher | null }
}).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE

if (!internals) {
  throw new Error('React client internals 不可用（production 构建或导出名变化），需改用 jsdom 合成事件重写本文件')
}

/** 直调 ThinkingBlock，返回 header 按钮的事件处理器与捕获到的切换请求。 */
function renderThinkingHeader() {
  const toggleRequests: ToggleRequest[] = []
  const previousDispatcher = internals.H
  const stubDispatcher = {
    // ThinkingBlock 只用 useState(false)：状态恒 false，setter 捕获 updater。
    useState: (initial: unknown) => {
      const value = typeof initial === 'function' ? (initial as () => unknown)() : initial
      return [value, (update: unknown) => { toggleRequests.push(update as ToggleRequest) }]
    },
  }
  internals.H = stubDispatcher as unknown as HookDispatcher
  try {
    const root = ThinkingBlock({ content: 'reasoning trace', isStreaming: true })
    const button = root.props.children[0]
    expect(button.type).toBe('button')
    expect(button.props.className).toContain('thinking-header')
    expect(button.props['aria-expanded']).toBe(false)
    return {
      onPointerDown: button.props.onPointerDown as (event: {
        preventDefault: () => void
        currentTarget?: { dispatchEvent?: (event: Event) => boolean }
      }) => void,
      onClick: button.props.onClick as (event: {
        detail: number
        currentTarget?: { dispatchEvent?: (event: Event) => boolean }
      }) => void,
      toggleRequests,
    }
  } finally {
    internals.H = previousDispatcher
  }
}

describe('ThinkingBlock header interaction (pointerdown-first during streaming)', () => {
  it('toggles on pointerdown and keeps native defaults (no preventDefault)', () => {
    const { onPointerDown, toggleRequests } = renderThinkingHeader()
    const event = { preventDefault: vi.fn() }

    onPointerDown(event)

    expect(toggleRequests).toHaveLength(1)
    expect(toggleRequests[0]?.(false)).toBe(true)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('ignores the mouse-originated click that follows pointerdown (detail > 0)', () => {
    const { onPointerDown, onClick, toggleRequests } = renderThinkingHeader()

    onPointerDown({ preventDefault: () => {} })
    onClick({ detail: 1 })

    expect(toggleRequests).toHaveLength(1)
  })

  it('still toggles on keyboard/programmatic clicks (detail === 0)', () => {
    const { onClick, toggleRequests } = renderThinkingHeader()

    onClick({ detail: 0 })

    expect(toggleRequests).toHaveLength(1)
    expect(toggleRequests[0]?.(false)).toBe(true)
  })

  it('signals reading intent (detaches tail-following) on both toggle paths', () => {
    const { onPointerDown, onClick } = renderThinkingHeader()
    const captured: Event[] = []
    const currentTarget = { dispatchEvent: (event: Event) => { captured.push(event); return true } }

    onPointerDown({ preventDefault: () => {}, currentTarget })
    onClick({ detail: 0, currentTarget })

    expect(captured.map((event) => (event as CustomEvent).type)).toEqual([
      'quickforge:reading-intent',
      'quickforge:reading-intent',
    ])
    expect((captured[0] as CustomEvent).bubbles).toBe(true)
  })
})
