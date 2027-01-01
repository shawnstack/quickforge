// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantArtifactCards } from '../../src/components/chat/surface/AssistantArtifactCards'
import type { TurnArtifactCardPlan } from '../../src/components/chat/surface/artifact-turn-model'
import { closeActiveOpenMenu } from '../../src/components/chat/panel-decoration/assistant-artifact-open-menu'
import type { MessageActionsConfig } from '../../src/components/chat/surface/message-actions-context'

const source = readFileSync('src/components/chat/surface/AssistantArtifactCards.tsx', 'utf8')
const css = readFileSync('src/styles/chat/artifact-cards.css', 'utf8')
const i18n = readFileSync('src/lib/i18n.ts', 'utf8')

function changedPlan(path: string, added: number, removed: number): TurnArtifactCardPlan {
  return {
    turnKey: 'u:0',
    presented: [],
    changed: [{ source: 'write_file', path, kind: 'code', addedLines: added, removedLines: removed } as TurnArtifactCardPlan['changed'][number]],
    total: { added, removed },
    hasDiff: true,
    turnIds: [],
    rollbackKey: '',
  }
}

function fullActionsConfig(): MessageActionsConfig {
  return {
    readOnly: false,
    historyActionsDisabled: false,
    allowRollback: false,
    allowRetry: false,
    disableFork: false,
    onCopyAnswer: vi.fn(),
    onRollbackFromMessage: vi.fn(),
    onRetryFromMessage: vi.fn(),
    onForkFromMessage: vi.fn(),
    onRetryAfterError: vi.fn(),
    onOpenFilePreview: vi.fn(),
    onRollbackTurn: vi.fn(),
    onReviewFileChanges: vi.fn(),
    onRevealFile: vi.fn(),
  }
}

