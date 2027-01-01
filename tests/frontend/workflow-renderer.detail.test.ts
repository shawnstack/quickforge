import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { buildWorkflowRunView, workflowTimeline } from '../../src/lib/workflow-run-detail'
import { buildWorkflowRunPayload } from '../../src/lib/workflow-run-payload'
import { getLocalWorkspaceTools } from '../../src/lib/local-tools'
import { WorkflowRunDetailContent } from '../../src/components/workspace/WorkflowRunDetailContent'
import {
  parallelDetails,
  readWorkflowSource,
  runningDetails,
  serialDetails,
  workflowCss as css,
} from './helpers/workflow-renderer-test-helpers'

void getLocalWorkspaceTools

const detailSource = `${readWorkflowSource('components/workspace/WorkflowRunDetailContent.tsx')}\n${readWorkflowSource('components/workspace/WorkflowRunDetailSections.tsx')}`

applyAppLanguageFromSnapshot('en')

describe('workflow run detail content', () => {
  it('merges phases, steps and logs into one scrolling page without timeline charts', () => {
    expect(detailSource).not.toContain("'timeline' | 'phase' | 'log'")
    expect(detailSource).not.toContain('quickforge-workflow-detail-seg')
    expect(detailSource).not.toContain('role="tablist"')
    expect(detailSource).not.toContain('quickforge-workflow-detail-axis')
    expect(detailSource).not.toContain('quickforge-workflow-detail-bar')
    expect(detailSource).toContain('quickforge-workflow-detail-phases')
    expect(detailSource).toContain('quickforge-workflow-detail-phase-logs')
    expect(detailSource).toContain('workflowTimeline')
    expect(detailSource).toContain('workflowPhaseBlocks')
    expect(detailSource).toContain('workflowPhaseSpan')
    expect(detailSource).toContain('quickforge-workflow-detail-agent')
    expect(detailSource).not.toContain('renderSubagentRunSummary')
  })

  it('drives concurrency stats and phase durations from workflowTimeline without rendering a bar chart', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const timeline = workflowTimeline(view)
    expect(timeline.entries.length).toBe(view.agents.length + view.tools.length)
    expect(detailSource).not.toContain('TimelineAxis')
    expect(detailSource).not.toContain('StepTrack')
    expect(detailSource).not.toContain('toPercent')
    expect(detailSource).not.toContain('Math.max(0.6')
    expect(detailSource).not.toContain('quickforge-workflow-detail-grid-layer')
    expect(detailSource).not.toContain('quickforge-workflow-detail-now-chip')
    expect(detailSource).not.toContain('quickforge-workflow-detail-phase-track')
    expect(css).not.toContain('--wf-tl-')
    expect(css).not.toContain('quickforge-workflow-detail-bar')

    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-progress')
    expect(markup).toContain('2/5')
    expect(markup).toContain('quickforge-workflow-detail-phase-duration')
    expect(markup).toContain('1.2s')
  })

  it('puts every step of a phase under that phase, next to its own logs', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-scroll')
    expect(markup).toContain('quickforge-workflow-detail-phase-logs')
    expect(markup).not.toContain('quickforge-workflow-detail-axis')
    expect(markup.indexOf('Scan')).toBeLessThan(markup.indexOf('Fix'))
    expect(markup).not.toContain('scanning files')
    expect(markup).not.toContain('first attempt failed')
    expect(markup).toContain('quickforge-workflow-detail-logs-flag')
    expect(markup).toContain('1 error')
    expect(markup.indexOf('Write File')).toBeGreaterThan(markup.indexOf('Fix'))
    expect(markup).not.toContain('quickforge-workflow-detail-seg')
  })

  it('renders semantic phase index badges and pending notes without a time axis', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-phase-index" data-tone="done">01')
    expect(markup).toContain('quickforge-workflow-detail-phase-index" data-tone="running">02')
    expect(markup).not.toContain('quickforge-workflow-detail-axis')
    expect(markup).not.toContain('quickforge-workflow-detail-now-chip')
    expect(markup).not.toContain('quickforge-workflow-detail-phase-track')
    expect(detailSource).toContain('workflowDetailPending')

    const pending = buildWorkflowRunView({
      details: {
        workflow: true,
        runId: 'pending-1',
        status: 'running',
        phases: [{ title: 'Wait' }],
        agents: [{ id: 'a1', seq: 1, label: 'Wait', profile: 'general', phase: 'Wait', status: 'queued' }],
        tools: [],
        logs: [],
      },
    }, true)!
    const pendingMarkup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: pending.runId, view: pending, detailed: false }),
      }),
    )
    expect(pendingMarkup).toContain('quickforge-workflow-detail-phase-note')
    expect(pendingMarkup).toContain('Pending')
  })

  it('groups consecutive parallel agents under a lightweight left rail', () => {
    const view = buildWorkflowRunView({ details: parallelDetails }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: false }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-parallel')
    expect(markup).toContain('Parallel · 2')
    expect(markup).toContain('data-done="true"')
    expect(markup.match(/Parallel · 2/g)).toHaveLength(1)
  })

  it('leaves a tool-only group at the start of a phase flat', () => {
    const view = buildWorkflowRunView({
      details: {
        workflow: true,
        runId: 'tool-only',
        status: 'done',
        phases: [{ title: 'Setup' }],
        tools: [{ id: 't1', seq: 1, name: 'read_file', label: 'read a', phase: 'Setup', status: 'done', startedAt: 1, durationMs: 1, args: { path: 'a.ts' }, resultPreview: 'a' }],
        agents: [],
        logs: [],
      },
    }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: false }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-tools')
    expect(markup).not.toContain('quickforge-workflow-detail-tools" data-owned="true"')
    expect(css).toContain(".quickforge-workflow-detail-tools[data-owned='true']")
  })

  it('collapses all phase logs by default, including error logs', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).not.toContain('scanning files')
    expect(markup).not.toContain('first attempt failed')
    expect(markup).toContain('quickforge-workflow-detail-logs-flag')
    expect(detailSource).toContain('const [open, setOpen] = useState(false)')
    expect(detailSource).not.toContain('LOG_FOLD_LIMIT')

    const logs = Array.from({ length: 9 }, (_, index) => ({
      at: index + 1,
      phase: 'Only',
      message: `line ${index}`,
      level: 'info',
    }))
    const long = buildWorkflowRunView({ details: { ...serialDetails, status: 'done', logs } }, false)!
    const longMarkup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: long.runId, view: long, detailed: false }),
      }),
    )
    expect(longMarkup).toContain('Run log')
    expect(longMarkup).not.toContain('line 0')
    expect(longMarkup).not.toContain('Show all 9')
  })

  it('shows a single-line summary for folded run errors and keeps the full stack collapsed', () => {
    const longError = `Workflow failed at test step\n${'at step read_file '.repeat(12)}`
    const view = buildWorkflowRunView({ isError: true, details: { ...runningDetails, status: 'error', error: longError } }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-error-toggle')
    expect(markup).toContain('quickforge-workflow-detail-error-summary')
    expect(markup).toContain('Workflow failed at test step')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('Show error details')
    expect(markup).not.toContain('at step read_file')
    expect(markup).not.toContain('data-open="true"')
    expect(css).toContain('max-height: 40vh')
    expect(detailSource).toContain('jumpToFailure')
    expect(detailSource).toContain("details.querySelector('summary')")
  })

  it('renders overview failure jump, phase failed badge and agent inline error line', () => {
    const view = buildWorkflowRunView({
      details: {
        ...runningDetails,
        status: 'running',
        agents: runningDetails.agents.map((agent) => (
          agent.id === 'agent-2' ? { ...agent, status: 'error', error: 'Schema mismatch\ndetails' } : agent
        )),
      },
    }, true)!
    expect(view.error).toBe('')
    expect(view.failedAgentCount).toBe(1)
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-failure')
    expect(markup).toContain('1 failed step')
    expect(markup).toContain('Locate')
    expect(markup).toContain('quickforge-workflow-detail-phase-err')
    expect(markup).toContain('1 failed')
    expect(markup).toContain('quickforge-workflow-detail-agent-error')
    expect(markup).toContain('>Schema mismatch</div>')
  })

  it('keeps script and result sheets collapsed by default and orders result ahead of script with budget popover trigger', () => {
    const view = buildWorkflowRunView({
      details: { ...runningDetails, status: 'done', resultPreview: '{"ok":true}' },
    }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, script: 'return 1', detailed: true }),
      }),
    )
    expect(markup).not.toContain('id="quickforge-workflow-detail-script-sheet"')
    expect(markup).not.toContain('id="quickforge-workflow-detail-result-sheet"')
    expect(markup).toContain('aria-controls="quickforge-workflow-detail-result-sheet"')
    expect(markup).toContain('aria-controls="quickforge-workflow-detail-script-sheet"')
    expect(markup).toContain('quickforge-workflow-detail-ready-dot')
    expect(markup.indexOf('quickforge-workflow-detail-result-sheet')).toBeLessThan(
      markup.indexOf('quickforge-workflow-detail-script-sheet'),
    )
    expect(markup).toContain('quickforge-workflow-detail-budget-btn')

    const bareView = buildWorkflowRunView({
      details: { ...serialDetails, maxAgents: 0, maxTools: 0, concurrency: 0, maxRuntimeMs: 0 },
    }, false)!
    const noFooter = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: bareView.runId, view: bareView, detailed: true }),
      }),
    )
    expect(noFooter).not.toContain('quickforge-workflow-detail-sheet')
    expect(noFooter).not.toContain('quickforge-workflow-detail-foot')
  })

  it('reuses chat tool cards while rendering rich right-aligned agent metadata and running shimmer', () => {
    const view = buildWorkflowRunView({
      details: {
        ...runningDetails,
        agents: runningDetails.agents.map((agent) => (
          agent.id === 'agent-1' ? { ...agent, schemaValidated: true } : agent
        )),
      },
    }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-local-tool-shell')
    expect(markup).toContain('src/a.ts')
    expect(markup).toContain('quickforge-workflow-detail-agent')
    expect(markup).toContain('quickforge-workflow-detail-agent-right')
    expect(markup).toContain('quickforge-workflow-detail-agent-link')
    expect(markup).toContain('Scan src')
    expect(markup).toContain('JSON')
    expect(markup).toContain('3 tools')
    expect(markup).toContain('1.2s')
    expect(markup).toContain('quickforge-tool-running-sweep')
    expect(markup).not.toContain('quickforge-subagent-tool')
    expect(markup).not.toContain('quickforge-subagent-marquee')
    expect(markup).toContain('disabled')
    expect(detailSource).toContain('ToolMessage')
    expect(detailSource).toContain('OPEN_SUBAGENT_RUN_EVENT')
    expect(detailSource).toContain('resolveSubagentRunPayloadForOpen')
    expect(detailSource).toContain('subagentRunStore.get(`${workflowRunId || \'workflow\'}:agent:${agent.id}`)')
  })
})
