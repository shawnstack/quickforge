import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { TerminalDockHeader } from '../../src/components/terminal/TerminalDockHeader'
import { PinnedSummarySections } from '../../src/components/git/PinnedSummarySections'
import { usePinnedSummaryCapsule } from '../../src/components/git/usePinnedSummaryCapsule'
import { activeSubagentRunStore, type SubagentRunPayload } from '../../src/lib/subagent-run-detail'
import { renderSubagentRunSummary } from '../../src/lib/tool-renderers/subagent-tool-renderer'

function makeSubagentPayload(overrides: Partial<SubagentRunPayload> = {}): SubagentRunPayload {
  return {
    runId: 'run-1',
    canonicalToolCallId: 'run-1',
    name: 'explore',
    label: 'Explore',
    task: 'Inspect chat UI',
    status: 'done',
    statusLabel: 'Explore completed',
    output: 'done',
    input: '',
    details: '',
    traceMessages: [],
    pendingToolCalls: [],
    allowedTools: [],
    tools: [],
    detailed: false,
    errorMessage: '',
    fingerprint: 'fp-1',
    ...overrides,
  }
}

function CapsuleProbe({ running, finished }: { running: number; finished: number }) {
  const { capsuleSegments } = usePinnedSummaryCapsule({
    goalView: null,
    goalPassedCriteria: 0,
    todos: [],
    todoCounts: { completed: 0, total: 0 },
    totals: { additions: 0, deletions: 0 },
    hasGitTotals: false,
    backgroundCommandCount: 0,
    agentRunningCount: running,
    agentFinishedCount: finished,
    hasGitSection: false,
  })
  return createElement('div', null, capsuleSegments.map((segment) => createElement('span', { key: segment.key, 'data-key': segment.key }, segment.content)))
}

afterEach(() => {
  activeSubagentRunStore.set(undefined)
})

describe('chat agent and console polish', () => {
  it('reflects activeSubagentRunStore open state and running sweep on the subagent summary button', () => {
    const runningPayload = makeSubagentPayload({ runId: 'run-active', status: 'running', statusLabel: 'Explore running' })
    const closedMarkup = renderToStaticMarkup(renderSubagentRunSummary(runningPayload))
    expect(closedMarkup).toContain('data-open="false"')
    expect(closedMarkup).toContain('aria-expanded="false"')
    expect(closedMarkup).toContain('quickforge-subagent-label quickforge-tool-running-sweep')

    activeSubagentRunStore.set('run-active')
    const openedMarkup = renderToStaticMarkup(renderSubagentRunSummary(runningPayload))
    expect(openedMarkup).toContain('data-open="true"')
    expect(openedMarkup).toContain('aria-expanded="true"')
  })

  it('disambiguates pinned summary capsule agent counts without slash notation', () => {
    const finishedOnly = renderToStaticMarkup(createElement(CapsuleProbe, { running: 0, finished: 3 }))
    expect(finishedOnly).toContain('>3<')
    expect(finishedOnly).not.toContain('0/3')

    const mixed = renderToStaticMarkup(createElement(CapsuleProbe, { running: 1, finished: 2 }))
    expect(mixed).toContain('bg-emerald-500')
    expect(mixed).toContain('>1<')
    expect(mixed).toContain('· 2')
    expect(mixed).not.toContain('1/2')
  })

  it('adds a divider before pinned subagents when preceded only by background commands', () => {
    const markup = renderToStaticMarkup(createElement(PinnedSummarySections, {
      hasGoalSection: false,
      hasGitSection: false,
      totals: { additions: 0, deletions: 0 },
      dirtyCount: 0,
      mobileShell: false,
      desktopDraggable: false,
      branchMenuOpen: false,
      branchRowRef: { current: null },
      toggleBranchMenu: () => {},
      setBranchMenuOpen: () => {},
      onOpenChanges: () => {},
      onOpenCommitPush: () => {},
      onCheckout: async () => {},
      onCreated: () => {},
      onOpenGraph: () => {},
      todos: [],
      todoCounts: { completed: 0, total: 0 },
      visibleTodos: [],
      todoSignature: '',
      showAllTasks: false,
      setExpandedTasksSignature: () => {},
      backgroundCommands: [{ taskId: 'bg-1', command: 'npm run dev', description: 'Dev server' }],
      runningSubagentRuns: [makeSubagentPayload({ runId: 'run-2', status: 'running' })],
      finishedSubagentRuns: [],
      visibleSubagentRuns: [],
      finishedSubagentRunsCollapsed: true,
      onToggleFinishedSubagentRuns: () => {},
      onOpenSubagentRun: () => {},
    }))
    expect(markup).toMatch(/<section[^>]*border-t-\[0\.5px\][^>]*aria-labelledby="pinned-subagents-title"/)
    expect(markup).toContain('hover:bg-muted')
  })

  it('renders distinct active/exited states and non-nested controls in TerminalDockHeader', () => {
    const sessions = [
      { id: 's1', name: 'bash-1', cwd: '/repo', exited: false },
      { id: 's2', name: 'bash-2', cwd: '/repo', exited: true },
    ]
    const markup = renderToStaticMarkup(createElement(TerminalDockHeader, {
      displaySessions: sessions,
      activeSession: sessions[0],
      connectionStates: {
        s1: { status: 'connected' },
        s2: { status: 'exited' },
      },
      singlePanelSession: false,
      isPanel: false,
      shellMenuRef: { current: null },
      shellMenuOpen: false,
      shellProfiles: [],
      creating: false,
      createDisabled: false,
      fullscreen: false,
      onSelectSession: () => {},
      onCloseSession: () => {},
      onCreateSession: () => {},
      onToggleShellMenu: () => {},
      onCloseShellMenu: () => {},
      onToggleFullscreen: () => {},
      onCollapse: () => {},
    }))

    expect(markup).toContain('data-active="true"')
    expect(markup).toContain('data-active="false"')
    expect(markup).toContain('bg-muted font-medium text-foreground')
    expect(markup).toContain('bg-muted-foreground/30')
    expect(markup).not.toContain('role="button"')
  })
})
