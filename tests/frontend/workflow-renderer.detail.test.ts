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

const detailSource = readWorkflowSource('components/workspace/WorkflowRunDetailContent.tsx')

applyAppLanguageFromSnapshot('en')

describe('workflow run detail content', () => {
  it('merges phases, steps and logs into one scrolling page', () => {
    expect(detailSource).not.toContain("'timeline' | 'phase' | 'log'")
    expect(detailSource).not.toContain('quickforge-workflow-detail-seg')
    expect(detailSource).not.toContain('role="tablist"')
    expect(detailSource).not.toContain('quickforge-workflow-detail-axis')
    expect(detailSource).not.toContain('quickforge-workflow-detail-bar')
    expect(detailSource).toContain('quickforge-workflow-detail-phases')
    expect(detailSource).toContain('quickforge-workflow-detail-phase-logs')
    expect(detailSource).toContain('workflowTimeline')
    expect(detailSource).toContain('workflowPhaseSteps')
    expect(detailSource).toContain('quickforge-workflow-detail-agent')
    expect(detailSource).not.toContain('renderSubagentRunSummary')
  })

  it('drives concurrency stats from workflowTimeline without rendering a bar chart', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const timeline = workflowTimeline(view)
    expect(timeline.entries.length).toBe(view.agents.length + view.tools.length)
    expect(detailSource).not.toContain('TimelineAxis')
    expect(detailSource).not.toContain('StepTrack')
    expect(detailSource).not.toContain('toPercent')
    expect(detailSource).not.toContain('Math.max(0.6')
    expect(detailSource).not.toContain('workflowPhaseSpan')
    expect(detailSource).not.toContain('quickforge-workflow-detail-grid-layer')
    expect(detailSource).not.toContain('quickforge-workflow-detail-now-chip')
    expect(detailSource).not.toContain('quickforge-workflow-detail-phase-track')
    expect(css).not.toContain('--wf-tl-')
    expect(css).not.toContain('quickforge-workflow-detail-bar')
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
    expect(markup.indexOf('Write File')).toBeGreaterThan(markup.indexOf('Fix'))
    expect(markup).not.toContain('quickforge-workflow-detail-seg')
  })

  it('renders phase status dots and pending notes without a time axis', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-phase-dot" data-tone="done"')
    expect(markup).toContain('quickforge-workflow-detail-phase-dot" data-tone="running"')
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

  it('renders a single parallel ×N tag on the group start without brackets', () => {
    const view = buildWorkflowRunView({ details: parallelDetails }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: false }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-parallel-tag')
    expect(markup.match(/parallel ×2/g)).toHaveLength(1)
    expect(markup).not.toContain('quickforge-workflow-detail-parallel-group')
    expect(markup).not.toContain('is-parallel')
    expect(detailSource).not.toContain("t('workflowDetailParallelBadge')")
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
    expect(detailSource).toContain('const hasError = logs.some((log) => log.level === \'error\')')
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

  it('renders the locate-failure jump and moves the budget into the script sheet', () => {
    const view = buildWorkflowRunView({ isError: true, details: { ...runningDetails, status: 'error', error: 'boom' } }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-error-toggle')
    expect(markup).not.toContain('Locate failed step')
    expect(detailSource).toContain('quickforge-workflow-detail-error-jump')
    expect(detailSource).toContain('jumpToFailure')
    expect(detailSource).toContain("details.querySelector('summary')")
    expect(detailSource).not.toContain("t('workflowDetailBudget')")
    expect(detailSource).toContain('workflowDetailBudgetLine')
    expect(detailSource).toContain('quickforge-workflow-detail-sheet-meta')
    expect(detailSource).toContain('timeline.peakConcurrency > 1 || timeline.savedMs > 0')
  })

  it('folds the run error to an icon and keeps error-level logs folded', () => {
    const longError = `Workflow failed\n${'at step read_file '.repeat(12)}`
    const view = buildWorkflowRunView({ isError: true, details: { ...runningDetails, status: 'error', error: longError } }, false)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-error-toggle')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('Show error details')
    expect(markup).not.toContain('at step read_file')
    expect(markup).not.toContain('data-open="true"')
    expect(detailSource).toContain('workflowErrorExpand')
    expect(detailSource).toContain('AlertTriangle')
    expect(css).toContain(".quickforge-workflow-detail-error[data-open='true']")
    expect(css).toContain('max-height: 40vh')
    expect(markup).toContain('Run log')
    expect(markup).not.toContain('first attempt failed')

    const shortView = buildWorkflowRunView({ isError: true, details: { ...runningDetails, status: 'error', error: 'boom' } }, false)!
    const shortMarkup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: shortView.runId, view: shortView, detailed: true }),
      }),
    )
    expect(shortMarkup).toContain('quickforge-workflow-detail-error-toggle')
    expect(shortMarkup).not.toContain('boom')
  })

  it('shows the overview failure entry when steps failed without a run error', () => {
    const view = buildWorkflowRunView({
      details: {
        ...runningDetails,
        status: 'running',
        agents: runningDetails.agents.map((agent) => (
          agent.id === 'agent-2' ? { ...agent, status: 'error', error: 'boom' } : agent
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
    expect(detailSource).toContain('showFailureJump')
  })

  it('opens the script sheet by default when the payload carries a script', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, script: 'return 1', detailed: true }),
      }),
    )
    expect(markup).toContain('id="quickforge-workflow-detail-script-sheet"')
    expect(markup).toContain('aria-controls="quickforge-workflow-detail-script-sheet"')
    expect(markup).toContain('language-javascript')
    expect(markup).toContain('aria-expanded="true"')
    const noScript = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(noScript).not.toContain('quickforge-workflow-detail-sheet')
    expect(noScript).not.toContain('quickforge-workflow-detail-foot-btn')
  })

  it('reuses the chat tool cards but keeps the agent entry lightweight', () => {
    expect(detailSource).toContain('ToolMessage')
    expect(detailSource).toContain('workflowToolCall')
    expect(detailSource).toContain('workflowToolResult')
    expect(detailSource).toContain('buildWorkflowSubagentRunPayload')
    expect(detailSource).toContain('shouldPublishSubagentRunPayload')
    expect(detailSource).toContain('OPEN_SUBAGENT_RUN_EVENT')
    expect(detailSource).toContain('resolveSubagentRunPayloadForOpen')
    expect(detailSource).not.toContain('renderSubagentRunSummary')
    expect(detailSource).not.toContain('quickforge-subagent-marquee')
    expect(detailSource).not.toContain('renderConsoleBlock')
    expect(detailSource).not.toContain('argsPreview')
    expect(detailSource).not.toContain('quickforge-workflow-detail-step-body')
    expect(detailSource).not.toContain('quickforge-workflow-detail-row-label')
    expect(detailSource).toContain('quickforgeTiming')
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-local-tool-shell')
    expect(markup).toContain('src/a.ts')
    expect(markup).toContain('quickforge-workflow-detail-agent')
    expect(markup).toContain('Scan src')
    expect(markup).not.toContain('quickforge-subagent-tool')
    expect(markup).not.toContain('quickforge-subagent-marquee')
    expect(detailSource).toContain('quickforge-workflow-detail-tool-line')
    expect(css).toMatch(/\.quickforge-workflow-detail-tools\[data-owned='true'\] > \.quickforge-workflow-detail-step\[data-kind='tool'\]\s*\{[\s\S]*?padding-left:\s*calc\(var\(--qf-detail-pad\) \+ 1\.125rem\);/)
    expect(css).toMatch(/\.quickforge-workflow-detail-agent\s*\{[\s\S]*?min-height:\s*1\.375rem;/)
  })

  it('makes each agent row a lightweight entry that opens the subagent detail', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)!
    const markup = renderToStaticMarkup(
      createElement(WorkflowRunDetailContent, {
        payload: buildWorkflowRunPayload({ runId: view.runId, view, detailed: true }),
      }),
    )
    expect(markup).toContain('quickforge-workflow-detail-agent')
    expect(markup).toContain('quickforge-workflow-detail-agent-link')
    expect(markup).toContain('Scan src')
    expect(markup).not.toContain('quickforge-subagent-tool')
    expect(detailSource).toContain('renderToolIcon(\'run_subagent\')')
    expect(detailSource).toContain('OPEN_SUBAGENT_RUN_EVENT')
    expect(detailSource).toContain('resolveSubagentRunPayloadForOpen')
    expect(detailSource).toContain('subagentRunStore.get')
    expect(detailSource).not.toContain('onOpenAgentRun')
    expect(detailSource).not.toContain('quickforge-tool-running-sweep')
    expect(detailSource).toContain("agent.status === 'queued'")
    expect(markup).toContain('disabled')
    expect(detailSource).toContain('subagentRunStore.get(`${workflowRunId || \'workflow\'}:agent:${agent.id}`)')
  })
})
