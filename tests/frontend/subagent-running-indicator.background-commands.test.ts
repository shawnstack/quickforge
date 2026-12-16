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

describe('subagent running indicator background commands', () => {
  it('opens the right-side background task panel instead of a popup', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const { OPEN_BACKGROUND_TASKS_EVENT } = await import('../../src/lib/background-tasks-open')
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    const command = {
      taskId: 'task-1',
      sessionId: 'session-1',
      toolCallId: 'tool-1',
      command: 'npm test',
      description: 'tests',
      startedAt: Date.now(),
    }
    let commands = [command]
    const dismissComposerMenus = vi.fn()
    const options = {
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => [],
      getBackgroundCommands: () => commands,
      sessionId: 'session-1',
      dismissComposerMenus,
      store: new SubagentRunStore(),
    }
    const opened: unknown[] = []
    dom.windowObject.addEventListener(OPEN_BACKGROUND_TASKS_EVENT, (event) => {
      opened.push(event.detail)
    })

    setupSubagentRunningIndicator(options)
    const trigger = dom.panel.querySelector('.quickforge-background-command-trigger')!
    expect(trigger.innerHTML).toContain('<span class="quickforge-background-command-badge" aria-hidden="true">1</span>')
    expect(trigger.getAttribute('aria-label')).toBe('1 background commands running')
    expect((trigger as unknown as { title?: string }).title).toBe('1 background commands running')
    expect(trigger.getAttribute('aria-haspopup')).toBeNull()

    trigger.onclick!(new FakeEvent())
    expect(opened).toEqual([{ sessionId: 'session-1' }])
    expect(dismissComposerMenus).toHaveBeenCalledOnce()
    expect(dom.body.querySelector('.quickforge-background-command-menu')).toBeNull()

    commands = []
    setupSubagentRunningIndicator(options)
    expect(dom.panel.querySelector('.quickforge-background-command-trigger')).toBeNull()
  })

  it('keeps the running Subagent menu free of background commands and counts only subagents', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const store = new SubagentRunStore()
    store.publish(payload('run-1', 'running'))
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    const command = {
      taskId: 'task-1',
      sessionId: 'session-1',
      toolCallId: 'tool-1',
      command: 'npm test',
      description: 'tests',
      startedAt: Date.now(),
    }

    setupSubagentRunningIndicator({
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => ['run-1'],
      getBackgroundCommands: () => [command],
      sessionId: 'session-1',
      dismissComposerMenus: vi.fn(),
      store,
    })

    const subagentTrigger = dom.panel.querySelector('.quickforge-subagent-running-trigger')!
    expect(subagentTrigger.querySelector('.quickforge-subagent-running-badge')!.textContent).toBe('1')
    const bgTrigger = dom.panel.querySelector('.quickforge-background-command-trigger')!
    expect(bgTrigger.innerHTML).toContain('<span class="quickforge-background-command-badge" aria-hidden="true">1</span>')

    subagentTrigger.onpointerdown!(new FakeEvent())
    const menu = dom.body.querySelector('.quickforge-subagent-running-menu')!
    expect(menu.querySelector('.quickforge-subagent-running-menu-title')!.textContent).toBe('Running subagents · 1')
    expect(menu.querySelectorAll('.quickforge-subagent-running-item')).toHaveLength(1)
    expect(menu.querySelector('.quickforge-background-command-item')).toBeNull()
  })
})
