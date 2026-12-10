import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SubagentRunStore } from '../../src/lib/subagent-run-detail'
import {
  buildDom,
  FakeCustomEvent,
  FakeEvent,
  loadSubagentIndicatorModule,
  payload,
} from './helpers/subagent-running-indicator-test-helpers'

vi.mock('@/lib/i18n', async () => ({
  t: (await import('./helpers/subagent-running-indicator-test-helpers')).translateSubagentIndicator,
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('CustomEvent', FakeCustomEvent)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('subagent running indicator menu lifecycle', () => {
  it('removes a terminal run and closes the menu when no running items remain', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    store.publish(payload('run-1', 'running'))
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    const options = {
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => ['run-1'],
      dismissComposerMenus: vi.fn(),
      store,
    }

    setupSubagentRunningIndicator(options)
    dom.panel.querySelector('.quickforge-subagent-running-trigger')!.onpointerdown!(new FakeEvent())
    expect(dom.body.querySelector('.quickforge-subagent-running-menu')).not.toBeNull()

    store.publish(payload('run-1', 'done', { fingerprint: 'terminal' }))
    setupSubagentRunningIndicator(options)

    expect(dom.panel.querySelector('.quickforge-subagent-running-trigger')).toBeNull()
    expect(dom.body.querySelector('.quickforge-subagent-running-menu')).toBeNull()
  })

  it('keeps menu item element identity across repeated decorate cycles', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    store.publish(payload('run-1', 'running'))
    store.publish(payload('run-2', 'running'))
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    const pendingToolCalls = () => ['run-1', 'run-2']
    const options = {
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: pendingToolCalls,
      dismissComposerMenus: vi.fn(),
      store,
    }

    setupSubagentRunningIndicator(options)
    dom.panel.querySelector('.quickforge-subagent-running-trigger')!.onpointerdown!(new FakeEvent())
    const menu = dom.body.querySelector('.quickforge-subagent-running-menu')!
    const heading = menu.querySelector('.quickforge-subagent-running-menu-title')!
    const item1 = menu.querySelectorAll('.quickforge-subagent-running-item')[0]!
    const item1Label = item1.querySelector('.quickforge-subagent-running-item-label')!

    setupSubagentRunningIndicator(options)
    expect(dom.body.querySelector('.quickforge-subagent-running-menu')).toBe(menu)
    expect(menu.querySelector('.quickforge-subagent-running-menu-title')).toBe(heading)
    expect(menu.querySelectorAll('.quickforge-subagent-running-item')[0]).toBe(item1)
    expect(item1.querySelector('.quickforge-subagent-running-item-label')).toBe(item1Label)

    store.publish(payload('run-1', 'running', { task: 'Updated task', fingerprint: 'updated' }))
    setupSubagentRunningIndicator(options)
    const menuAfter = dom.body.querySelector('.quickforge-subagent-running-menu')!
    expect(menuAfter).toBe(menu)
    const itemAfter = menuAfter.querySelectorAll('.quickforge-subagent-running-item')[0]!
    expect(itemAfter).toBe(item1)
    expect(item1.querySelector('.quickforge-subagent-running-task')).toBeNull()
    expect(item1.getAttribute('aria-label')).toContain('Updated task')
  })

  it('removes disappeared runs and appends new runs in pending order', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    store.publish(payload('run-1', 'running'))
    store.publish(payload('run-2', 'running'))
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    let pendingToolCalls = () => ['run-1', 'run-2']
    const options = {
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => pendingToolCalls(),
      dismissComposerMenus: vi.fn(),
      store,
    }

    setupSubagentRunningIndicator(options)
    dom.panel.querySelector('.quickforge-subagent-running-trigger')!.onpointerdown!(new FakeEvent())
    const menu = dom.body.querySelector('.quickforge-subagent-running-menu')!
    const item2 = menu.querySelectorAll('.quickforge-subagent-running-item')[1]!

    store.publish(payload('run-1', 'done', { fingerprint: 'terminal' }))
    store.publish(payload('run-3', 'running'))
    pendingToolCalls = () => ['run-3', 'run-2']
    setupSubagentRunningIndicator(options)

    const items = menu.querySelectorAll('.quickforge-subagent-running-item')
    expect(items.map((item) => item.dataset.runId)).toEqual(['run-3', 'run-2'])
    expect(items[1]).toBe(item2)
    expect(menu.querySelectorAll('[data-run-id="run-1"]')).toEqual([])
  })

  it('keeps the open menu and rebinds the owner trigger when the trigger element is recreated', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    store.publish(payload('run-1', 'running'))
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    const options = {
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => ['run-1'],
      dismissComposerMenus: vi.fn(),
      store,
    }

    setupSubagentRunningIndicator(options)
    const oldTrigger = dom.panel.querySelector('.quickforge-subagent-running-trigger')!
    oldTrigger.onpointerdown!(new FakeEvent())
    const menu = dom.body.querySelector('.quickforge-subagent-running-menu')! as unknown as {
      __quickforgeOwnerTrigger?: unknown
    }
    expect(menu.parentElement).toBe(dom.body)

    oldTrigger.remove()
    setupSubagentRunningIndicator(options)

    const newTrigger = dom.panel.querySelector('.quickforge-subagent-running-trigger')!
    expect(newTrigger).not.toBe(oldTrigger)
    expect(dom.body.querySelector('.quickforge-subagent-running-menu')!.parentElement).toBe(dom.body)
    expect(menu.__quickforgeOwnerTrigger).toBe(newTrigger)
    expect(newTrigger.getAttribute('aria-expanded')).toBe('true')
  })
})
