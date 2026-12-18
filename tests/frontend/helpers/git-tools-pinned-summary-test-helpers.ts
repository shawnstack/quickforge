import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { GitToolsPinnedSummary } from '../../../src/components/git/GitToolsPinnedSummary'
import type { GoalState } from '../../../src/lib/goal'
import type { SubagentRunPayload } from '../../../src/lib/subagent-run-detail'
import { appCss } from '../../helpers/app-css'

export const summarySource = readFileSync(new URL('../../../src/components/git/GitToolsPinnedSummary.tsx', import.meta.url), 'utf8')
export const layoutSource = [
  readFileSync(new URL('../../../src/components/git/usePinnedSummaryLayout.ts', import.meta.url), 'utf8'),
  readFileSync(new URL('../../../src/components/git/pinned-summary-layout-geometry.ts', import.meta.url), 'utf8'),
].join('\n')
export const sectionsSource = readFileSync(new URL('../../../src/components/git/PinnedSummarySections.tsx', import.meta.url), 'utf8')
export const widgetSource = readFileSync(new URL('../../../src/components/git/PinnedSummaryDesktopWidget.tsx', import.meta.url), 'utf8')
export const capsuleSource = readFileSync(new URL('../../../src/components/git/usePinnedSummaryCapsule.tsx', import.meta.url), 'utf8')
export const goalSectionSource = readFileSync(new URL('../../../src/components/git/GoalSummarySection.tsx', import.meta.url), 'utf8')
export const goalUiSource = readFileSync(new URL('../../../src/lib/goal-ui.ts', import.meta.url), 'utf8')
export const goalInspectorSource = readFileSync(new URL('../../../src/components/workspace/GoalInspectorContent.tsx', import.meta.url), 'utf8')
export const dragSource = readFileSync(new URL('../../../src/lib/pinned-summary-drag.ts', import.meta.url), 'utf8')
export const appSource = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
export const toolbarSource = readFileSync(new URL('../../../src/components/app/WindowToolbar.tsx', import.meta.url), 'utf8')
export const conversationHeaderSource = readFileSync(new URL('../../../src/components/app/ConversationHeader.tsx', import.meta.url), 'utf8')
export const appEventBridgesSource = readFileSync(new URL('../../../src/hooks/useAppEventBridges.ts', import.meta.url), 'utf8')
export const pinnedSummaryModelSource = readFileSync(new URL('../../../src/hooks/usePinnedSummaryModel.ts', import.meta.url), 'utf8')
export const pinnedSummaryEventsSource = readFileSync(new URL('../../../src/lib/pinned-summary-events.ts', import.meta.url), 'utf8')
export const pinnedSummaryContentInsetSource = readFileSync(new URL('../../../src/components/chat/surface/usePinnedSummaryContentInset.ts', import.meta.url), 'utf8')
export const chatSurfaceSource = readFileSync(new URL('../../../src/components/chat/surface/ChatSurface.tsx', import.meta.url), 'utf8')
export const messagesCssSource = readFileSync(new URL('../../../src/styles/chat/messages.css', import.meta.url), 'utf8')
export const emptyStateCssSource = readFileSync(new URL('../../../src/styles/chat/empty-state.css', import.meta.url), 'utf8')
export const i18nSource = readFileSync(new URL('../../../src/lib/i18n.ts', import.meta.url), 'utf8')
export const cssSource = appCss

export const allSummarySources = [summarySource, layoutSource, sectionsSource, widgetSource, capsuleSource].join('\n')

/** 返回桌面悬浮置顶摘要组件源码，供多组契约测试共享。 */
export function desktopWidgetBlock() {
  return widgetSource
}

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
