// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GoalControlStrip } from '@/components/chat/surface/GoalControlStrip'
import {
  createGoalControlStripHarness,
  goal,
  goalUi,
  type GoalControlStripHarness,
} from './helpers/goal-control-strip-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

vi.mock('@/lib/goal-ui', async () => {
  const { createGoalUiModuleMock } = await import('./helpers/goal-control-strip-test-helpers')
  return createGoalUiModuleMock()
})

describe('goal control strip rendering', () => {
  let harness: GoalControlStripHarness

  beforeEach(() => {
    harness = createGoalControlStripHarness(GoalControlStrip)
  })

  afterEach(() => {
    harness.unmount()
  })

  it('renders the card with state word, objective and the single primary action', () => {
    harness.render(goal({ status: 'running' }))

    expect(harness.strip()).not.toBeNull()
    expect(harness.strip()!.tagName).toBe('SECTION')
    expect(harness.strip()!.dataset.status).toBe('running')
    expect(harness.strip()!.dataset.state).toBe('running')
    expect(harness.strip()!.dataset.tone).toBe('working')
    expect(harness.strip()!.getAttribute('aria-label')).toBe('goalTitle')
    expect(harness.q('.quickforge-goal-strip-label')!.textContent).toBe('goalStateRunning')
    expect(harness.q('.quickforge-goal-strip-primary')).not.toBeNull()
    expect(harness.q('.quickforge-goal-strip-action--pause')).not.toBeNull()
  })

  it('keeps one neutral identity glyph instead of a per-status icon', () => {
    const glyphOf = () => harness.container.querySelector('.quickforge-goal-strip-icon svg')!.innerHTML
    harness.render(goal({ status: 'running' }))
    const running = glyphOf()
    expect(harness.container.querySelector('.quickforge-goal-strip-icon')!.className).toBe('quickforge-goal-strip-icon')
    expect(harness.container.querySelectorAll('.quickforge-goal-strip-icon svg circle')).toHaveLength(2)

    harness.render(goal({ status: 'paused' }))
    expect(glyphOf()).toBe(running)
    expect(glyphOf()).not.toContain('<rect')
  })

  it('shows the objective and the acceptance progress for v2 goals', () => {
    harness.render(goal({
      status: 'running',
      phase: 'active',
      activation: 'armed',
      runtime: 'executing',
      maxRounds: 12,
      roundsStarted: 4,
      criteria: [
        { id: 'a', description: 'a', required: true, status: 'passed', evidenceIds: [] },
        { id: 'b', description: 'b', required: true, status: 'pending', evidenceIds: [] },
      ],
    }))

    const objective = harness.q('.quickforge-goal-strip-objective')!
    expect(objective.textContent).toBe('Ship the goal UI')
    expect(objective.title).toBe('Ship the goal UI\ngoalPhaseDetailRound · goalRecordedDurationMinutes')
    expect(harness.q('.quickforge-goal-strip-progress-count')!.textContent).toBe('1/2')
    expect(harness.container.querySelectorAll('.quickforge-goal-strip-seg')).toHaveLength(2)
    expect(harness.strip()!.dataset.editing).toBe('false')
  })

  it('prints the phase line in the ⋯ menu instead of on the row', () => {
    harness.render(goal({
      status: 'running',
      phase: 'active',
      activation: 'armed',
      runtime: 'executing',
      maxRounds: 12,
      roundsStarted: 4,
    }))
    expect(harness.q('.quickforge-goal-strip-phase')).toBeNull()
    harness.click('.quickforge-goal-strip-action--more')
    const meta = harness.q('.quickforge-goal-strip-menu-meta')!
    expect(meta.textContent).toContain('goalPhaseDetailRound')
  })

  it('renders nothing for a missing, terminal, or gated goal', () => {
    harness.render(goal({ status: 'running' }))
    expect(harness.strip()).not.toBeNull()

    harness.render(goal({ status: 'completed' }))
    expect(harness.strip()).toBeNull()

    harness.render(goal({ status: 'running' }), false)
    expect(harness.strip()).toBeNull()

    harness.render(null)
    expect(harness.strip()).toBeNull()
  })

  it('shows the acceptance progress on the row and never an inline list', () => {
    harness.render(goal({
      status: 'running',
      criteria: [
        { id: 'a', description: 'SettlementService extracted', required: true, status: 'passed', evidenceIds: ['e1'] },
        { id: 'b', description: 'Coverage >= 80%', required: false, status: 'pending', evidenceIds: [] },
      ],
    }))

    expect(harness.q('.quickforge-goal-strip-progress-count')!.textContent).toBe('1/2')
    expect(harness.container.querySelectorAll('.quickforge-goal-strip-seg')).toHaveLength(2)
    expect(harness.container.querySelector('.quickforge-goal-strip-seg')!.getAttribute('data-status')).toBe('passed')
    expect(harness.q('.quickforge-goal-strip-panel')).toBeNull()
    expect(harness.q('.quickforge-goal-strip-action--expand')).toBeNull()
    expect(harness.q('.quickforge-goal-strip-criterion')).toBeNull()
    expect(harness.onAction).not.toHaveBeenCalled()
    expect(goalUi.openSummary).toHaveLength(0)
  })

  it('opens the inspector from the state word, the objective, and the ⋯ menu', () => {
    harness.render(goal({ status: 'paused' }))

    harness.click('.quickforge-goal-strip-label')
    expect(goalUi.openSummary).toEqual([{ sessionId: 'session-1', goalId: 'goal-1', view: 'progress' }])

    goalUi.openSummary.length = 0
    harness.click('.quickforge-goal-strip-objective')
    expect(goalUi.openSummary).toEqual([{ sessionId: 'session-1', goalId: 'goal-1', view: 'progress' }])

    goalUi.openSummary.length = 0
    harness.click('.quickforge-goal-strip-action--more')
    harness.click('.quickforge-goal-strip-menu-item.quickforge-goal-strip-action--open')
    expect(goalUi.openSummary).toEqual([{ sessionId: 'session-1', goalId: 'goal-1', view: 'progress' }])
    expect(harness.onAction).not.toHaveBeenCalled()
  })
})
