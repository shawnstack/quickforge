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
    expect(trigger.querySelector('.quickforge-background-command-badge')!.textContent).toBe('1')
    expect(trigger.querySelector('.quickforge-background-command-icon')!.innerHTML).toContain('<svg')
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
    expect(bgTrigger.querySelector('.quickforge-background-command-badge')!.textContent).toBe('1')
    expect(bgTrigger.querySelector('.quickforge-background-command-icon')!.innerHTML).toContain('<svg')

    subagentTrigger.onpointerdown!(new FakeEvent())
    const menu = dom.body.querySelector('.quickforge-subagent-running-menu')!
    expect(menu.querySelector('.quickforge-subagent-running-menu-title')!.textContent).toBe('Running subagents · 1')
    expect(menu.querySelectorAll('.quickforge-subagent-running-item')).toHaveLength(1)
    expect(menu.querySelector('.quickforge-background-command-item')).toBeNull()
  })

  it('reuses background command trigger children and avoids moving the node when count is unchanged', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const { setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
    const command = {
      taskId: 'task-1',
      sessionId: 'session-1',
      toolCallId: 'tool-1',
      command: 'npm test',
      description: 'tests',
      startedAt: Date.now(),
    }
    const options = {
      panel: dom.panel as unknown as HTMLElement,
      leftControls: dom.leftControls as unknown as HTMLElement,
      enabled: true,
      getPendingToolCalls: () => [],
      getBackgroundCommands: () => [command],
      sessionId: 'session-1',
      dismissComposerMenus: vi.fn(),
      store: new SubagentRunStore(),
    }

    setupSubagentRunningIndicator(options)
    const triggerBefore = dom.panel.querySelector('.quickforge-background-command-trigger')!
    const iconBefore = triggerBefore.querySelector('.quickforge-background-command-icon')
    const badgeBefore = triggerBefore.querySelector('.quickforge-background-command-badge')
    expect(iconBefore).not.toBeNull()
    expect(badgeBefore).not.toBeNull()
    expect(badgeBefore?.textContent).toBe('1')

    const appendSpy = vi.spyOn(dom.leftControls, 'append')
    const insertBeforeSpy = vi.spyOn(dom.leftControls, 'insertBefore')

    setupSubagentRunningIndicator(options)

    const triggerAfter = dom.panel.querySelector('.quickforge-background-command-trigger')!
    expect(triggerAfter).toBe(triggerBefore)
    expect(triggerAfter.querySelector('.quickforge-background-command-icon')).toBe(iconBefore)
    expect(triggerAfter.querySelector('.quickforge-background-command-badge')).toBe(badgeBefore)
    expect(appendSpy).not.toHaveBeenCalled()
    expect(insertBeforeSpy).not.toHaveBeenCalled()
  })

  it('removes the background command trigger in removeSubagentRunningIndicator', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const { removeSubagentRunningIndicator, setupSubagentRunningIndicator } = await loadSubagentIndicatorModule()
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
      getPendingToolCalls: () => [],
      getBackgroundCommands: () => [command],
      sessionId: 'session-1',
      dismissComposerMenus: vi.fn(),
      store: new SubagentRunStore(),
    })
    expect(dom.panel.querySelector('.quickforge-background-command-trigger')).not.toBeNull()

    removeSubagentRunningIndicator(dom.panel as unknown as HTMLElement)

    expect(dom.panel.querySelector('.quickforge-background-command-trigger')).toBeNull()
  })
})
