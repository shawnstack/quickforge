export const agentSessions = new Map()

export const pendingRestores = new Map()

const SUBAGENT_ERROR_DETAILS_STASH_TTL_MS = 6 * 60 * 60 * 1000

const stashedSubagentErrorDetails = new Map()

export function stashSubagentErrorDetails(toolCallId, details) {
  if (typeof toolCallId !== 'string' || !toolCallId) return
  const now = Date.now()
  for (const [stashedId, entry] of stashedSubagentErrorDetails) {
    if (now - entry.stashedAt > SUBAGENT_ERROR_DETAILS_STASH_TTL_MS) stashedSubagentErrorDetails.delete(stashedId)
  }
  stashedSubagentErrorDetails.set(toolCallId, { stashedAt: now, details })
}

export function takeStashedSubagentErrorDetails(toolCallId) {
  if (typeof toolCallId !== 'string') return undefined
  const entry = stashedSubagentErrorDetails.get(toolCallId)
  if (!entry) return undefined
  stashedSubagentErrorDetails.delete(toolCallId)
  return entry.details
}
