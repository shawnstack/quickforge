// @vitest-environment jsdom
import { act, createElement } from 'react'
import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN_SUBAGENT_RUN_EVENT, subagentRunStore } from '../../src/lib/subagent-run-detail'
import { WorkflowAgentRunEventPublisher } from '../../src/lib/workflow-agent-run-events'
import {
  OPEN_WORKFLOW_RUN_EVENT,
  activeWorkflowRunStore,
  buildWorkflowRunPayload,
  workflowRunStore,
} from '../../src/lib/workflow-run-payload'
import { buildWorkflowRunView } from '../../src/lib/workflow-run-detail'
import { WorkflowToolRenderer } from '../../src/lib/tool-renderers/workflow-tool-renderer'
import { WorkflowRunDetailContent } from '../../src/components/workspace/WorkflowRunDetailContent'

const details = {
  workflow: true,
  runId: 'wf',
  status: 'done',
  startedAt: 1_000,
  durationMs: 1_000,
  agentCount: 1,
  toolCount: 1,
  phases: [{ title: 'Phase' }],
  agents: [{
    id: 'agent-1', seq: 1, label: 'Agent one', profile: 'explore', phase: 'Phase',
    status: 'done', startedAt: 1_000, durationMs: 500, toolCalls: 1,
    promptPreview: 'do work', resultPreview: 'agent result',
    subagentRun: {
      messages: [
        { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'working' }, { type: 'toolCall', id: 'call-1', name: 'read_file', arguments: { path: 'a.ts' } }] },
        { role: 'toolResult', timestamp: 2, toolCallId: 'call-1', toolName: 'read_file', content: [{ type: 'text', text: 'file body' }] },
      ],
      tools: [{ name: 'read_file', label: 'Read file' }],
      allowedTools: ['read_file'],
      pendingToolCalls: [],
      toolCalls: 1,
      durationMs: 500,
    },
  }],
  tools: [{
    id: 'tool-1', seq: 2, name: 'read_file', label: 'read file', phase: 'Phase',
    status: 'done', startedAt: 1_200, durationMs: 100, args: { path: 'a.ts' }, resultPreview: 'file content',
  }],
  logs: [],
  resultPreview: '{"ok":true}',
}

