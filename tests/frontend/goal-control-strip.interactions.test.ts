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

describe('goal control strip interactions', () => {
  let harness: GoalControlStripHarness

  beforeEach(() => {
    harness = createGoalControlStripHarness(GoalControlStrip)
  })

  afterEach(() => {
    harness.unmount()
  })

  it('edits the objective from the ⋯ menu (not a standing icon)', () => {
    harness.render(goal({ status: 'running', phase: 'active', activation: 'armed', runtime: 'executing' }))

    expect(harness.q('.quickforge-goal-strip-action--edit')).toBeNull()
    harness.click('.quickforge-goal-strip-action--more')

    expect(harness.q('.quickforge-goal-strip-menu')).not.toBeNull()
    expect(harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--edit')!.disabled).toBe(false)

    harness.click('.quickforge-goal-strip-action--edit')
    expect(harness.strip()!.dataset.editing).toBe('true')
    const input = harness.q<HTMLInputElement>('.quickforge-goal-strip-edit-input')!
    expect(input.value).toBe('Ship the goal UI')
    expect(document.activeElement).toBe(input)
    expect(harness.q('.quickforge-goal-strip-objective')).toBeNull()
    expect(harness.q('.quickforge-goal-strip-action--save')).not.toBeNull()
    expect(harness.q('.quickforge-goal-strip-action--edit-cancel')).not.toBeNull()
  })

  it('disables editing for legacy goals that must pause first', () => {
    harness.render(goal({ status: 'paused' }))
    harness.click('.quickforge-goal-strip-action--more')
    expect(harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--edit')!.disabled).toBe(true)
  })

  it('saves the edited objective through the shared revise action', async () => {
    harness.render(goal({ status: 'running', phase: 'active', activation: 'armed', runtime: 'executing' }))
    harness.click('.quickforge-goal-strip-action--more')
    harness.click('.quickforge-goal-strip-action--edit')

    const input = harness.q<HTMLInputElement>('.quickforge-goal-strip-edit-input')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'Ship the improved goal UI')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      harness.q<HTMLButtonElement>('.quickforge-goal-strip-action--save')!.click()
      await Promise.resolve()
    })

    expect(goalUi.actions.at(-1)?.action).toBe('revise')
    expect(harness.onAction).toHaveBeenCalledWith('revise', 'Ship the improved goal UI')
    expect(harness.strip()!.dataset.editing).toBe('false')
  })

  it('cancel editing exits without dispatching an action', () => {
    harness.render(goal({ status: 'running', phase: 'active', activation: 'armed', runtime: 'executing' }))
    harness.click('.quickforge-goal-strip-action--more')
    harness.click('.quickforge-goal-strip-action--edit')
    harness.click('.quickforge-goal-strip-action--edit-cancel')

    expect(harness.strip()!.dataset.editing).toBe('false')
    expect(harness.q('.quickforge-goal-strip-objective')).not.toBeNull()
    expect(harness.onAction).not.toHaveBeenCalled()
  })

  it('Escape in the edit input exits edit mode', () => {
    harness.render(goal({ status: 'running', phase: 'active', activation: 'armed', runtime: 'executing' }))
    harness.click('.quickforge-goal-strip-action--more')
    harness.click('.quickforge-goal-strip-action--edit')

    const input = harness.q<HTMLInputElement>('.quickforge-goal-strip-edit-input')!
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    expect(harness.strip()!.dataset.editing).toBe('false')
  })

  it('asks for confirmation in an anchored popover before dispatching cancel', async () => {
    harness.render(goal({ status: 'running' }))
    harness.click('.quickforge-goal-strip-action--more')

    harness.click('.quickforge-goal-strip-menu-item--danger')

    expect(harness.q('.quickforge-goal-strip-menu')).toBeNull()
    expect(harness.q('.quickforge-goal-strip-confirm-pop')).not.toBeNull()
    expect(harness.q('.quickforge-goal-strip-cancel-note')).not.toBeNull()
    expect(harness.container.querySelectorAll('.quickforge-goal-strip-confirm')).toHaveLength(2)
    expect(harness.onAction).not.toHaveBeenCalled()

    await act(async () => {
      harness.q<HTMLButtonElement>('.quickforge-goal-strip-confirm--danger')!.click()
      await Promise.resolve()
    })
    expect(harness.onAction).toHaveBeenCalledWith('cancel')
  })

  it('dismisses the confirmation with Escape without dispatching', () => {
    harness.render(goal({ status: 'running' }))
    harness.click('.quickforge-goal-strip-action--more')
    harness.click('.quickforge-goal-strip-menu-item--danger')
    expect(harness.q('.quickforge-goal-strip-cancel-note')).not.toBeNull()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })

    expect(harness.q('.quickforge-goal-strip-cancel-note')).toBeNull()
    expect(harness.onAction).not.toHaveBeenCalled()
  })

  it('drops the transient edit/confirm/menu modes when the goal changes', () => {
    harness.render(goal({ status: 'running', phase: 'active', activation: 'armed', runtime: 'executing' }))
    harness.click('.quickforge-goal-strip-action--more')
    harness.click('.quickforge-goal-strip-action--edit')
    expect(harness.strip()!.dataset.editing).toBe('true')

    harness.render(goal({ id: 'goal-2', status: 'running', phase: 'active', activation: 'armed', runtime: 'executing' }))

    expect(harness.strip()!.dataset.editing).toBe('false')
    expect(harness.q('.quickforge-goal-strip-menu')).toBeNull()
  })
})
