import { describe, expect, it, vi } from 'vitest'
import {
  parallelDetails,
  runningDetails,
  serialDetails,
} from './helpers/workflow-renderer-test-helpers'

const toolDisplay = vi.hoisted(() => ({ mode: 'default' as 'default' | 'detailed' }))
vi.mock('@/lib/tool-display-settings', () => ({
  getCachedToolDisplaySettings: () => ({ toolDisplayMode: toolDisplay.mode }),
}))

import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'
import {
  buildWorkflowRunView,
  workflowActiveStepLabels,
  workflowCurrentPhase,
  workflowPhaseBlocks,
  workflowPhaseSpan,
  workflowPhaseSteps,
  workflowProgressCounts,
  workflowStatusLabelKey,
  workflowSummaryText,
  workflowTimeline,
} from '../../src/lib/workflow-run-detail'
import { buildWorkflowSubagentRunPayload } from '../../src/lib/workflow-subagent-detail'

applyAppLanguageFromSnapshot('en')

describe('workflow run view model', () => {
  it('groups agents and logs by phase and counts statuses', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)
    expect(view).not.toBeNull()
    expect(view).toMatchObject({
      runId: 'tool-1',
      status: 'running',
      runStartedAt: 1_000,
      maxAgents: 8,
      maxTools: 64,
      concurrency: 2,
      agentCount: 3,
      completedAgentCount: 1,
      failedAgentCount: 0,
      runningAgentCount: 2,
      toolCount: 2,
      failedToolCount: 0,
      timedOut: false,
      aborted: false,
    })
    expect(view?.phases.map((phase) => phase.title)).toEqual(['Scan', 'Fix'])
    expect(view?.phases[0].agents.map((agent) => agent.label)).toEqual(['Scan src'])
    expect(view?.phases[1].agents.map((agent) => agent.label)).toEqual(['Fix bug', 'Review'])
    expect(view?.phases[0].tools.map((tool) => tool.label)).toEqual(['read src'])
    expect(view?.phases[1].tools.map((tool) => tool.label)).toEqual(['write fix'])
    expect(view?.phases[0].logs.map((log) => log.message)).toEqual(['scanning files'])
    expect(view?.phases[1].logs.map((log) => log.message)).toEqual(['first attempt failed'])
    expect(view?.agents[1].startedAt).toBe(2_200)
    expect(view?.tools[1].startedAt).toBe(2_600)
    if (!view) throw new Error('expected a workflow view')
    expect(workflowActiveStepLabels(view)).toEqual(['Fix bug', 'write fix', 'Review'])
    expect(workflowCurrentPhase(view)).toBe('Fix')
  })

  it('folds consecutive tool calls into a nested step under the preceding agent', () => {
    const view = buildWorkflowRunView({ details: runningDetails }, true)
    if (!view) throw new Error('expected a workflow view')
    expect(workflowPhaseSteps(view.phases[0])).toMatchObject([
      { kind: 'agent', seq: 1 },
      { kind: 'tools', seq: 2 },
    ])
    const fix = workflowPhaseSteps(view.phases[1])
    expect(fix.map((step) => step.kind)).toEqual(['agent', 'tools', 'agent'])
    expect(fix[1].kind === 'tools' && fix[1].tools.map((tool) => tool.label)).toEqual(['write fix'])
  })

  it('keeps ungrouped tool calls and tool-only phases addressable', () => {
    const view = buildWorkflowRunView({
      details: {
        workflow: true,
        runId: 'wf',
        status: 'done',
        phases: [{ title: 'Setup' }, { title: 'Work' }],
        tools: [
          { id: 'tool-1', seq: 1, name: 'read_file', label: 'read a', phase: 'Setup', status: 'done' },
          { id: 'tool-2', seq: 2, name: 'read_file', label: 'read b', phase: 'Setup', status: 'done' },
          { id: 'tool-3', seq: 3, name: 'read_file', label: 'read c', phase: 'Work', status: 'done' },
        ],
        agents: [{ id: 'agent-1', seq: 4, label: 'Work', profile: 'general', phase: 'Work', status: 'done' }],
      },
    }, false)
    if (!view) throw new Error('expected a workflow view')
    const setup = workflowPhaseSteps(view.phases[0])
    expect(setup).toHaveLength(1)
    expect(setup[0].kind === 'tools' && setup[0].tools).toHaveLength(2)
    const work = workflowPhaseSteps(view.phases[1])
    expect(work.map((step) => step.kind)).toEqual(['tools', 'agent'])
  })

  it('maps terminal details to done, error and aborted without inventing success', () => {
    expect(buildWorkflowRunView({ details: { ...runningDetails, status: 'done', resultPreview: '{"ok":true}' } }, false)?.status).toBe('done')
    expect(buildWorkflowRunView({ isError: true, details: { ...runningDetails, status: 'error', error: 'boom' } }, false)).toMatchObject({ status: 'error', error: 'boom' })
    expect(buildWorkflowRunView({ details: { ...runningDetails, status: 'error', timedOut: true } }, false)?.status).toBe('error')
    expect(buildWorkflowRunView({ isError: true, details: { ...runningDetails, status: 'aborted', aborted: true } }, false)?.status).toBe('aborted')
  })

  it('returns null for non-workflow results and keeps unknown details defensive', () => {
    expect(buildWorkflowRunView(undefined, true)).toBeNull()
    expect(buildWorkflowRunView({ details: { workflow: false } }, true)).toBeNull()
    const view = buildWorkflowRunView({ details: { workflow: true, status: 'done', agents: [null, 'bad', { label: 'Only' }] } }, false)
    expect(view?.agents).toHaveLength(1)
    expect(view?.agents[0]).toMatchObject({ label: 'Only', status: 'queued' })
  })

  it('builds a Subagent run payload with trace messages for the Inspector', () => {
    const agent = {
      ...runningDetails.agents[0],
      subagentRun: {
        messages: [
          { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'checking' }, { type: 'toolCall', id: 'call-1', name: 'read_file', arguments: { path: 'a.ts' } }] },
          { role: 'toolResult', timestamp: 2, toolCallId: 'call-1', toolName: 'read_file', content: [{ type: 'text', text: 'file body' }] },
        ],
        tools: [{ name: 'read_file', label: 'Read file' }],
        allowedTools: ['read_file'],
        pendingToolCalls: [],
        toolCalls: 1,
        model: { provider: 'test', id: 'model' },
        thinkingLevel: 'medium',
        durationMs: 500,
      },
    } as unknown as Parameters<typeof buildWorkflowSubagentRunPayload>[1]
    const payload = buildWorkflowSubagentRunPayload('workflow-1', agent, t)
    expect(payload.runId).toBe('workflow-1:agent:agent-1')
    expect(payload.status).toBe('done')
    expect(payload.statusLabel).toBe('Scan src completed')
    expect(payload.task).toBe('scan the source')
    expect(payload.output).toBe('found 2 files')
    expect(payload.toolCalls).toBe(3)
    expect(payload.traceMessages).toHaveLength(2)
    expect(payload.tools).toHaveLength(1)
    expect(payload.allowedTools).toEqual(['read_file'])
    expect(payload.model).toMatchObject({ provider: 'test', id: 'model' })
    expect(payload.thinkingLevel).toBe('medium')
    expect(payload.details).toContain('"thinkingLevel": "medium"')
    expect(payload.details).not.toContain('"messages"')
    expect(payload.detailed).toBe(false)
    expect(payload.fingerprint).toBeTruthy()

    toolDisplay.mode = 'detailed'
    expect(buildWorkflowSubagentRunPayload('workflow-1', agent, t).detailed).toBe(true)
    toolDisplay.mode = 'default'
  })

  it('exposes status and summary translation keys and a compact duration', () => {
    expect(workflowStatusLabelKey('running')).toBe('workflowRunning')
    expect(workflowStatusLabelKey('done')).toBe('workflowCompleted')
    expect(workflowStatusLabelKey('error')).toBe('workflowFailed')
    expect(workflowStatusLabelKey('aborted')).toBe('workflowAborted')
    expect(workflowSummaryText(buildWorkflowRunView({ details: runningDetails }, true)!, t)).toBe('Workflow running · 3 agents · 2 tools')
  })

  it('omits zero agent and tool counts from the summary', () => {
    const view = (details: Record<string, unknown>) => buildWorkflowRunView({ details: { workflow: true, status: 'done', ...details } }, false)!
    expect(workflowSummaryText(view({ tools: [{ id: 't1', seq: 1, name: 'read_file', phase: 'Work', status: 'done' }] }), t))
      .toBe('Workflow completed · 1 tool')
    expect(workflowSummaryText(view({ agents: [{ id: 'a1', seq: 1, label: 'Scan', phase: 'Work', status: 'done' }] }), t))
      .toBe('Workflow completed · 1 agent')
    expect(workflowSummaryText(view({}), t)).toBe('Workflow completed')
  })
})

