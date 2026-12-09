import { describe, expect, it } from 'vitest'
import { shouldInvalidatePinnedSummary } from '../../src/lib/pinned-summary-events'

describe('pinned summary invalidation', () => {
  it('recomputes on the structural boundaries that feed the projections', () => {
    for (const type of [
      'tool_execution_start',
      'tool_execution_end',
      'message_end',
      'messages_replaced',
      'agent_end',
      'background_commands',
      'goal_updated',
    ]) {
      expect(shouldInvalidatePinnedSummary(type), type).toBe(true)
    }
  })

  it('does not recompute on streaming tool deltas', () => {
    expect(shouldInvalidatePinnedSummary('tool_execution_update')).toBe(false)
    expect(shouldInvalidatePinnedSummary('message_update')).toBe(false)
    expect(shouldInvalidatePinnedSummary('state')).toBe(false)
  })
})
