// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COMMAND_POPOVER_HIDE_DELAY_MS,
  COMMAND_POPOVER_SHOW_DELAY_MS,
  CommandSummary,
} from '../../src/lib/tool-renderers/shared/command-summary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/i18n')>(),
  t: (key: string, vars?: Record<string, string>) => (vars ? `${key}:${JSON.stringify(vars)}` : key),
}))

const clipboard = vi.hoisted(() => ({ writeText: vi.fn(async () => {}) }))
vi.mock('@/lib/message-utils', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/message-utils')>(),
  copyTextToClipboard: clipboard.writeText,
}))

let container: HTMLDivElement
let root: Root

function setup() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
}

function teardown() {
  act(() => root.unmount())
  container.remove()
  document.querySelectorAll('.quickforge-command-popover').forEach((node) => node.remove())
}

function renderSummary(props: Partial<Parameters<typeof CommandSummary>[0]> = {}) {
  act(() => root.render(createElement(CommandSummary, {
    body: 'git push origin main',
    title: '运行命令',
    ...props,
  }, createElement('span', null, 'git push origin…'))))
}

function anchor(): HTMLElement {
  const node = container.querySelector<HTMLElement>('.quickforge-command-summary')
  if (!node) throw new Error('anchor not rendered')
  return node
}

function popover(): HTMLElement | null {
  return document.querySelector('.quickforge-command-popover')
}

/** React 的 onPointerEnter/Leave 从冒泡的 pointerover/pointerout 派生，jsdom 不设 pointerType/relatedTarget。 */
function pointerEnter(node: Element) {
  const event = new Event('pointerover', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  Object.defineProperty(event, 'relatedTarget', { value: document.body })
  act(() => { node.dispatchEvent(event) })
}

function pointerLeave(node: Element) {
  const event = new Event('pointerout', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  Object.defineProperty(event, 'relatedTarget', { value: document.body })
  act(() => { node.dispatchEvent(event) })
}

describe('CommandSummary hover popover', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setup()
  })

  afterEach(() => {
    teardown()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows the full command in a portal after the hover delay, not before', () => {
    renderSummary({ meta: { cwd: 'D:\\quickforge', exitCode: 1, durationMs: 2300 } })
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS - 1) })
    expect(popover()).toBeNull()

    act(() => { vi.advanceTimersByTime(1) })
    const pop = popover()
    expect(pop).not.toBeNull()
    expect(document.body.contains(pop)).toBe(true)
    expect(container.contains(pop)).toBe(false)
    expect(pop!.querySelector('.quickforge-command-popover-body')!.textContent).toBe('git push origin main')
    expect(pop!.getAttribute('role')).toBe('tooltip')
    expect(anchor().getAttribute('aria-describedby')).toBe(pop!.id)
    expect(pop!.querySelector('.quickforge-command-popover-meta')!.textContent).toContain('commandPopoverExitCode:{"code":"1"}')
    expect(pop!.querySelector('.quickforge-command-popover-meta')!.textContent).toContain('2.3s')
  })

  it('keeps the popover open while the pointer moves from the row into it, then closes after the leave delay', () => {
    renderSummary()
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    expect(popover()).not.toBeNull()

    pointerLeave(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_HIDE_DELAY_MS - 1) })
    pointerEnter(popover()!)
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_HIDE_DELAY_MS + 50) })
    expect(popover()).not.toBeNull()

    pointerLeave(popover()!)
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_HIDE_DELAY_MS - 1) })
    expect(popover()).not.toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(popover()).toBeNull()
    expect(anchor().getAttribute('aria-describedby')).toBeNull()
  })

  it('closes on Escape and clears a pending show timer when the pointer leaves before the delay', () => {
    renderSummary()
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(100) })
    pointerLeave(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS + COMMAND_POPOVER_HIDE_DELAY_MS) })
    expect(popover()).toBeNull()

    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    expect(popover()).not.toBeNull()
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(popover()).toBeNull()
  })

  it('does not leave a ghost popover behind when the row unmounts while the show timer is pending', () => {
    renderSummary()
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(100) })
    act(() => root.unmount())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS + 10) })
    expect(popover()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes the portal and its listeners when unmounted while open', () => {
    renderSummary()
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    expect(popover()).not.toBeNull()
    act(() => root.unmount())
    expect(popover()).toBeNull()
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('marks the error variant and hides the log link without a complete log request', () => {
    renderSummary({ variant: 'error', meta: { exitCode: 1, log: { sessionId: 's1' } } })
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    expect(popover()!.getAttribute('data-variant')).toBe('error')
    expect(popover()!.querySelector('.quickforge-command-popover-link')).toBeNull()
  })

  it('renders the log link and dispatches the view-command-log event when both ids are present', () => {
    renderSummary({ meta: { log: { sessionId: 's1', outputFile: '/tmp/out.log', command: 'git push' } } })
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    const link = popover()!.querySelector<HTMLButtonElement>('.quickforge-command-popover-link')
    expect(link).not.toBeNull()
    const seen: unknown[] = []
    const handler = (event: Event) => { seen.push((event as CustomEvent).detail) }
    window.addEventListener('quickforge:view-command-log', handler)
    act(() => { link!.click() })
    window.removeEventListener('quickforge:view-command-log', handler)
    expect(seen).toEqual([{ sessionId: 's1', path: '/tmp/out.log', label: 'git push' }])
    expect(popover()).toBeNull()
  })

  it('falls back to a native title on touch devices and renders no portal', () => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: query.includes('hover: hover') ? false : true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    try {
      renderSummary()
      act(() => { vi.advanceTimersByTime(0) })
      pointerEnter(anchor())
      act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
      expect(popover()).toBeNull()
      expect(anchor().getAttribute('title')).toBe('git push origin main')
    } finally {
      window.matchMedia = original
    }
  })

  it('copies the full command and shows feedback without closing the popover', async () => {
    renderSummary()
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    const button = popover()!.querySelector<HTMLButtonElement>('.quickforge-command-popover-action')
    expect(button!.getAttribute('title')).toBe('copyCommand')
    await act(async () => { button!.click() })
    expect(clipboard.writeText).toHaveBeenCalledWith('git push origin main')
    expect(button!.getAttribute('data-copied')).toBe('true')
    expect(popover()).not.toBeNull()
  })

  it('does not render a popover when the body is empty', () => {
    renderSummary({ body: '' })
    pointerEnter(anchor())
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    expect(popover()).toBeNull()
  })

  it('also opens for keyboard users when the enclosing summary row receives focus', () => {
    teardown()
    container = document.createElement('details')
    const summary = document.createElement('summary')
    summary.tabIndex = 0
    container.appendChild(summary)
    document.body.appendChild(container)
    root = createRoot(summary)
    act(() => root.render(createElement(CommandSummary, { body: 'npm test', title: '运行命令' }, 'npm…')))
    act(() => { summary.dispatchEvent(new FocusEvent('focus')) })
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_SHOW_DELAY_MS) })
    expect(popover()).not.toBeNull()
    act(() => { summary.dispatchEvent(new FocusEvent('blur')) })
    act(() => { vi.advanceTimersByTime(COMMAND_POPOVER_HIDE_DELAY_MS) })
    expect(popover()).toBeNull()
  })
})
