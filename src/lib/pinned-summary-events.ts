const PINNED_SUMMARY_EVENTS = new Set([
  'tool_execution_start',
  'tool_execution_end',
  'message_end',
  'messages_replaced',
  'agent_end',
  'background_commands',
  'goal_updated',
])

export function shouldInvalidatePinnedSummary(eventType: string): boolean {
  return PINNED_SUMMARY_EVENTS.has(eventType)
}
