import { describe, expect, it } from 'vitest'
import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'
import { readWorkflowSource, workflowCss as css } from './helpers/workflow-renderer-test-helpers'

const source = readWorkflowSource('lib/tool-renderers/workflow-tool-renderer.tsx')
const viewSource = readWorkflowSource('lib/workflow-run-detail.ts')
const payloadSource = readWorkflowSource('lib/workflow-run-payload.ts')
const tabSource = readWorkflowSource('components/workspace/workspace-inspector-tabs.ts')
const localTools = readWorkflowSource('lib/local-tools.ts')
const shared = readWorkflowSource('lib/tool-renderers/shared.tsx')
const index = readWorkflowSource('lib/tool-renderers/index.ts')
const titleRefresh = readWorkflowSource('lib/title-git-status-refresh.ts')
const approvalCard = readWorkflowSource('components/chat/panel-decoration/approval-card.ts')
const i18n = readWorkflowSource('lib/i18n.ts')

applyAppLanguageFromSnapshot('en')

describe('workflow renderer wiring and contracts', () => {
  it('registers the renderer, icon, refresh trigger and approval labels', () => {
    expect(localTools).toContain("registerToolRenderer('run_workflow', new WorkflowToolRenderer())")
    expect(index).toContain('WorkflowToolRenderer')
    expect(shared).toContain("toolName === 'run_workflow'")
    expect(titleRefresh).toContain("'run_workflow'")
    expect(approvalCard).toContain("run_workflow: 'runWorkflow'")
    expect(approvalCard).toContain("source?.type === 'workflow'")
    expect(approvalCard).toContain("source?.type === 'workflow-tool'")
    expect(approvalCard).toContain("translate('workflowBadge')")
    expect(approvalCard).toContain("translate('toolApprovalRiskWorkflow')")
  })

  it('wires the card to the Workspace Inspector through the shared event bridge', () => {
    expect(payloadSource).toContain("'quickforge:open-workflow-run'")
    expect(source).toContain('OPEN_WORKFLOW_RUN_EVENT')
    expect(source).toContain('workflowRunStore')
    expect(source).toContain('buildWorkflowRunPayload')
    const bridgesSource = readWorkflowSource('hooks/useAppEventBridges.ts')
    expect(bridgesSource).toContain('OPEN_WORKFLOW_RUN_EVENT')
    expect(bridgesSource).toContain("kind: 'workflow'")
    expect(tabSource).toContain('upsertWorkflowRunTab')
    expect(tabSource).toContain('updateWorkflowRunTab')
    expect(tabSource).toContain("tab.kind === 'workflow' && tab.workflowRun?.runId === runId")
    expect(tabSource).toContain("tab.kind === 'workflow'")
  })

  it('keeps i18n keys paired and localizes the summary', () => {
    const keys = [
      'runWorkflow',
      'workflowPreparing',
      'workflowRunning',
      'workflowCompleted',
      'workflowFailed',
      'workflowAborted',
      'workflowAgentCountOne',
      'workflowAgentCountMany',
      'workflowToolCountOne',
      'workflowToolCountMany',
      'workflowToolParams',
      'workflowToolResult',
      'workflowAgentTask',
      'workflowCurrentPhase',
      'workflowNoAgents',
      'workflowError',
      'workflowAgentDone',
      'workflowAgentToolCalls',
      'workflowAgentSchema',
      'workflowResult',
      'workflowScript',
      'workflowBadge',
      'toolApprovalRiskWorkflow',
      'workflowTabTitle',
      'workflowTabTitleNoPhases',
      'workflowDetailRunLogs',
      'workflowDetailPeakConcurrency',
      'workflowDetailSaved',
      'workflowDetailOpenRun',
      'workflowDetailOpened',
      'workflowDetailTimelineHint',
      'workflowDetailParallelCount',
      'workflowDetailBudgetLine',
      'workflowDetailNow',
      'workflowDetailNowTitle',
      'workflowDetailLocateFailure',
      'workflowDetailFailedStepsOne',
      'workflowDetailFailedStepsMany',
      'workflowDetailLocate',
      'workflowDetailPending',
      'workflowDetailLogsExpand',
      'workflowDetailLogsCollapse',
      'workflowDetailCollapseAll',
      'workflowDetailExpandAll',
      'workflowDetailParallelGroup',
      'workflowDetailPhaseFailed',
      'workflowDetailLogErrorsOne',
      'workflowDetailLogErrors',
      'workflowDetailBudgetTitle',
      'workflowDetailBudgetButton',
      'workflowDetailBudgetAgents',
      'workflowDetailBudgetTools',
      'workflowDetailBudgetConcurrency',
      'workflowDetailBudgetTimeout',
      'workflowDetailCopy',
      'workflowDetailCopied',
      'workflowDetailCloseSheet',
      'workflowDetailAgentToolsShortOne',
      'workflowDetailAgentToolsShort',
      'workflowDetailSchemaShort',
    ]
    for (const key of keys) {
      expect(i18n.match(new RegExp(`\\b${key}:`, 'g'))?.length ?? 0).toBeGreaterThanOrEqual(2)
    }
    expect(t('workflowAgentCountMany', { count: 2 })).toBe('2 agents')
    expect(t('workflowDetailParallelGroup', { count: 3 })).toBe('Parallel · 3')
    applyAppLanguageFromSnapshot('zh')
    expect(t('workflowAgentCountMany', { count: 3 })).toBe('3 个智能体')
    expect(t('workflowToolCountMany', { count: 2 })).toBe('2 个工具')
    expect(t('workflowAgentToolCalls', { count: 4 })).toBe('4 次工具调用')
    expect(t('workflowTabTitle', { count: 5 })).toBe('工作流 · 5 阶段')
    expect(t('workflowDetailParallelGroup', { count: 3 })).toBe('并行执行 · 3 项')
    expect(t('workflowDetailBudgetButton')).toBe('配额')
    applyAppLanguageFromSnapshot('en')
  })

  it('styles the redesigned no-timeline detail with unified dividers, right-aligned metadata and budget popover', () => {
    expect(css).toMatch(/\.quickforge-workflow-card\s*\{[\s\S]*?min-height:\s*1\.625rem;[\s\S]*?border:\s*0;/)
    expect(css).toMatch(/\.quickforge-workflow-card:hover,\s*\.quickforge-workflow-card:focus-visible\s*\{\s*background-color:\s*color-mix\(in oklab, var\(--muted\) 55%, transparent\);/)
    expect(css).not.toContain('.quickforge-workflow-tick')
    expect(css).not.toContain('.quickforge-workflow-affordance')
    expect(css).toMatch(/\.quickforge-workflow-title\s*\{[\s\S]*?margin-right:\s*auto;/)
    expect(css).toMatch(/\.quickforge-workflow-marquee\s*\{[\s\S]*?overflow:\s*hidden;/)
    expect(css).toMatch(/\.quickforge-workflow-detail\s*\{[\s\S]*?--qf-detail-divider:\s*color-mix\(in oklab, var\(--border\) 60%, transparent\);[\s\S]*?flex:\s*1 1 auto;[\s\S]*?min-width:\s*0;[\s\S]*?min-height:\s*0;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-scroll\s*\{[\s\S]*?flex:\s*1 1 auto;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-phase-head\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?top:\s*0;[\s\S]*?background:\s*var\(--background\);/)
    expect(css).toMatch(/\.quickforge-workflow-detail-phase-index\s*\{[\s\S]*?font-family:\s*var\(--font-mono\);/)
    expect(css).toMatch(/\.quickforge-workflow-detail-agent\s*\{[\s\S]*?min-height:\s*1\.875rem;[\s\S]*?cursor:\s*pointer;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-agent-right\s*\{[\s\S]*?margin-left:\s*auto;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-agent-link\s*\{[\s\S]*?opacity:\s*0;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-tools\[data-owned='true'\]\s*\{[\s\S]*?border-left:\s*1px solid var\(--qf-detail-divider\);/)
    expect(css).toMatch(/\.quickforge-workflow-detail-parallel\s*\{[\s\S]*?border-left:\s*2px solid/)
    expect(css).toMatch(/\.quickforge-workflow-detail\s+\.quickforge-tool-summary\s*\{[\s\S]*?min-height:\s*1\.625rem;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-parallel-tag\s*\{[\s\S]*?border-radius:\s*999px;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-failure\s*\{[\s\S]*?color:\s*var\(--destructive\);/)
    expect(css).toMatch(/\.quickforge-workflow-detail-foot\s*\{[\s\S]*?border-top:/)
    expect(css).toMatch(/\.quickforge-workflow-detail-foot\s*\{[\s\S]*?background:\s*transparent;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-foot-btn\[aria-expanded='true'\]\s*\{/)
    expect(css).toMatch(/\.quickforge-workflow-detail-budget-pop\s*\{[\s\S]*?box-shadow:\s*var\(--shadow-quickforge\);/)
    expect(css).toMatch(/\.quickforge-workflow-detail-logs-head\s*\{[\s\S]*?cursor:\s*pointer;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-logs-body\s*\{[\s\S]*?font-family:\s*var\(--font-mono\);/)
    expect(css).not.toMatch(/\.quickforge-workflow-detail-phase-logs\s*\{[^}]*outline:/)
    expect(css).not.toContain('--wf-tl-')
    expect(css).not.toContain('quickforge-workflow-detail-axis')
    expect(css).not.toContain('quickforge-workflow-detail-bar')
    expect(css).not.toContain('quickforge-workflow-detail-legend')
    expect(css).not.toContain('quickforge-workflow-detail-now')
    expect(css).not.toContain('quickforge-workflow-detail-phase-track')
    expect(css).not.toContain('quickforge-workflow-detail-grid')
    expect(css).not.toContain('quickforge-workflow-detail-row-plot')
    expect(css).not.toContain('quickforge-workflow-detail-step-body')
    expect(css).toMatch(/:root\s*\{[\s\S]*?--workflow-done:\s*oklch\(0\.55 0\.13 158\);/)
    expect(css).toMatch(/\.dark\s*\{[\s\S]*?--workflow-done:\s*oklch\(0\.75 0\.15 160\);/)
    expect(css).not.toContain('var(--quickforge-ease,')
    expect(css).not.toContain('.quickforge-workflow-detail-seg')
    expect(css).not.toContain('.quickforge-workflow-detail-pane')
    expect(css).not.toContain('.quickforge-workflow-phase {')
    expect(css).not.toContain('.quickforge-workflow-tool-zone')
    expect(css).not.toContain('.quickforge-workflow-result-section')
  })

  it('keeps the running summary marquee on one scrollable line', () => {
    expect(css).toMatch(/\.quickforge-workflow-marquee\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?overflow:\s*hidden;[\s\S]*?white-space:\s*nowrap;[\s\S]*?height:\s*1\.125rem;/)
    expect(css).toMatch(/\.quickforge-workflow-marquee \.quickforge-marquee-view\s*\{\s*position:\s*absolute;[\s\S]*?inset:\s*0;/)
    expect(css).toMatch(/\.quickforge-workflow-marquee \.quickforge-marquee-static\s*\{[\s\S]*?text-overflow:\s*ellipsis;[\s\S]*?white-space:\s*nowrap;/)
    expect(css).toMatch(/\.quickforge-workflow-marquee \.quickforge-marquee-moving\s*\{[\s\S]*?display:\s*none;/)
  })

  it('keeps the tool connector, log disclosure and reduced-motion fallbacks clean without timeline layers', () => {
    expect(css).toMatch(/\.quickforge-workflow-detail-tools\[data-owned='true'\]\s*\{[\s\S]*?padding-left:\s*0\.75rem;[\s\S]*?border-left:\s*1px solid var\(--qf-detail-divider\);/)
    expect(css).not.toMatch(/(?:^|\n)\.quickforge-workflow-detail-step\[data-kind='tool'\]\s*\{/)
    expect(css).toMatch(/\.quickforge-workflow-detail-logs-head\[aria-expanded='true'\] \.quickforge-tool-chevron\s*\{\s*rotate:\s*90deg;/)
    expect(css).toMatch(/\.quickforge-workflow-detail-error\[data-open='true'\] \.quickforge-workflow-detail-error-chevron \.quickforge-tool-chevron\s*\{\s*rotate:\s*90deg;/)
    expect(css).not.toMatch(/\.quickforge-workflow-detail-phase-logs\s*\{[^}]*outline:/)
    expect(css).not.toContain('--wf-tl-')
    expect(css).toMatch(/\.quickforge-workflow-detail-step\.is-flash\s*\{[\s\S]*?animation:\s*quickforge-workflow-step-flash/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.quickforge-workflow-detail-step\.is-flash\s*\{[\s\S]*?animation:\s*none;/)
    expect(css.match(/\.quickforge-workflow-detail-phase-index \{/g)).toHaveLength(1)
  })

  it('documents the worker-backed orchestration in the view model and renderer sources', () => {
    expect(viewSource).toContain('buildWorkflowRunView')
    expect(viewSource).toContain('workflowActiveStepLabels')
    expect(viewSource).toContain('workflowTimeline')
    expect(viewSource).toContain('workflowPhaseBlocks')
    expect(viewSource).toContain('workflowProgressCounts')
    expect(source).toContain('buildWorkflowRunView')
    expect(source).toContain("renderToolIcon('run_workflow')")
    expect(source).toContain('quickforge-workflow-marquee')
    expect(payloadSource).toContain('workflowRunStore')
  })
})