describe('workflow card interaction', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    workflowRunStore.clear()
    activeWorkflowRunStore.set(undefined)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    workflowRunStore.clear()
    activeWorkflowRunStore.set(undefined)
    subagentRunStore.clear()
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
  })

  function renderWorkflow(workflowDetails: typeof details, streaming = false) {
    const rendered = new WorkflowToolRenderer().render({ script: 'return 1' }, { details: workflowDetails } as never, streaming)
    act(() => root.render(rendered.content as ReactNode))
  }

  it('renders a single-line entry with no inline expansion', () => {
    renderWorkflow(details)
    const card = container.querySelector<HTMLButtonElement>('.quickforge-workflow-card')
    expect(card).toBeTruthy()
    expect(card?.tagName).toBe('BUTTON')
    expect(card?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('.quickforge-workflow-phase')).toBeNull()
    expect(container.querySelector('.quickforge-workflow-tool-zone')).toBeNull()
    expect(container.querySelector('.quickforge-workflow-agent')).toBeNull()
    expect(container.querySelector('.quickforge-workflow-result-section')).toBeNull()
    expect(container.querySelectorAll('.quickforge-workflow-tick')).toHaveLength(0)
    expect(container.querySelector('.quickforge-workflow-affordance')).toBeNull()
  })

  it('publishes the run to the store and dispatches the open event on click', () => {
    renderWorkflow(details)
    const opened: CustomEvent[] = []
    const listener = (event: Event) => opened.push(event as CustomEvent)
    window.addEventListener(OPEN_WORKFLOW_RUN_EVENT, listener)

    const card = container.querySelector<HTMLButtonElement>('.quickforge-workflow-card')!
    act(() => card.click())

    expect(opened).toHaveLength(1)
    const detail = opened[0].detail as { runId: string; payload: { runId: string; view: { status: string }; script: string } }
    expect(detail.runId).toBe('wf')
    expect(detail.payload.runId).toBe('wf')
    expect(detail.payload.view.status).toBe('done')
    expect(detail.payload.script).toBe('return 1')
    expect(workflowRunStore.get('wf')?.runId).toBe('wf')
    window.removeEventListener(OPEN_WORKFLOW_RUN_EVENT, listener)
  })

  it('renders without a script when the args omit it', () => {
    const rendered = new WorkflowToolRenderer().render(undefined, { details } as never, false)
    act(() => root.render(rendered.content as ReactNode))
    expect(workflowRunStore.get('wf')?.script).toBe('')
  })

  it('reflects the opened state from activeWorkflowRunStore', () => {
    renderWorkflow(details)
    const card = container.querySelector<HTMLButtonElement>('.quickforge-workflow-card')!
    expect(card.dataset.open).toBe('false')
    expect(card.textContent).not.toContain('View details')
    expect(card.getAttribute('aria-label')).toContain('View details')

    act(() => activeWorkflowRunStore.set('wf'))
    expect(card.dataset.open).toBe('true')
    expect(card.getAttribute('aria-expanded')).toBe('true')
    expect(card.getAttribute('aria-label')).toContain('Opened')

    act(() => activeWorkflowRunStore.set(undefined))
    expect(card.dataset.open).toBe('false')
  })

  it('re-publishes a newer live snapshot only when it is fresher', () => {
    renderWorkflow({ ...details, status: 'running', durationMs: 200 })
    const first = workflowRunStore.get('wf')
    expect(first?.view.status).toBe('running')

    renderWorkflow(details)
    expect(workflowRunStore.get('wf')?.view.status).toBe('done')

    renderWorkflow({ ...details, status: 'running', durationMs: 999 })
    expect(workflowRunStore.get('wf')?.view.status).toBe('done')
  })
})

describe('workflow agent details from the panel', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    subagentRunStore.clear()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    subagentRunStore.clear()
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
  })

  it('keeps the newest live agent snapshot available for the panel drill-down', () => {
    const publisher = new WorkflowAgentRunEventPublisher({
      store: subagentRunStore,
      t: (key) => key,
      getToolDisplayMode: () => 'concise',
    })
    publisher.handleToolStart({ toolCallId: 'wf', toolName: 'run_workflow', partialResult: { content: [], details } })
    expect(subagentRunStore.get('wf:agent:agent-1')?.traceMessages).toHaveLength(2)

    publisher.handleToolUpdate({
      toolCallId: 'wf',
      partialResult: {
        content: [],
        details: {
          ...details,
          agents: [{
            ...details.agents[0],
            subagentRun: {
              ...details.agents[0].subagentRun,
              messages: [
                ...details.agents[0].subagentRun!.messages,
                { role: 'assistant', timestamp: 3, content: [{ type: 'text', text: 'still working' }] },
              ],
            },
          }],
        },
      },
    })
    expect(subagentRunStore.get('wf:agent:agent-1')?.traceMessages).toHaveLength(3)
    publisher.dispose()
  })

  it('publishes queued agents as pending agent runs', () => {
    const publisher = new WorkflowAgentRunEventPublisher({
      store: subagentRunStore,
      t: (key) => key,
      getToolDisplayMode: () => 'concise',
    })
    publisher.handleToolUpdate({
      toolCallId: 'wf',
      partialResult: {
        content: [],
        details: {
          ...details,
          agents: [{ ...details.agents[0], status: 'queued', subagentRun: undefined }],
        },
      },
    })
    expect(subagentRunStore.get('wf:agent:agent-1')?.status).toBe('running')
    publisher.dispose()
  })

  it('does not use the subagent open event for the workflow card', () => {
    const rendered = new WorkflowToolRenderer().render({ script: 'return 1' }, { details } as never, false)
    act(() => root.render(rendered.content as ReactNode))
    const opened: Event[] = []
    const listener = (event: Event) => opened.push(event)
    window.addEventListener(OPEN_SUBAGENT_RUN_EVENT, listener)
    act(() => container.querySelector<HTMLButtonElement>('.quickforge-workflow-card')!.click())
    expect(opened).toHaveLength(0)
    window.removeEventListener(OPEN_SUBAGENT_RUN_EVENT, listener)
  })
})

