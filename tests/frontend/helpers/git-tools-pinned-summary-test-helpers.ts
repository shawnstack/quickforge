import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { GitToolsPinnedSummary } from '../../../src/components/git/GitToolsPinnedSummary'
import type { GoalState } from '../../../src/lib/goal'
import type { SubagentRunPayload } from '../../../src/lib/subagent-run-detail'

export const sampleGoalState: GoalState = {
  id: 'goal-1',
  sessionId: 'session-1',
  revision: 3,
  objective: '收敛 Goal 到置顶摘要',
  status: 'running',
  criteria: [{ id: 'c1', description: '构建通过', required: true, status: 'passed', evidenceIds: [] }],
  scope: [],
  summary: '',
  budget: { maxIterations: 8, maxActiveDurationMs: 1_800_000 },
  usage: { iterations: 5, activeDurationMs: 1_080_000 },
  evidence: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** 将 GitToolsPinnedSummary 渲染为静态 HTML，便于验证渲染契约。 */
export function renderPinnedSummary(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(GitToolsPinnedSummary, {
    todos: [],
    runningSubagentRuns: [],
    finishedSubagentRuns: [],
    expanded: true,
    onExpandedChange: () => {},
    onOpenSubagentRun: () => {},
    onOpenChanges: () => {},
    onOpenCommitPush: () => {},
    onCheckout: async () => {},
    onCreated: () => {},
    onOpenGraph: () => {},
    initialAnchorRef: { current: null },
    ...overrides,
  }))
}

/** 构造已结束的测试 SubagentRunPayload。 */
export function createFinishedSubagentRun(index: number): SubagentRunPayload {
  return {
    runId: `run-${index}`,
    canonicalToolCallId: `run-${index}`,
    name: 'explore',
    label: 'Explore',
    task: `Investigate module ${index}`,
    context: '',
    expectedOutput: '',
    status: 'done',
    statusLabel: 'Explore completed',
    timing: { durationMs: 1200 + index },
    allowedTools: [],
    traceMessages: [],
    tools: [],
    pendingToolCalls: [],
    input: '',
    details: '',
    output: `Done ${index}`,
    errorMessage: '',
    detailed: false,
    fingerprint: `run-${index}`,
  }
}
