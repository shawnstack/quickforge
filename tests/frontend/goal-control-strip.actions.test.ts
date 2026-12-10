// @vitest-environment jsdom
import { act } from 'react'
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

describe('goal control strip primary actions', () => {
  let harness: GoalControlStripHarness

  beforeEach(() => {
    harness = createGoalControlStripHarness(GoalControlStrip)
  })

  afterEach(() => {
    harness.unmount()
  })

  it('shows pause only while running/verifying and disables it while pausing', () => {
    harness.render(goal({ status: 'running' }))
    expect(harness.q('.quickforge-goal-strip-action--pause')).not.toBeNull()

    harness.render(goal({ status: 'pausing' }))
    expect(harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--pause')!.disabled).toBe(true)

    for (const status of ['paused', 'blocked', 'planning'] as const) {
      harness.render(goal({ status }))
      expect(harness.q('.quickforge-goal-strip-action--pause')).toBeNull()
    }
  })

  it('dispatches resume inline', async () => {
    harness.render(goal({ status: 'paused' }))
    await act(async () => {
      harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--resume')!.click()
      await Promise.resolve()
    })
    expect(harness.onAction).toHaveBeenCalledWith('resume')
  })

  it('routes an exhausted budget to the inspector with a label that says so', () => {
    harness.render(goal({
      status: 'paused',
      budget: { maxIterations: 12, maxActiveDurationMs: null },
      usage: { iterations: 12, activeDurationMs: 60_000 },
    }))
    const primary = harness.q<HTMLButtonElement>('.quickforge-goal-strip-primary')!
    expect(primary.textContent).toBe('')
    expect(primary.getAttribute('aria-label')).toBe('goalExtendResume')
    expect(primary.disabled).toBe(false)
    harness.click('.quickforge-goal-strip-primary')
    expect(harness.onAction).not.toHaveBeenCalled()
    expect(goalUi.openSummary).toEqual([{ sessionId: 'session-1', goalId: 'goal-1', view: 'progress' }])
  })

  it('renders the primary action as an icon-only button', () => {
    harness.render(goal({ status: 'running' }))
    const primary = harness.q<HTMLButtonElement>('.quickforge-goal-strip-primary')!
    expect(primary.textContent).toBe('')
    expect(primary.querySelector('svg')).not.toBeNull()
    expect(primary.getAttribute('aria-label')).toBe('goalPause')
    expect(primary.title).toBe('goalPause')
  })

  it('draws pause as two bars so it cannot be read as an I-beam', () => {
    harness.render(goal({ status: 'running' }))
    const glyph = harness.q('.quickforge-goal-strip-primary')!.querySelector('svg')!
    const bars = [...glyph.querySelectorAll('path')].map((path) => path.getAttribute('d'))
    expect(bars).toHaveLength(2)
    expect(bars[0]).toBe('M9.5 6v12')
    expect(bars[1]).toBe('M14.5 6v12')
  })

  it('runs the primary action through the shared wrapper and surfaces the failure', async () => {
    harness.render(goal({ status: 'running' }))
    await act(async () => {
      harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--pause')!.click()
      await Promise.resolve()
    })
    expect(goalUi.actions).toHaveLength(1)
    expect(harness.onAction).toHaveBeenCalledWith('pause')

    harness.onAction.mockRejectedValueOnce(new Error('goalActionFailed'))
    await act(async () => {
      harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--pause')!.click()
      await Promise.resolve()
    })
    expect(goalUi.actions).toHaveLength(2)
    expect(harness.q('.quickforge-goal-strip-error')!.textContent).toBe('goalActionFailed')
  })

  it('offers one reveal action while the engine waits on the user', () => {
    harness.render(goal({ status: 'awaiting_approval' }))

    expect(harness.strip()!.dataset.state).toBe('needs_you')
    expect(harness.q('.quickforge-goal-strip-label')!.textContent).toBe('goalStateNeedsYou')
    const primary = harness.q<HTMLButtonElement>('.quickforge-goal-strip-primary')!
    expect(primary.getAttribute('aria-label')).toBe('goalAttentionAction')
    harness.click('.quickforge-goal-strip-primary')
    expect(harness.onAction).not.toHaveBeenCalled()
  })

  it('blocks resume while a draft is dirty and explains why', () => {
    harness.render(goal({ status: 'paused' }))
    act(() => { goalUi.setState({ dirty: true }) })

    const resume = harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--resume')!
    expect(resume.disabled).toBe(true)
    expect(resume.title).toBe('goalUnsavedChanges')
  })
})
