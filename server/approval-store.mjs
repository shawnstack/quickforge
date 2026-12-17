export const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000

export const commandRestrictedTools = new Set([
  'write_file',
  'edit_file',
  'run_command',
  'run_subagent',
  'run_workflow',
  'manage_global_memory',
  'write_memory_note',
  'move_memory_note',
])

export const planAllowedTools = new Set([
  'read_file',
  'grep_files',
  'list_memory_notes',
  'read_memory_note',
  'activate_skill',
  'read_skill_resource',
  'run_subagent',
  'ask_user',
  'goal_report',
])

export const safeReadTools = new Set([
  'read_file',
  'grep_files',
  'list_memory_notes',
  'read_memory_note',
])

export const pendingApprovals = new Map()

export function getPendingApprovalForSession(sessionId) {
  for (const [toolCallId, approval] of pendingApprovals) {
    if (approval.sessionId === sessionId) {
      return {
        toolCallId,
        toolName: approval.toolName,
        args: approval.args,
        source: approval.source,
        ...(approval.remoteTarget ? { remoteTarget: approval.remoteTarget } : {}),
        requestedAt: approval.requestedAt,
        expiresAt: approval.expiresAt,
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Permission helpers
// ---------------------------------------------------------------------------

export function commandToolPermissionError(session, toolName) {
  const permissions = session?.activeCommandPermissions
  if (!permissions) return null
  if (session?.activeCommandName === 'plan' && !planAllowedTools.has(toolName)) {
    return `Command /plan is read-only and cannot use ${toolName}.`
  }
  if (!commandRestrictedTools.has(toolName)) return null
  if (toolName === 'run_command' && permissions.allowCommands === false) {
    return `Command /${session.activeCommandName} does not allow running shell commands.`
  }
  if (toolName === 'run_subagent' && permissions.allowSubagents === false) {
    return `Command /${session.activeCommandName} does not allow running subagents.`
  }
  if (toolName === 'run_workflow' && permissions.allowSubagents === false) {
    return `Command /${session.activeCommandName} does not allow running workflows.`
  }
  if ((toolName === 'write_file' || toolName === 'edit_file') && permissions.allowEdit === false) {
    return `Command /${session.activeCommandName} does not allow editing files.`
  }
  if (toolName === 'manage_global_memory' && permissions.allowEdit === false) {
    return `Command /${session.activeCommandName} does not allow editing global memory.`
  }
  if ((toolName === 'write_memory_note' || toolName === 'move_memory_note') && permissions.allowEdit === false) {
    return `Command /${session.activeCommandName} does not allow editing memory notes.`
  }
  return null
}

export function createCommandToolPermissions(session) {
  return (toolName) => commandToolPermissionError(session, toolName)
}
