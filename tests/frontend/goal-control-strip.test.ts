// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

import { buildGoalControlStripView } from '@/components/chat/panel-decoration/goal-control-strip'
import { goal } from './helpers/goal-control-strip-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('buildGoalControlStripView', () => {
  it('maps only pause/resume onto icons and hides terminal goals', () => {
    expect(buildGoalControlStripView(goal({ status: 'running' }))).toMatchObject({
      statusKey: 'goalStatusRunning',
      statusWordKey: 'goalStateRunning',
      primaryAction: 'pause',
    })
    expect(buildGoalControlStripView(goal({ status: 'verifying' }))).toMatchObject({
      statusKey: 'goalStatusVerifying',
      primaryAction: 'pause',
    })
    expect(buildGoalControlStripView(goal({ status: 'planning' }))).toMatchObject({
      statusKey: 'goalStatusPlanning',
      primaryAction: 'none',
    })
    expect(buildGoalControlStripView(goal({ status: 'pausing' }))).toMatchObject({
      statusKey: 'goalStatusPausing',
      primaryAction: 'pause',
    })
    expect(buildGoalControlStripView(goal({ status: 'paused' }))).toMatchObject({
      primaryAction: 'resume',
      statusWordKey: 'goalStatePaused',
    })
    for (const status of ['awaiting_input', 'awaiting_approval'] as const) {
      expect(buildGoalControlStripView(goal({ status }))).toMatchObject({
        primaryAction: 'attention',
        primaryLabelKey: 'goalAttentionAction',
        statusWordKey: 'goalStateNeedsYou',
      })
    }
    for (const status of ['awaiting_confirmation'] as const) {
      expect(buildGoalControlStripView(goal({ status }))).toMatchObject({ primaryAction: 'none' })
    }
    expect(buildGoalControlStripView(goal({ status: 'blocked' }))).toMatchObject({
      primaryAction: 'none',
      statusWordKey: 'goalStateBlocked',
    })
    for (const status of ['completed', 'failed', 'cancelled'] as const) {
      expect(buildGoalControlStripView(goal({ status }))).toBeNull()
    }
  })

  it('collapses 13 statuses into 5 state words', () => {
    const words = new Set<string>()
    for (const status of ['planning', 'awaiting_confirmation', 'running', 'verifying', 'awaiting_input', 'awaiting_approval', 'pausing', 'paused', 'blocked', 'needs_review'] as const) {
      const view = buildGoalControlStripView(goal({ status }))
      if (view) words.add(view.statusWordKey)
    }
    expect([...words].sort()).toEqual(['goalStateBlocked', 'goalStateNeedsYou', 'goalStatePaused', 'goalStateRunning'])
  })

  it('projects acceptance progress and the recorded duration', () => {
    const view = buildGoalControlStripView(goal({
      status: 'running',
      criteria: [
        { id: 'a', description: 'a', required: true, status: 'passed', evidenceIds: [] },
        { id: 'b', description: 'b', required: true, status: 'pending', evidenceIds: [] },
        { id: 'c', description: 'c', required: false, status: 'passed', evidenceIds: ['e1'] },
      ],
      usage: { iterations: 4, activeDurationMs: 720_000 },
    }))
    expect(view).toMatchObject({ criteriaPassed: 2, criteriaTotal: 3, durationMinutes: 12 })
  })

  it('derives the attention color from the state word, not from the card tone', () => {
    const paused = buildGoalControlStripView(goal({
      status: 'paused',
      phase: 'paused',
      activation: 'disarmed',
      runtime: 'idle',
    }))
    expect(paused).toMatchObject({ statusWordKey: 'goalStatePaused', stateTone: 'idle', tone: 'info' })

    for (const runtime of ['waiting_approval', 'waiting_input'] as const) {
      expect(buildGoalControlStripView(goal({
        status: runtime === 'waiting_approval' ? 'awaiting_approval' : 'awaiting_input',
        phase: 'active',
        activation: 'armed',
        runtime,
      }))).toMatchObject({
        statusWordKey: 'goalStateNeedsYou',
        stateTone: 'attention',
        primaryAction: 'attention',
        primaryLabelKey: 'goalAttentionAction',
      })
    }

    const blocked = buildGoalControlStripView(goal({
      status: 'blocked',
      phase: 'blocked',
      activation: 'disarmed',
      runtime: 'idle',
    }))
    expect(blocked).toMatchObject({ statusWordKey: 'goalStateBlocked', stateTone: 'blocked' })

    expect(buildGoalControlStripView(goal({
      status: 'running',
      phase: 'active',
      activation: 'armed',
      runtime: 'executing',
    }))).toMatchObject({ statusWordKey: 'goalStateRunning', stateTone: 'working' })
  })

  it('routes an exhausted budget to the inspector instead of a bare resume', () => {
    const exhausted = buildGoalControlStripView(goal({
      status: 'paused',
      phase: 'paused',
      activation: 'disarmed',
      runtime: 'idle',
      budget: { maxIterations: 12, maxActiveDurationMs: null },
      usage: { iterations: 12, activeDurationMs: 60_000 },
    }))
    expect(exhausted).toMatchObject({
      primaryAction: 'resume',
      primaryLabelKey: 'goalExtendResume',
      primaryOpensInspector: true,
      budgetExhausted: true,
    })
  })

  it('projects Goal v2 phase, activation, runtime, round text and inline editable', () => {
    const active = buildGoalControlStripView(goal({
      status: 'running',
      phase: 'active',
      activation: 'armed',
      runtime: 'executing',
      maxRounds: 20,
      roundsStarted: 3,
    }))
    expect(active).toMatchObject({
      statusKey: 'goalPhaseActive',
      statusWordKey: 'goalStateRunning',
      roundText: '3/20',
      phaseDetail: 'goalPhaseDetailRound',
      objective: 'Ship the goal UI',
      primaryAction: 'pause',
      phase: 'active',
      activation: 'armed',
      inlineEditable: true,
    })

    const interrupted = buildGoalControlStripView(goal({
      status: 'paused',
      phase: 'active',
      activation: 'disarmed',
      runtime: 'idle',
    }))
    expect(interrupted).toMatchObject({
      statusKey: 'goalPhaseInterrupted',
      statusWordKey: 'goalStatePaused',
      phaseDetail: 'goalPhaseDetailInterrupted',
      primaryAction: 'resume',
      inlineEditable: true,
    })

    expect(buildGoalControlStripView(goal({
      status: 'planning',
      phase: 'active',
      activation: 'armed',
      runtime: 'planning',
    }))).toMatchObject({ statusKey: 'goalPhasePlanning', phaseDetail: 'goalPhaseDetailPlanning' })

    expect(buildGoalControlStripView(goal({
      status: 'blocked',
      phase: 'blocked',
      activation: 'disarmed',
      runtime: 'idle',
    }))).toMatchObject({
      statusKey: 'goalPhaseBlocked',
      statusWordKey: 'goalStateBlocked',
      primaryAction: 'resume',
    })

    expect(buildGoalControlStripView(goal({ status: 'completed', phase: 'complete' }))).toBeNull()
  })

  it('legacy goals are not inline editable (must pause first)', () => {
    expect(buildGoalControlStripView(goal({ status: 'paused' }))).toMatchObject({ inlineEditable: false })
  })
})
