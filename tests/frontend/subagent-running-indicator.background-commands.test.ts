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

  it('stops a background command from the running Subagent menu', async () => {
    const dom = buildDom()
    vi.stubGlobal('document', dom.document)
    vi.stubGlobal('window', dom.windowObject)
    const fetchMock = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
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

    dom.panel.querySelector('.quickforge-subagent-running-trigger')!.onpointerdown!(new FakeEvent())
    const item = dom.body.querySelector('.quickforge-subagent-running-menu')!.querySelector('.quickforge-background-command-item')!
    expect(item.querySelector('.quickforge-subagent-running-task')!.textContent).toBe('npm test')
    const stop = item.querySelector('.quickforge-background-command-stop')!
    stop.onclick!(new FakeEvent())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    expect(fetchMock).toHaveBeenCalledWith('/api/agents/session-1/abort-tool', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ toolCallId: 'tool-1' }),
    }))
    expect(stop.disabled).toBe(true)
  })
})
