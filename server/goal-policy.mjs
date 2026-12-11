export const GOAL_PLANNING_PERMISSIONS = Object.freeze({ allowEdit: false, allowCommands: false, allowSubagents: true })
export const GOAL_PLANNING_ALLOWED_TOOLS = new Set([
  'read_file',
  'grep_files',
  'list_memory_notes',
  'read_memory_note',
  'activate_skill',
  'read_skill_resource',
  'ask_user',
  'goal_report',
  'run_subagent',
])
export const GOAL_READONLY_SUBAGENT_POLICIES = new Set(['readonly-research', 'safe-validation', 'review-only'])
export const GOAL_READONLY_SUBAGENT_NAMES = new Set(['explore'])

export const MAX_CONSECUTIVE_GOAL_FAILURES = 2
export const MAX_GOAL_NO_PROGRESS_RUNS = 2
export const MAX_GOAL_PLANNING_ATTEMPTS = 3
export const GOAL_CONTINUATION_IDLE_WAIT_MS = 15_000
export const GOAL_CONTINUATION_POLL_MS = 200
export const GOAL_EVIDENCE_ALLOWED_TOOLS = new Set(['run_command', 'read_file', 'grep_files'])
export const GOAL_SETTLEMENT_ALLOWED_TOOLS = new Set(['read_file', 'grep_files'])
export const GOAL_BUDGET_HINT = 'Budget exhausted. Use extend_resume to add the default budget to exhausted limits and continue this goal; accumulated usage and progress are preserved.'

export function requestError(message, statusCode = 409, errorCode = 'GOAL_CONFLICT') {
  return Object.assign(new Error(message), { statusCode, errorCode })
}
