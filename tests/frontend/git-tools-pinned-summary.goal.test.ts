import { beforeAll, describe, expect, it } from 'vitest'

import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import {
  createFinishedSubagentRun,
  renderPinnedSummary,
  sampleGoalState,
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
  })

  it('collapses to nothing without a goal, git repo, todos or subagent runs', () => {
    expect(renderPinnedSummary({ expanded: false })).toBe('')
  })

  it('counts every finished subagent run in the expanded summary title and renders them untruncated', () => {
    const html = renderPinnedSummary({ finishedSubagentRuns: Array.from({ length: 5 }, (_, index) => createFinishedSubagentRun(index)) })
    expect(html).toContain('已结束 · 5')
    expect(html).toContain('智能体')
  })
})
