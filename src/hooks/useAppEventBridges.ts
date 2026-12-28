import { useCallback, useEffect, useRef } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { OPEN_BACKGROUND_TASKS_EVENT, normalizeOpenBackgroundTasksRequest } from '@/lib/background-tasks-open'
import { OPEN_AGENT_BROWSER_EVENT, type OpenAgentBrowserDetail } from '@/lib/browser-history-client'
import type { GoalState } from '@/lib/goal'
import { OPEN_GOAL_SUMMARY_EVENT } from '@/lib/goal-ui'
import { subscribeToAgentEvents } from '@/lib/server-agent'
import {
  OPEN_SUBAGENT_RUN_EVENT,
  normalizeOpenSubagentRunRequest,
  type SubagentRunPayload,
} from '@/lib/subagent-run-detail'
import { OPEN_WORKFLOW_RUN_EVENT, normalizeOpenWorkflowRunRequest, workflowRunStore, type WorkflowRunPayload } from '@/lib/workflow-run-payload'

/** Inspector 子树之外到 Workspace Inspector 的「意图桥」（原 MainApp 内联 effects）。
 *
 *  入口分散在 Inspector 子树之外（工具卡片、Composer 命令图标、置顶摘要、
 *  goal 控制条、subagent / workflow 摘要卡），它们拿不到 requestWorkspaceInspector，
 *  统一用 window 事件把「打开某个 tab」的意图交到这里；另外监听 agent 事件里的
 *  desktop-browser 工具启动，自动把右侧面板切到内嵌浏览器标签。
 */