describe('workflow timeline', () => {
  it('keeps serial runs strictly non-overlapping', () => {
    const view = buildWorkflowRunView({ details: serialDetails }, false)
    if (!view) throw new Error('expected a workflow view')
    const timeline = workflowTimeline(view)
    expect(timeline.entries.map((entry) => entry.startOffsetMs)).toEqual([0, 1000])
    expect(timeline.entries.every((entry) => entry.parallel === false)).toBe(true)
    expect(timeline.peakConcurrency).toBe(1)
    expect(timeline.savedMs).toBe(0)
    expect(timeline.totalMs).toBe(3000)
  })

  it('detects concurrency from overlapping start times', () => {
    const view = buildWorkflowRunView({ details: parallelDetails }, false)
    if (!view) throw new Error('expected a workflow view')
    const timeline = workflowTimeline(view)
    expect(timeline.peakConcurrency).toBe(2)
    expect(timeline.entries.every((entry) => entry.parallel === true)).toBe(true)
    expect(timeline.entries.filter((entry) => entry.parallelGroupStart)).toHaveLength(1)
    expect(timeline.entries.find((entry) => entry.parallelGroupStart)?.label).toBe('left')
    expect(timeline.entries.every((entry) => entry.parallelGroupSize === 2)).toBe(true)
    expect(timeline.savedMs).toBe(1000)
  })

  it('reports per-phase spans for the sticky phase heads', () => {
    const view = buildWorkflowRunView({ details: serialDetails }, false)
    if (!view) throw new Error('expected a workflow view')
    const timeline = workflowTimeline(view)
    expect(workflowPhaseSpan(view.phases[0], timeline)).toEqual({ startOffsetMs: 0, endOffsetMs: 3000 })
    const sparse = buildWorkflowRunView({
      details: {
        workflow: true,
        runId: 'sparse',
        status: 'done',
        phases: [{ title: 'Empty' }, { title: 'Work' }],
        agents: [{ id: 'a1', seq: 1, label: 'only', phase: 'Work', status: 'done', startedAt: 5, durationMs: 10 }],
      },
    }, false)
    if (!sparse) throw new Error('expected a workflow view')
    expect(workflowPhaseSpan(sparse.phases[0], workflowTimeline(sparse))).toBeNull()
    expect(workflowPhaseSpan(sparse.phases[1], workflowTimeline(sparse))).toEqual({ startOffsetMs: 0, endOffsetMs: 10 })
  })

  it('falls back to sequential offsets when startedAt is missing', () => {
    const view = buildWorkflowRunView({
      details: {
        workflow: true,
        runId: 'legacy',
        status: 'done',
        phases: [{ title: 'P' }],
        agents: [
          { id: 'a1', seq: 1, label: 'one', phase: 'P', status: 'done', durationMs: 400 },
          { id: 'a2', seq: 2, label: 'two', phase: 'P', status: 'done', durationMs: 600 },
        ],
      },
    }, false)
    if (!view) throw new Error('expected a workflow view')
    const timeline = workflowTimeline(view)
    expect(timeline.entries.map((entry) => entry.startOffsetMs)).toEqual([0, 400])
    expect(timeline.peakConcurrency).toBe(1)
    expect(timeline.totalMs).toBe(1000)
  })

  it('always reports a positive total span so the axis can divide safely', () => {
    const view = buildWorkflowRunView({ details: { workflow: true, runId: 'empty', status: 'done', agents: [], tools: [], phases: [] } }, false)
    if (!view) throw new Error('expected a workflow view')
    expect(workflowTimeline(view)).toMatchObject({ entries: [], totalMs: 1, peakConcurrency: 0 })
  })

  it('assigns shared parallelGroupId and builds parallel and owned-tool phase blocks', () => {
    const view = buildWorkflowRunView({
      details: {
        workflow: true,
        runId: 'blocks-1',
        status: 'running',
        startedAt: 1_000,
        phases: [{ title: 'Work' }],
        agents: [
          { id: 'a1', seq: 2, label: 'Fan A', profile: 'explore', phase: 'Work', status: 'done', startedAt: 1_100, durationMs: 500 },
          { id: 'a2', seq: 3, label: 'Fan B', profile: 'explore', phase: 'Work', status: 'running', startedAt: 1_100, durationMs: 400 },
          { id: 'a3', seq: 4, label: 'Apply', profile: 'general', phase: 'Work', status: 'done', startedAt: 1_700, durationMs: 300 },
        ],
        tools: [
          { id: 't0', seq: 1, name: 'read_file', label: 'setup', phase: 'Work', status: 'done', startedAt: 1_000, durationMs: 80 },
          { id: 't1', seq: 5, name: 'edit_file', label: 'edit', phase: 'Work', status: 'done', startedAt: 2_000, durationMs: 50 },
        ],
      },
    }, true)
    if (!view) throw new Error('expected a workflow view')

    expect(workflowProgressCounts(view)).toEqual({ done: 4, total: 5, percent: 80 })
    expect(workflowProgressCounts({ agents: [], tools: [] })).toEqual({ done: 0, total: 0, percent: 0 })

    const timeline = workflowTimeline(view)
    const index = new Map(timeline.entries.map((entry) => [entry.id, entry]))
    expect(index.get('agent:a1')?.parallelGroupId).toBe('pg:2')
    expect(index.get('agent:a2')?.parallelGroupId).toBe('pg:2')
    expect(index.get('agent:a3')?.parallelGroupId).toBeNull()

    const blocks = workflowPhaseBlocks(view.phases[0], index)
    expect(blocks.map((block) => block.kind)).toEqual(['tools', 'parallel', 'agent'])
    expect(blocks[0].kind === 'tools' && blocks[0].tools.map((tool) => tool.id)).toEqual(['t0'])
    expect(blocks[1].kind === 'parallel' && blocks[1].items.map((item) => item.agent.id)).toEqual(['a1', 'a2'])
    expect(blocks[1].kind === 'parallel' && blocks[1].allDone).toBe(false)
    expect(blocks[2].kind === 'agent' && blocks[2].ownedTools.map((tool) => tool.id)).toEqual(['t1'])
  })
})
