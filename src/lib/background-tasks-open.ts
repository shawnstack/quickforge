export const OPEN_BACKGROUND_TASKS_EVENT = 'quickforge:open-background-tasks'

export type OpenBackgroundTasksRequest = {
  sessionId?: string
}

export function dispatchOpenBackgroundTasks(request: OpenBackgroundTasksRequest = {}) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(OPEN_BACKGROUND_TASKS_EVENT, {
    detail: { sessionId: request.sessionId },
  }))
}

/** 把事件 detail 收窄成可信请求；结构不符时返回 `{}`（等价于「用当前会话打开」）。 */
export function normalizeOpenBackgroundTasksRequest(detail: unknown): OpenBackgroundTasksRequest {
  if (!detail || typeof detail !== 'object') return {}
  const raw = detail as { sessionId?: unknown }
  return {
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId : undefined,
  }
}
