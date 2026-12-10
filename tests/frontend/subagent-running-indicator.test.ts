import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubagentRunPayload } from '../../src/lib/subagent-run-detail'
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

describe('getRunningSubagentRuns', () => {
  it('only returns running snapshots referenced by the current session pending ids', async () => {
    const { getRunningSubagentRuns } = await loadSubagentIndicatorModule()
    const store = new SubagentRunStore()
    store.publish(payload('current-running', 'running'))
    store.publish(payload('current-done', 'done'))
    store.publish(payload('other-session', 'running'))

    expect(getRunningSubagentRuns(['current-done', 'current-running', 'missing'], store).map((run) => run.runId))
      .toEqual(['current-running'])
  })

  it('lists running workflow agents while their run_workflow call is pending', async () => {
    const { getRunningSubagentRuns } = await loadSubagentIndicatorModule()
    const store = new SubagentRunStore()
    store.publish(payload('direct-1', 'running'))
    store.publish(payload('workflow-1:agent:agent-1', 'running'))
    store.publish(payload('workflow-1:agent:agent-2', 'done'))
    store.publish(payload('workflow-1:agent:agent-3', 'running'))
    store.publish(payload('other-workflow:agent:agent-1', 'running'))

    expect(getRunningSubagentRuns(['direct-1', 'workflow-1'], store).map((run) => run.runId))
      .toEqual(['direct-1', 'workflow-1:agent:agent-1', 'workflow-1:agent:agent-3'])
    expect(getRunningSubagentRuns([], store)).toEqual([])
  })
})

describe('subagent running Composer indicator', () => {
  it('renders nothing for zero running items', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()

    setupSubagentRunningIndicator({
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => [],
      dismissComposerMenus: vi.fn(),
      store: new SubagentRunStore(),
    })

    expect(dom.panel.querySelector('.quickforge-subagent-running-trigger')).toBeNull()
  })

  it('renders multiple runs after access and before plan', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    store.publish(payload('run-1', 'running'))
    store.publish(payload('run-2', 'running'))
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()

    setupSubagentRunningIndicator({
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => new Set(['run-1', 'run-2']),
      dismissComposerMenus: vi.fn(),
      store,
    })

    const trigger = dom.panel.querySelector('.quickforge-subagent-running-trigger')!
    expect(dom.leftControls.children).toEqual([dom.access, trigger, dom.plan])
    expect(trigger.querySelector('.quickforge-subagent-running-badge')!.textContent).toBe('2')
    expect(trigger.querySelector('.quickforge-subagent-running-icon')!.innerHTML).toContain('<svg')

    const icon = trigger.querySelector('.quickforge-subagent-running-icon')
    setupSubagentRunningIndicator({
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => new Set(['run-1']),
      dismissComposerMenus: vi.fn(),
      store,
    })
    expect(trigger.querySelector('.quickforge-subagent-running-icon')).toBe(icon)
    expect(trigger.querySelector('.quickforge-subagent-running-badge')!.textContent).toBe('1')
  })

  it('opens the body-level menu and dispatches the latest payload on item click', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    const initial = payload('run-1', 'running', { label: 'Explore old' })
    store.publish(initial)
    const dismissComposerMenus = vi.fn()
    const { OPEN_SUBAGENT_RUN_EVENT } = await import('../../src/lib/subagent-run-detail')
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    let opened: { payload: SubagentRunPayload } | undefined
    dom.windowObject.addEventListener(OPEN_SUBAGENT_RUN_EVENT, (event) => {
      opened = event.detail as { payload: SubagentRunPayload }
    })

    setupSubagentRunningIndicator({
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => ['run-1'],
      dismissComposerMenus,
      store,
    })
    const trigger = dom.panel.querySelector('.quickforge-subagent-running-trigger')!
    trigger.onpointerdown!(new FakeEvent(trigger))

    expect(dismissComposerMenus).toHaveBeenCalledOnce()
    const menu = dom.body.querySelector('.quickforge-subagent-running-menu')!
    expect(menu.parentElement).toBe(dom.body)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    const latest = payload('run-1', 'running', { label: 'Explore latest', fingerprint: 'latest' })
    store.publish(latest)
    menu.querySelector('.quickforge-subagent-running-item')!.onclick!(new FakeEvent())

    expect(opened?.payload).toBe(latest)
    expect(dom.body.querySelector('.quickforge-subagent-running-menu')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})
