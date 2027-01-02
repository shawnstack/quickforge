import { describe, expect, it, vi } from 'vitest'
import { buildGoalCardViewModel } from '../../src/components/chat/panel-decoration/goal-card'
import { QUICKFORGE_CHAT_CAPABILITIES, SIDE_CHAT_UI_CAPABILITIES, applyChatPagePolicy } from '../../src/lib/chat-capabilities'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

type GoalState = import('../../src/lib/goal').GoalState

function goal(overrides: Partial<GoalState> = {}): GoalState {
  return {
    id: 'goal-1',
    sessionId: 'session-1',
    revision: 3,
    objective: 'Ship the goal UI',
    status: 'running',
    criteria: [],
    scope: [],
    summary: '',
    budget: { maxIterations: 12, maxActiveDurationMs: 1_200_000 },
    usage: { iterations: 4, activeDurationMs: 300_000 },
    evidence: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('buildGoalCardViewModel', () => {
  it('keeps the confirmation card editable', () => {
    const view = buildGoalCardViewModel(goal({
      status: 'awaiting_confirmation',
      criteria: [{ id: 'c1', description: 'Builds', required: true, status: 'pending', evidenceIds: [] }],
      scope: ['src/**'],
    }))
    expect(view).toMatchObject({
      statusKey: 'goalStatusAwaitingConfirmation',
      tone: 'info',
      spinning: false,
      editable: true,
      pausable: false,
      resumable: true,
      cancellable: true,
      noteKeys: ['goalConfirmNote'],
    })
    expect(view.criteria[0]).toEqual({
      id: 'c1',
      description: 'Builds',
      required: true,
      status: 'pending',
      statusKey: 'goalCriterionPending',
      evidenceCount: 0,
    })
  })

  it('exposes pause and cancel while running, plus the no-rollback and scope notes', () => {
    const view = buildGoalCardViewModel(goal({ status: 'running' }))
    expect(view).toMatchObject({
      tone: 'active',
      spinning: true,
      editable: false,
      pausable: true,
      resumable: false,
      cancellable: true,
    })
    expect(view.noteKeys).toContain('goalPauseCancelNote')
    expect(view.noteKeys).toContain('goalScopeChangeNote')
  })

  it('shows pausing as in-progress instead of pretending it stopped', () => {
    const view = buildGoalCardViewModel(goal({ status: 'pausing' }))
    expect(view).toMatchObject({
      statusKey: 'goalStatusPausing',
      spinning: true,
      pausable: false,
      resumable: false,
    })
    expect(view.noteKeys).toEqual(['goalPausingNote'])
  })

  it('offers resume and objective revision when paused or blocked', () => {
    for (const status of ['paused', 'blocked'] as const) {
      const view = buildGoalCardViewModel(goal({ status, blocker: status === 'blocked' ? 'Missing access' : undefined }))
      expect(view.editable).toBe(true)
      expect(view.resumable).toBe(true)
      expect(view.cancellable).toBe(true)
      expect(view.noteKeys).toContain('goalResumeNote')
    }
    const blocked = buildGoalCardViewModel(goal({ status: 'blocked', blocker: 'Missing access' }))
    expect(blocked.tone).toBe('warning')
    expect(blocked.blocker).toBe('Missing access')
  })

  it('waits on the existing approval/ask cards for input and approval states', () => {
    expect(buildGoalCardViewModel(goal({ status: 'awaiting_input' })).noteKeys).toEqual(['goalAwaitingInputNote'])
    expect(buildGoalCardViewModel(goal({ status: 'awaiting_approval' })).noteKeys).toEqual(['goalAwaitingApprovalNote'])
  })

  it('shows completed and offers continue in needs_review', () => {
    const completed = buildGoalCardViewModel(goal({ status: 'completed' }))
    expect(completed).toMatchObject({ tone: 'success', cancellable: false, resumable: false, acceptBlocked: false, continuing: false })
    expect(completed.noteKeys).toEqual(['goalCompletedNote'])

    const review = buildGoalCardViewModel(goal({ status: 'needs_review' }))
    expect(review).toMatchObject({ tone: 'warning', resumable: true, cancellable: true, acceptBlocked: false, continuing: true })
    expect(review.noteKeys).toEqual(['goalNeedsReviewContinueNote'])

    const blocked = buildGoalCardViewModel(goal({
      status: 'needs_review',
      criteria: [{ id: 'c1', description: 'Builds', required: true, status: 'failed', evidenceIds: [] }],
    }))
    expect(blocked).toMatchObject({ acceptBlocked: true, continuing: true })
    expect(blocked.noteKeys).toEqual(['goalNeedsReviewContinueNote'])

    const accepted = buildGoalCardViewModel(goal({
      status: 'needs_review',
      criteria: [{ id: 'c1', description: 'Builds', required: true, status: 'needs_review', evidenceIds: ['e1'] }],
      evidence: [{ id: 'e1', description: 'reviewed by hand', source: 'human', acceptedAt: '2026-01-02T00:00:00.000Z' }],
    }))
    expect(accepted).toMatchObject({ acceptBlocked: false, continuing: true })
    expect(accepted.evidence[0].source).toBe('human')
  })

  it('presents budget and usage as counts and whole minutes only', () => {
    const view = buildGoalCardViewModel(goal({
      budget: { maxIterations: 8, maxActiveDurationMs: 90_000 },
      usage: { iterations: 2, activeDurationMs: 59_000 },
    }))
    expect(view.budget).toEqual({ iterations: 8, minutes: 2 })
    expect(view.usage).toEqual({ iterations: 2, minutes: 1 })
    expect(view).not.toHaveProperty('percent')
    expect(view).not.toHaveProperty('progress')
  })

  it('maps criterion status keys and evidence counts', () => {
    const view = buildGoalCardViewModel(goal({
      criteria: [
        { id: 'a', description: 'a', required: false, status: 'passed', evidenceIds: ['e1'] },
        { id: 'b', description: 'b', required: true, status: 'failed', evidenceIds: [] },
        { id: 'c', description: 'c', required: false, status: 'needs_review', evidenceIds: ['e1', 'e2'] },
      ],
    }))
    expect(view.criteria.map((entry) => entry.statusKey)).toEqual([
      'goalCriterionPassed',
      'goalCriterionFailed',
      'goalCriterionNeedsReview',
    ])
    expect(view.criteria.map((entry) => entry.evidenceCount)).toEqual([1, 0, 2])
  })

  it('localizes the budget blocker code and surfaces the server hint', () => {
    const view = buildGoalCardViewModel(goal({
      status: 'paused',
      blocker: 'duration_budget',
      blockerHint: 'Budget exhausted. Cancel this goal and start a new one.',
    }))
    expect(view.blocker).toBe('goalBlockerDurationBudget')
    expect(view.blockerHint).toBe('Budget exhausted. Cancel this goal and start a new one.')

    const iteration = buildGoalCardViewModel(goal({ status: 'paused', blocker: 'iteration_budget' }))
    expect(iteration.blocker).toBe('goalBlockerIterationBudget')
    expect(iteration.blockerHint).toBe('')

    const custom = buildGoalCardViewModel(goal({ status: 'blocked', blocker: 'Missing access' }))
    expect(custom.blocker).toBe('Missing access')
  })

  it('localizes the machine blocker codes and the recovery restart sentence', () => {
    const codes: Array<[string, string]> = [
      ['persist_failed', 'goalBlockerPersistFailed'],
      ['user_aborted', 'goalBlockerUserAborted'],
      ['planning_failed', 'goalBlockerPlanningFailed'],
      ['repeated_failures', 'goalBlockerRepeatedFailures'],
      ['verification_failed', 'goalBlockerVerificationFailed'],
      ['planning_incomplete', 'goalBlockerPlanningIncomplete'],
      ['no_progress', 'goalBlockerNoProgress'],
      ['run_did_not_finish', 'goalBlockerRunDidNotFinish'],
      ['continuation_failed', 'goalBlockerContinuationFailed'],
      ['approval_timeout', 'goalBlockerApprovalTimeout'],
      ['approval_rejected', 'goalBlockerApprovalRejected'],
      ['ask_skipped', 'goalBlockerAskSkipped'],
    ]
    for (const [code, key] of codes) {
      expect(buildGoalCardViewModel(goal({ status: 'blocked', blocker: code })).blocker).toBe(key)
    }
    expect(buildGoalCardViewModel(goal({
      status: 'blocked',
      blocker: 'Server restarted while the goal was in flight; resume to continue.',
    })).blocker).toBe('goalBlockerRestarted')

    expect(buildGoalCardViewModel(goal({ status: 'blocked', blocker: 'missing_token' })).blocker).toBe('missing_token')
  })

  it('localizes the fixed budget-exhaustion hint and passes every other hint through', () => {
    const budgetHint = 'Budget exhausted. Use extend_resume to add the default budget to exhausted limits and continue this goal; accumulated usage and progress are preserved.'
    const view = buildGoalCardViewModel(goal({ status: 'paused', blocker: 'duration_budget', blockerHint: budgetHint }))
    expect(view.blocker).toBe('goalBlockerDurationBudget')
    expect(view.blockerHint).toBe('goalBlockerBudgetHint')

    expect(buildGoalCardViewModel(goal({ status: 'paused', blockerHint: 'Budget exhausted. Cancel this goal and start a new one.' })).blockerHint)
      .toBe('Budget exhausted. Cancel this goal and start a new one.')
    expect(buildGoalCardViewModel(goal({ status: 'paused' })).blockerHint).toBe('')
  })

})

describe('goal wiring in the chat host', () => {
  it('keeps goal capability on the QuickForge surface only', () => {
    expect(QUICKFORGE_CHAT_CAPABILITIES.goal).toBe(true)
    expect(SIDE_CHAT_UI_CAPABILITIES.goal).toBe(false)
    expect(applyChatPagePolicy(QUICKFORGE_CHAT_CAPABILITIES, { readOnly: true }).goal).toBe(false)
    expect(applyChatPagePolicy(QUICKFORGE_CHAT_CAPABILITIES, {}).goal).toBe(true)
  })
})
