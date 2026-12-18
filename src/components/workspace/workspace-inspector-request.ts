import type {
  WorkspaceInspectorOpenRequest,
  WorkspaceInspectorRuntimeScope,
} from './workspace-types'

export function workspaceInspectorGoalMatches(
  requested: { sessionId: string; goalId: string } | undefined,
  current: { sessionId: string; goal: { id: string; sessionId: string } } | undefined,
) {
  return Boolean(requested && current && requested.sessionId === current.sessionId && requested.goalId === current.goal.id && current.goal.sessionId === current.sessionId)
}

export function workspaceInspectorRuntimeScopeMatches(
  expected: WorkspaceInspectorRuntimeScope,
  actual: WorkspaceInspectorRuntimeScope,
) {
  return expected.projectId === actual.projectId && expected.runtimeScopeId === actual.runtimeScopeId
}

export function shouldHandleWorkspaceInspectorRequest(
  request: WorkspaceInspectorOpenRequest | null | undefined,
  currentScope: WorkspaceInspectorRuntimeScope,
  handledRequestId: number | undefined,
): request is WorkspaceInspectorOpenRequest {
  if (!request || request.id === handledRequestId) return false
  if (request.scope && !workspaceInspectorRuntimeScopeMatches(request.scope, currentScope)) return false
  if (request.kind === 'subagent' || request.kind === 'workflow' || request.kind === 'bot-process' || request.kind === 'agent-browser') {
    return !request.projectId || request.projectId === currentScope.projectId
  }
  return request.projectId === currentScope.projectId
}