export function useAppEventBridges(context: {
  currentSessionId: string | undefined
  currentToolProjectId: string | undefined
  pinnedSummaryGoal: GoalState | null
  pinnedSummaryGoalSessionId: string
  requestWorkspaceInspector: (request: WorkspaceInspectorOpenRequestInput, scope?: WorkspaceInspectorRuntimeScope) => boolean
  setArtifactPreviewOpen: Dispatch<SetStateAction<boolean>>
}) {
  const {
    currentSessionId,
    currentToolProjectId,
    pinnedSummaryGoal,
    pinnedSummaryGoalSessionId,
    requestWorkspaceInspector,
    setArtifactPreviewOpen,
  } = context

  const autoOpenedBrowserSessionsRef = useRef<Set<string>>(new Set())

  const requestLiveBrowserPanel = useCallback((browserSessionId: string, focusIfExisting = false) => {
    setArtifactPreviewOpen(false)
    requestWorkspaceInspector({
      projectId: currentToolProjectId,
      kind: 'browser',
      browserSessionId,
      focusIfExisting,
    })
  }, [currentToolProjectId, requestWorkspaceInspector, setArtifactPreviewOpen])

  useEffect(() => {
    autoOpenedBrowserSessionsRef.current.clear()
  }, [currentSessionId])

  useEffect(() => subscribeToAgentEvents((event) => {
    if ((event?.type === 'agent_start' || event?.type === 'agent_end') && typeof event.sessionId === 'string') {
      autoOpenedBrowserSessionsRef.current.delete(event.sessionId)
      return
    }
    if (event?.type !== 'tool_execution_start') return
    const toolName = typeof event.toolName === 'string' ? event.toolName : ''
    if (!toolName.startsWith('mcp__browser__') && !toolName.startsWith('mcp__desktop-browser__')) return
    if (!currentSessionId || event.sessionId !== currentSessionId) return
    if (autoOpenedBrowserSessionsRef.current.has(currentSessionId)) return
    autoOpenedBrowserSessionsRef.current.add(currentSessionId)
    requestLiveBrowserPanel(`agent-browser:${currentSessionId}`, false)
  }), [currentSessionId, requestLiveBrowserPanel])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<OpenAgentBrowserDetail | undefined>).detail
      const targetSessionId = typeof detail?.sessionId === 'string' && detail.sessionId
        ? detail.sessionId
        : currentSessionId
      if (!targetSessionId) return
      if (currentSessionId && targetSessionId !== currentSessionId) return
      const browserSessionId = typeof detail?.browserSessionId === 'string' && detail.browserSessionId
        ? detail.browserSessionId
        : `agent-browser:${targetSessionId}`
      requestLiveBrowserPanel(browserSessionId, true)
    }
    window.addEventListener(OPEN_AGENT_BROWSER_EVENT, handler as EventListener)
    return () => window.removeEventListener(OPEN_AGENT_BROWSER_EVENT, handler as EventListener)
  }, [currentSessionId, requestLiveBrowserPanel])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: unknown; path?: unknown; label?: unknown }>).detail
      const projectId = currentToolProjectId ?? 'global-workspace'
      const logSessionId = typeof detail?.sessionId === 'string' ? detail.sessionId : ''
      const logPath = typeof detail?.path === 'string' ? detail.path : ''
      if (!logSessionId || !logPath) return
      requestWorkspaceInspector({
        projectId,
        kind: 'command-log',
        sessionId: logSessionId,
        path: logPath,
        label: typeof detail?.label === 'string' && detail.label ? detail.label : undefined,
      })
    }
    window.addEventListener('quickforge:view-command-log', handler as EventListener)
    return () => window.removeEventListener('quickforge:view-command-log', handler as EventListener)
  }, [currentToolProjectId, requestWorkspaceInspector])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail
      const request = normalizeOpenBackgroundTasksRequest(detail)
      if (request.sessionId && request.sessionId !== currentSessionId) return
      requestWorkspaceInspector({ projectId: currentToolProjectId ?? 'global-workspace', kind: 'background-tasks' })
    }
    window.addEventListener(OPEN_BACKGROUND_TASKS_EVENT, handler as EventListener)
    return () => window.removeEventListener(OPEN_BACKGROUND_TASKS_EVENT, handler as EventListener)
  }, [currentSessionId, currentToolProjectId, requestWorkspaceInspector])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: unknown; goalId?: unknown; view?: unknown }>).detail
      const sessionId = typeof detail?.sessionId === 'string' ? detail.sessionId : ''
      const goalId = typeof detail?.goalId === 'string' ? detail.goalId : ''
      if (!sessionId || !goalId) return
      if (!pinnedSummaryGoalSessionId || sessionId !== pinnedSummaryGoalSessionId) return
      if (!pinnedSummaryGoal || pinnedSummaryGoal.id !== goalId) return
      requestWorkspaceInspector({ projectId: currentToolProjectId ?? 'global-workspace', kind: 'goal', sessionId, goalId, view: detail.view === 'edit' ? 'edit' : 'progress' })
    }
    window.addEventListener(OPEN_GOAL_SUMMARY_EVENT, handler as EventListener)
    return () => window.removeEventListener(OPEN_GOAL_SUMMARY_EVENT, handler as EventListener)
  }, [currentToolProjectId, pinnedSummaryGoal, pinnedSummaryGoalSessionId, requestWorkspaceInspector])

  const openSubagentRun = useCallback((payload: SubagentRunPayload) => {
    setArtifactPreviewOpen(false)
    requestWorkspaceInspector({ projectId: currentToolProjectId, kind: 'subagent', payload })
  }, [currentToolProjectId, requestWorkspaceInspector, setArtifactPreviewOpen])

  const openWorkflowRun = useCallback((payload: WorkflowRunPayload) => {
    setArtifactPreviewOpen(false)
    requestWorkspaceInspector({ projectId: currentToolProjectId, kind: 'workflow', payload })
  }, [currentToolProjectId, requestWorkspaceInspector, setArtifactPreviewOpen])

  useEffect(() => {
    const handler = (event: Event) => {
      const request = normalizeOpenSubagentRunRequest((event as CustomEvent).detail)
      if (!request?.payload) return
      openSubagentRun(request.payload)
    }
    window.addEventListener(OPEN_SUBAGENT_RUN_EVENT, handler as EventListener)
    return () => window.removeEventListener(OPEN_SUBAGENT_RUN_EVENT, handler as EventListener)
  }, [openSubagentRun])

  useEffect(() => {
    const handler = (event: Event) => {
      const request = normalizeOpenWorkflowRunRequest((event as CustomEvent).detail)
      if (!request) return
      const payload = request.payload ?? workflowRunStore.get(request.runId)
      if (!payload) return
      openWorkflowRun(payload)
    }
    window.addEventListener(OPEN_WORKFLOW_RUN_EVENT, handler as EventListener)
    return () => window.removeEventListener(OPEN_WORKFLOW_RUN_EVENT, handler as EventListener)
  }, [openWorkflowRun])

  return { openSubagentRun, openWorkflowRun }
}
