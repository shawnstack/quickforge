import { beforeAll, describe, expect, it } from 'vitest'

import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import {
  allSummarySources,
  appEventBridgesSource,
  appSource,
  capsuleSource,
  createFinishedSubagentRun,
  goalInspectorSource,
  goalSectionSource,
  goalUiSource,
  pinnedSummaryEventsSource,
  pinnedSummaryModelSource,
  renderPinnedSummary,
  sampleGoalState,
  sectionsSource,
  summarySource,
  toolbarSource,
} from './helpers/git-tools-pinned-summary-test-helpers'

describe('GitToolsPinnedSummary goal section', () => {
  beforeAll(() => {
    applyAppLanguageFromSnapshot('zh')
  })

  it('stays mounted for a goal-only session and renders the goal section', () => {
    const html = renderPinnedSummary({ goal: sampleGoalState, goalSessionId: 'session-1', onGoalAction: async () => {} })
    expect(html).toContain('quickforge-goal-summary')
    expect(html).toContain('aria-labelledby="pinned-goal-title"')
    expect(html).toContain('id="pinned-goal-title"')
    expect(html).toContain('<span>1/1</span>')
    expect(html).toContain('收敛 Goal 到置顶摘要')
    expect(html).toContain('执行中')
    expect(html).toContain('构建通过')
    expect(html).toContain('quickforge-goal-icon')
    expect(html).not.toContain('lucide-target')
    expect(toolbarSource).toContain('|| Boolean(pinnedSummaryGoal)')
    expect(toolbarSource).toContain('goal={pinnedSummaryGoal}')
    expect(toolbarSource).toContain('goalSessionId={pinnedSummaryGoalSessionId}')
    expect(appSource).toContain('onGoalAction={handlePinnedGoalAction}')
  })

  it('collapses to nothing without a goal, git repo, todos or subagent runs', () => {
    expect(renderPinnedSummary({ expanded: false })).toBe('')
  })

  it('keeps the goal section above git/tasks/agents and out of their density', () => {
    const goalIndex = sectionsSource.indexOf('{hasGoalSection && goal && goalSessionId ? (')
    expect(goalIndex).toBeGreaterThan(-1)
    expect(goalIndex).toBeLessThan(sectionsSource.indexOf('{hasGitSection && status && projectId ? ('))
    expect(sectionsSource).toContain('<GoalSummarySection goal={goal} sessionId={goalSessionId} onAction={onGoalAction} />')
    expect(goalSectionSource).toContain('<section aria-labelledby="pinned-goal-title">')
    expect(goalSectionSource).toContain('id="pinned-goal-title"')
    expect(goalSectionSource).toContain("t('pinnedGoalTitle')")
    expect(capsuleSource.indexOf("key: 'goal'")).toBeLessThan(capsuleSource.indexOf("key: 'tasks'"))
    expect(capsuleSource).toContain("import { GoalIcon } from '@/components/goal-icon'")
    const goalCapsule = capsuleSource.slice(capsuleSource.indexOf("key: 'goal'"), capsuleSource.indexOf('if (todos.length > 0)'))
    expect(goalCapsule).toContain('<GoalIcon className="size-3.5" aria-hidden="true" />')
    expect(allSummarySources).not.toContain('<Target')
    expect(capsuleSource).toContain("t('goalCriteriaProgress', { completed: goalPassedCriteria, total: goalView.criteria.length })")
    expect(capsuleSource).toContain('return goalView ? segments.slice(0, 3) : segments')
    expect(allSummarySources).not.toContain('isGoalActive')
  })

  it('keeps the two-line summary navigation-only and owns the shared action lock in the Inspector', () => {
    expect(goalSectionSource).toContain("from '@/lib/goal-ui'")
    expect(goalSectionSource).toContain("onClick={() => requestOpenGoalSummary(sessionId, goal.id, 'progress')}")
    expect(goalSectionSource).not.toContain('runGoalUiAction')
    expect(goalSectionSource).not.toContain('onAction(')
    expect(goalSectionSource).not.toContain('<textarea')
    expect(goalSectionSource.match(/<button\b/g)).toHaveLength(1)
    expect(goalSectionSource.match(/<span className="flex min-w-0/g)).toHaveLength(2)
    expect(goalInspectorSource).toContain('runGoalUiAction(sessionId, goal.id, action, () => onAction(action, undefined, options))')
    expect(goalInspectorSource).toContain('runGoalUiAction(sessionId, goal.id, action, () => onAction(action, undefined, { ...options!, signal: controller.signal }))')
    expect(goalUiSource).toContain('export const OPEN_GOAL_SUMMARY_EVENT')
    expect(allSummarySources).not.toContain('runGoalUiAction')
    expect(appSource).toContain('await agent.updateGoal(action, objective, options)')
    expect(appSource).not.toContain('runGoalUiAction')
    expect(pinnedSummaryEventsSource).toContain("'goal_updated',")
    expect(pinnedSummaryModelSource).toContain('shouldInvalidatePinnedSummary')
  })

  it('routes goal summary navigation to the existing Inspector without a new global mode', () => {
    expect(pinnedSummaryModelSource).toContain("const goalEnabled = goalSource !== 'acp'")
    const goalOpenListener = appEventBridgesSource.indexOf('window.addEventListener(OPEN_GOAL_SUMMARY_EVENT')
    expect(goalOpenListener).toBeGreaterThan(-1)
    const goalOpenHandler = appEventBridgesSource.slice(appEventBridgesSource.lastIndexOf('const handler = (event: Event) => {', goalOpenListener), goalOpenListener)
    expect(goalOpenHandler).toContain('sessionId !== pinnedSummaryGoalSessionId')
    expect(goalOpenHandler).toContain('pinnedSummaryGoal.id !== goalId')
    expect(goalOpenHandler).toContain("requestWorkspaceInspector({ projectId: currentToolProjectId ?? 'global-workspace', kind: 'goal', sessionId, goalId, view: detail.view === 'edit' ? 'edit' : 'progress' })")
    expect(goalOpenHandler).not.toContain('setWorkspaceInspectorOpen(false)')
    expect(goalOpenHandler).not.toContain('setGitToolsExpanded(true)')
    expect(appSource).toContain('goalUnavailable')
    expect(appSource).not.toContain('goalSummaryMode')
  })

  it('counts every finished subagent run in the expanded summary title and renders them untruncated', () => {
    const html = renderPinnedSummary({ finishedSubagentRuns: Array.from({ length: 5 }, (_, index) => createFinishedSubagentRun(index)) })
    expect(html).toContain('已结束 · 5')
    expect(html).toContain('智能体')
    expect(summarySource).toContain('const visibleSubagentRuns = finishedSubagentRuns')
    expect(allSummarySources).not.toContain('finishedSubagentRuns.slice(0, 3)')
  })
})