describe('workflow detail agent entry', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    subagentRunStore.clear()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    subagentRunStore.clear()
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
  })

  function renderDetail(
    agentStatus: 'done' | 'queued' | 'error',
    script = '',
    overrides: Record<string, unknown> = {},
  ) {
    const detail = {
      ...details,
      maxAgents: 24,
      maxTools: 64,
      concurrency: 4,
      maxRuntimeMs: 3_600_000,
      agents: [{
        ...details.agents[0],
        status: agentStatus,
        error: agentStatus === 'error' ? 'Schema check failed\nat line 10' : '',
        subagentRun: agentStatus === 'queued' ? undefined : details.agents[0].subagentRun,
      }],
      ...overrides,
    }
    const view = buildWorkflowRunView({ details: detail }, false)
    if (!view) throw new Error('expected workflow view')
    const payload = buildWorkflowRunPayload({ runId: view.runId, view, script, detailed: true })
    act(() => {
      root.render(createElement(WorkflowRunDetailContent, { payload }))
    })
    return view
  }

  it('opens the corresponding subagent run without rendering its process inline', () => {
    renderDetail('done')
    const agent = container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-agent')
    expect(agent).toBeTruthy()
    expect(agent?.disabled).toBe(false)
    expect(container.querySelector('.quickforge-subagent-tool')).toBeNull()
    expect(container.querySelector('.quickforge-subagent-marquee')).toBeNull()

    const opened: CustomEvent[] = []
    const listener = (event: Event) => opened.push(event as CustomEvent)
    window.addEventListener(OPEN_SUBAGENT_RUN_EVENT, listener)
    act(() => agent!.click())

    expect(opened).toHaveLength(1)
    const detail = opened[0].detail as { runId: string; payload?: { runId: string } }
    expect(detail.runId).toBe('wf:agent:agent-1')
    expect(detail.payload?.runId).toBe('wf:agent:agent-1')
    expect(subagentRunStore.get('wf:agent:agent-1')?.runId).toBe('wf:agent:agent-1')
    window.removeEventListener(OPEN_SUBAGENT_RUN_EVENT, listener)
  })

  it('keeps queued agents disabled and does not open the run', () => {
    renderDetail('queued')
    const agent = container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-agent')
    expect(agent).toBeTruthy()
    expect(agent?.disabled).toBe(true)

    const opened: Event[] = []
    const listener = (event: Event) => opened.push(event)
    window.addEventListener(OPEN_SUBAGENT_RUN_EVENT, listener)
    act(() => agent!.click())
    expect(opened).toHaveLength(0)
    window.removeEventListener(OPEN_SUBAGENT_RUN_EVENT, listener)
  })

  it('keeps script and result sheets collapsed by default, toggles between them, copies and closes cleanly', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    renderDetail('done', 'return 1')
    const scriptToggle = container.querySelector<HTMLButtonElement>('[aria-controls="quickforge-workflow-detail-script-sheet"]')
    const resultToggle = container.querySelector<HTMLButtonElement>('[aria-controls="quickforge-workflow-detail-result-sheet"]')
    expect(scriptToggle?.getAttribute('aria-expanded')).toBe('false')
    expect(resultToggle?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('#quickforge-workflow-detail-script-sheet')).toBeNull()
    expect(container.querySelector('#quickforge-workflow-detail-result-sheet')).toBeNull()

    act(() => resultToggle!.click())
    expect(resultToggle?.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('#quickforge-workflow-detail-result-sheet')?.textContent).toContain('{"ok":true}')

    act(() => scriptToggle!.click())
    expect(resultToggle?.getAttribute('aria-expanded')).toBe('false')
    expect(scriptToggle?.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('#quickforge-workflow-detail-script-sheet')?.textContent).toContain('return 1')

    const copyBtn = container.querySelectorAll<HTMLButtonElement>('.quickforge-workflow-detail-sheet-icon-btn')[0]
    act(() => copyBtn.click())
    expect(writeText).toHaveBeenCalledWith('return 1')

    const closeBtn = container.querySelectorAll<HTMLButtonElement>('.quickforge-workflow-detail-sheet-icon-btn')[1]
    act(() => closeBtn.click())
    expect(scriptToggle?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('#quickforge-workflow-detail-script-sheet')).toBeNull()
  })

  it('toggles all phases from the overview fold button and expands collapsed failed phases on locate', () => {
    vi.useFakeTimers()
    try {
      renderDetail('error', 'return 1', {
        status: 'error',
        error: 'Top level failure\nstack line 2',
      })

      const foldBtn = container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-fold-btn')!
      const phaseSection = container.querySelector<HTMLElement>('.quickforge-workflow-detail-phase')!
      expect(phaseSection.dataset.collapsed).toBeUndefined()

      act(() => foldBtn.click())
      expect(phaseSection.dataset.collapsed).toBe('true')

      // Expand error banner stack
      const errorToggle = container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-error-toggle')!
      expect(errorToggle.textContent).toContain('Top level failure')
      expect(container.querySelector('.quickforge-workflow-detail-error-text')).toBeNull()
      act(() => errorToggle.click())
      expect(container.querySelector('.quickforge-workflow-detail-error-text')?.textContent).toContain('stack line 2')

      // Locate failed step should auto-expand the collapsed phase and flash the failed step
      const locateBtn = container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-error-jump')!
      act(() => {
        locateBtn.click()
        vi.advanceTimersByTime(10)
      })
      expect(phaseSection.dataset.collapsed).toBeUndefined()
      const failedStep = container.querySelector<HTMLElement>('.quickforge-workflow-detail-step[data-tone="error"]')!
      expect(failedStep.classList.contains('is-flash')).toBe(true)

      act(() => vi.advanceTimersByTime(1800))
      expect(failedStep.classList.contains('is-flash')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the budget popover and closes it on Escape or outside pointerdown', () => {
    renderDetail('done', 'return 1')
    const budgetBtn = container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-budget-btn')!
    expect(container.querySelector('.quickforge-workflow-detail-budget-pop')).toBeNull()

    act(() => budgetBtn.click())
    const pop = container.querySelector('.quickforge-workflow-detail-budget-pop')
    expect(pop).toBeTruthy()
    expect(pop?.textContent).toContain('1 / 24')
    expect(pop?.textContent).toContain('1 / 64')

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('.quickforge-workflow-detail-budget-pop')).toBeNull()

    act(() => budgetBtn.click())
    expect(container.querySelector('.quickforge-workflow-detail-budget-pop')).toBeTruthy()
    act(() => {
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(container.querySelector('.quickforge-workflow-detail-budget-pop')).toBeNull()
  })

  it('resets sheet, collapsed phases and budget state when switching to a different runId', () => {
    renderDetail('done', 'return 1', { runId: 'wf-1' })
    act(() => {
      container.querySelector<HTMLButtonElement>('[aria-controls="quickforge-workflow-detail-script-sheet"]')!.click()
      container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-fold-btn')!.click()
      container.querySelector<HTMLButtonElement>('.quickforge-workflow-detail-budget-btn')!.click()
    })
    expect(container.querySelector('#quickforge-workflow-detail-script-sheet')).toBeTruthy()
    expect(container.querySelector<HTMLElement>('.quickforge-workflow-detail-phase')?.dataset.collapsed).toBe('true')
    expect(container.querySelector('.quickforge-workflow-detail-budget-pop')).toBeTruthy()

    renderDetail('done', 'return 2', { runId: 'wf-2' })
    expect(container.querySelector('#quickforge-workflow-detail-script-sheet')).toBeNull()
    expect(container.querySelector<HTMLElement>('.quickforge-workflow-detail-phase')?.dataset.collapsed).toBeUndefined()
    expect(container.querySelector('.quickforge-workflow-detail-budget-pop')).toBeNull()
  })
})

void vi