function expandChangedCard(host: HTMLElement) {
  const header = host.querySelector<HTMLElement>('.quickforge-assistant-artifact-card-header')
  if (!header) throw new Error('changed-files card header not rendered')
  act(() => {
    header.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

describe('narrow-screen changed-files row more menu', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      closeActiveOpenMenu()
    })
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  function renderRow(node: ReactNode) {
    act(() => { root.render(node) })
  }

  it('collects review / preview / reveal behind one more-actions trigger on every file row', () => {
    const config = fullActionsConfig()
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'more-menu',
      plan: changedPlan('src/deeply/nested/very-long-file-name.tsx', 12, 3),
      rolledBack: false,
      config,
    }))
    expandChangedCard(container)

    const triggers = container.querySelectorAll('.quickforge-assistant-artifact-card-file-more-trigger')
    expect(triggers).toHaveLength(1)
    expect(triggers[0]?.getAttribute('aria-haspopup')).toBe('menu')
    expect(triggers[0]?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelectorAll('.quickforge-assistant-open-menu')).toHaveLength(0)
  })

  it('opens a menu holding review plus the open targets, then closes after picking review', () => {
    const config = fullActionsConfig()
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'more-menu',
      plan: changedPlan('src/app.ts', 12, 3),
      rolledBack: false,
      config,
    }))
    expandChangedCard(container)

    const trigger = container.querySelector<HTMLButtonElement>('.quickforge-assistant-artifact-card-file-more-trigger')
    if (!trigger) throw new Error('more trigger not rendered')
    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const menus = container.querySelectorAll<HTMLElement>('[role="menu"]')
    expect(menus).toHaveLength(1)
    const items = Array.from(menus[0]?.querySelectorAll('[role="menuitem"]') ?? [])
    expect(items.map((item) => item.textContent)).toEqual([
      'Review',
      'Open preview',
      'Show in folder',
      'Open in VS Code',
      'Open in IntelliJ IDEA',
    ])
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    act(() => {
      items[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(config.onReviewFileChanges).toHaveBeenCalledTimes(1)
    expect(config.onReviewFileChanges).toHaveBeenCalledWith('src/app.ts')
    expect(container.querySelector('[role="menu"]')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps every open target reachable from the menu and closes after picking one', () => {
    const config = fullActionsConfig()
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'more-menu',
      plan: changedPlan('src/app.ts', 12, 3),
      rolledBack: false,
      config,
    }))
    expandChangedCard(container)
    const trigger = container.querySelector<HTMLButtonElement>('.quickforge-assistant-artifact-card-file-more-trigger')
    if (!trigger) throw new Error('more trigger not rendered')
    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    act(() => {
      items[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(config.onOpenFilePreview).toHaveBeenCalledWith('src/app.ts')
    expect(container.querySelector('[role="menu"]')).toBeNull()

    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const secondItems = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    act(() => {
      secondItems[3]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(config.onRevealFile).toHaveBeenCalledWith('src/app.ts', 'vscode')
    expect(container.querySelector('[role="menu"]')).toBeNull()
  })

  it('closes on Escape and on an outside pointerdown', () => {
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'more-menu',
      plan: changedPlan('src/app.ts', 12, 3),
      rolledBack: false,
      config: fullActionsConfig(),
    }))
    expandChangedCard(container)
    const trigger = container.querySelector<HTMLButtonElement>('.quickforge-assistant-artifact-card-file-more-trigger')
    if (!trigger) throw new Error('more trigger not rendered')

    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelector('[role="menu"]')).not.toBeNull()

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('[role="menu"]')).toBeNull()

    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelector('[role="menu"]')).not.toBeNull()
    act(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    expect(container.querySelector('[role="menu"]')).toBeNull()
  })

  it('yields to another open menu through the shared active-menu registry', () => {
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'more-menu',
      plan: changedPlan('src/app.ts', 12, 3),
      rolledBack: false,
      config: fullActionsConfig(),
    }))
    expandChangedCard(container)
    const trigger = container.querySelector<HTMLButtonElement>('.quickforge-assistant-artifact-card-file-more-trigger')
    if (!trigger) throw new Error('more trigger not rendered')
    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelector('[role="menu"]')).not.toBeNull()

    act(() => {
      closeActiveOpenMenu()
    })
    expect(container.querySelector('[role="menu"]')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('removes every document listener it added once the menu closes', () => {
    const added = new Map<string, number>()
    const removed = new Map<string, number>()
    const originalAdd = document.addEventListener.bind(document)
    const originalRemove = document.removeEventListener.bind(document)
    const spyAdd = vi.spyOn(document, 'addEventListener').mockImplementation(((type: string, ...rest: unknown[]) => {
      added.set(type, (added.get(type) ?? 0) + 1)
      return (originalAdd as (...args: unknown[]) => void)(type, ...rest)
    }) as typeof document.addEventListener)
    const spyRemove = vi.spyOn(document, 'removeEventListener').mockImplementation(((type: string, ...rest: unknown[]) => {
      removed.set(type, (removed.get(type) ?? 0) + 1)
      return (originalRemove as (...args: unknown[]) => void)(type, ...rest)
    }) as typeof document.removeEventListener)

    try {
      renderRow(createElement(AssistantArtifactCards, {
        scopeKey: 'more-menu',
        plan: changedPlan('src/app.ts', 12, 3),
        rolledBack: false,
        config: fullActionsConfig(),
      }))
      expandChangedCard(container)
      const trigger = container.querySelector<HTMLButtonElement>('.quickforge-assistant-artifact-card-file-more-trigger')
      if (!trigger) throw new Error('more trigger not rendered')
      act(() => {
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(added.get('scroll')).toBe(1)
      expect(added.get('keydown')).toBe(1)
      expect(added.get('pointerdown')).toBe(1)

      act(() => {
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(container.querySelector('[role="menu"]')).toBeNull()
      for (const type of ['scroll', 'keydown', 'pointerdown']) {
        expect(removed.get(type)).toBe(added.get(type))
      }
    } finally {
      spyAdd.mockRestore()
      spyRemove.mockRestore()
    }
  })

  it('omits the review item when review is unavailable', () => {
    const config = fullActionsConfig()
    config.onReviewFileChanges = undefined
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'more-menu',
      plan: changedPlan('src/app.ts', 12, 3),
      rolledBack: false,
      config,
    }))
    expandChangedCard(container)
    const trigger = container.querySelector<HTMLButtonElement>('.quickforge-assistant-artifact-card-file-more-trigger')
    if (!trigger) throw new Error('more trigger not rendered')
    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const items = Array.from(container.querySelectorAll('[role="menuitem"]'))
    expect(items.map((item) => item.textContent)).not.toContain('Review')
    expect(items.length).toBeGreaterThan(0)
  })

  it('reuses the same open items as the wide-screen split button', () => {
    expect(source).toContain('function ArtifactOpenMenuItems')
    expect(source.match(/<ArtifactOpenMenuItems/g)).toHaveLength(2)
    expect(source).toContain("label={t('assistantArtifactMoreActions')}")
    expect(i18n).toContain("assistantArtifactMoreActions: 'More file actions'")
    expect(i18n).toContain("assistantArtifactMoreActions: '更多文件操作'")
  })
})

describe('narrow-screen changed-files row layout contract', () => {
  function mediaBlock(query: string): string {
    const start = css.indexOf(`@media (${query}) {`)
    if (start < 0) return ''
    let depth = 0
    for (let index = css.indexOf('{', start); index < css.length; index += 1) {
      if (css[index] === '{') depth += 1
      if (css[index] === '}') {
        depth -= 1
        if (depth === 0) return css.slice(start, index + 1)
      }
    }
    return ''
  }

  it('keeps the changed-files header and each file row on a single line on narrow screens', () => {
    const block = mediaBlock('max-width: 767px')
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-header\s*\{[^}]*flex-wrap:\s*nowrap/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-heading\s*\{[^}]*flex:\s*1 1 auto/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-diffbar\s*\{\s*display:\s*none/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-file-info\s*\{[^}]*flex-direction:\s*row/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-file-name\s*\{[^}]*max-width:\s*100%/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-file-path\s*\{\s*display:\s*none/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-file-stats\s*\{[^}]*min-width:\s*0/)
    expect(mediaBlock('max-width: 380px')).not.toMatch(/flex-wrap:\s*wrap/)
  })

  it('hides the inline review and open buttons only on narrow screens and reveals the more trigger there', () => {
    const block = mediaBlock('max-width: 767px')
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-file-stats \.quickforge-assistant-artifact-card-review,\s*\.quickforge-assistant-artifact-card-file-stats \.quickforge-assistant-open-action\s*\{\s*display:\s*none/)
    expect(block).toMatch(/\.quickforge-assistant-artifact-card-file-more\s*\{\s*display:\s*inline-flex/)
    expect(css).toMatch(/^\.quickforge-assistant-artifact-card-file-more\s*\{\s*display:\s*none;/m)
  })

  it('matches the chat narrow-screen breakpoint so JS and CSS never disagree', () => {
    const hook = readFileSync('src/hooks/useMobileViewport.ts', 'utf8')
    const declared = /MOBILE_VIEWPORT_MEDIA_QUERY = '\((max-width: \d+px)\)'/.exec(hook)?.[1]
    expect(declared).toBe('max-width: 767px')
    expect(mediaBlock(declared as string)).not.toBe('')
    expect(css).not.toContain('@media (max-width: 640px)')
  })

  it('gives the more trigger a circular icon button with an accessible size', () => {
    const triggerBlock = css.match(/\.quickforge-assistant-artifact-card-file-more-trigger\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(triggerBlock).toMatch(/border-radius:\s*999px/)
    expect(triggerBlock).toMatch(/width:\s*1\.75rem/)
    expect(triggerBlock).toMatch(/height:\s*1\.75rem/)
  })
})
