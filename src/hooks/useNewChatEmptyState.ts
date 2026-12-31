import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { createTaskLauncherVisibility } from '@/components/chat/task-launcher-visibility'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import { isBotProject } from '@/lib/bot-project'
import { t } from '@/lib/i18n'
import type { AppTextKey } from '@/lib/i18n'
import { pickNewChatGreetingKey } from '@/lib/new-chat-greeting'
import type { ProjectInfo } from '@/lib/types'
import { useUIStore } from '@/stores/ui-store'

export type StartNewChatResult = 'cancelled' | 'reused' | 'created'

type NewChatAgentLike = {
  state: { isStreaming?: boolean; messages: unknown[] }
  subscribe: (listener: (event: { type?: string }) => void) => () => void
} | null

/** 「新对话」空态与新建会话路由（原 MainApp 内联块）。
 *
 *  - 「新对话空态」= 真的没有会话（currentSessionId 为空且无消息）：回滚把已有
 *    会话截断成空消息不是新对话，把它当空态会触发「自动切到项目会话」；
 *  - taskLauncher：显式新建意图的可见性跟踪（begin/complete/invalidate 世代号），
 *    只有从空态真正新建且尚未发言时才显示任务启动器；
 *  - startNew* 三个入口按「默认项目优先、显式全局其次」路由，bot 项目永远
 *    不作为新建对话的落点。
 */
export function useNewChatEmptyState<TAgent extends NewChatAgentLike>(context: {
  needsModelSetup: boolean
  agent: TAgent
  agentRef: RefObject<TAgent>
  currentSessionIdRef: RefObject<string | undefined>
  currentSessionId: string | undefined
  chatScope: 'global' | 'project'
  activeProject: ProjectInfo | undefined
  startNewGlobalChat: () => Promise<StartNewChatResult>
  startNewProjectChat: (project?: ProjectInfo) => Promise<StartNewChatResult>
  selectProjectDirectory: () => void
  createProjectInWorkspace: (name: string) => Promise<ProjectInfo | undefined>
}) {
  const {
    needsModelSetup,
    agent,
    agentRef,
    currentSessionIdRef,
    currentSessionId,
    chatScope,
    activeProject,
    startNewGlobalChat,
    startNewProjectChat,
    selectProjectDirectory,
    createProjectInWorkspace,
  } = context

  const [taskLauncherIntent] = useState(() => createTaskLauncherVisibility<TAgent>())
  const [taskLauncherAgent, setTaskLauncherAgent] = useState<TAgent | null>(null)
  const invalidateTaskLauncher = useCallback(() => {
    taskLauncherIntent.invalidate()
    setTaskLauncherAgent(null)
  }, [taskLauncherIntent])
  const runNewChatWithLauncher = useCallback(async (start: () => Promise<StartNewChatResult>, explicit = true) => {
    const uiState = useUIStore.getState()
    if (uiState.botMode) uiState.setBotMode(false)
    const version = taskLauncherIntent.begin()
    const result = await start()
    const startedAgent = agentRef.current
    if (taskLauncherIntent.complete(version, startedAgent, explicit && result !== 'cancelled'
      && startedAgent instanceof DeferredSessionAgent && !currentSessionIdRef.current
      && !startedAgent.state.isStreaming && startedAgent.state.messages.length === 0)) {
      setTaskLauncherAgent(startedAgent)
    }
    return result
  }, [agentRef, currentSessionIdRef, taskLauncherIntent])

  const startNewGlobalChatWithInspectorReset = useCallback(async (...args: Parameters<typeof startNewGlobalChat>) => {
    return startNewGlobalChat(...args)
  }, [startNewGlobalChat])

  const startNewProjectChatWithInspectorReset = useCallback(async (...args: Parameters<typeof startNewProjectChat>) => {
    return runNewChatWithLauncher(() => startNewProjectChat(...args))
  }, [runNewChatWithLauncher, startNewProjectChat])

  useEffect(() => {
    if (currentSessionId) taskLauncherIntent.invalidate()
    return agent?.subscribe((event) => {
      if (event.type === 'message_start' || event.type === 'agent_start') invalidateTaskLauncher()
    })
  }, [agent, currentSessionId, invalidateTaskLauncher, taskLauncherIntent])

  const [emptyStateProjectDismissed, setEmptyStateProjectDismissed] = useState(false)
  const wasNewChatEmptyStateRef = useRef(false)

  const showNewChatEmptyState = !needsModelSetup
    && Boolean(agent)
    && !agent?.state.isStreaming
    && (agent?.state.messages.length ?? 0) === 0
    && !currentSessionId

  const [greetingState, setGreetingState] = useState<{
    active: boolean
    key: AppTextKey | null
    lastKey: AppTextKey | undefined
  }>(() => {
    if (!showNewChatEmptyState) return { active: false, key: null, lastKey: undefined }
    const initialKey = pickNewChatGreetingKey()
    return { active: true, key: initialKey, lastKey: initialKey }
  })

  if (showNewChatEmptyState !== greetingState.active) {
    if (showNewChatEmptyState) {
      const nextKey = pickNewChatGreetingKey(undefined, undefined, greetingState.lastKey)
      setGreetingState({ active: true, key: nextKey, lastKey: nextKey })
    } else {
      setGreetingState({ active: false, key: null, lastKey: greetingState.lastKey })
    }
  }

  const newChatGreeting = showNewChatEmptyState && greetingState.key ? t(greetingState.key) : ''

  useEffect(() => {
    if (!showNewChatEmptyState && wasNewChatEmptyStateRef.current) {
      setEmptyStateProjectDismissed(false)
    }
    wasNewChatEmptyStateRef.current = showNewChatEmptyState
  }, [showNewChatEmptyState])

  useEffect(() => {
    if (!showNewChatEmptyState || emptyStateProjectDismissed || !activeProject || isBotProject(activeProject) || chatScope !== 'global') return
    if (taskLauncherAgent && taskLauncherAgent === agent) {
      void runNewChatWithLauncher(() => startNewProjectChat(activeProject))
    } else {
      void startNewProjectChat(activeProject)
    }
  }, [activeProject, agent, chatScope, emptyStateProjectDismissed, runNewChatWithLauncher, showNewChatEmptyState, startNewProjectChat, taskLauncherAgent])

  const startNewDefaultSession = useCallback(() => {
    setEmptyStateProjectDismissed(false)
    if (activeProject && !isBotProject(activeProject)) {
      void startNewProjectChatWithInspectorReset(activeProject)
      return
    }
    void runNewChatWithLauncher(startNewGlobalChat)
  }, [activeProject, runNewChatWithLauncher, startNewGlobalChat, startNewProjectChatWithInspectorReset])

  const startNewExplicitGlobalSession = useCallback(() => {
    setEmptyStateProjectDismissed(true)
    void runNewChatWithLauncher(startNewGlobalChat)
  }, [runNewChatWithLauncher, startNewGlobalChat])

  const handleSelectEmptyStateProject = useCallback((project: ProjectInfo) => {
    setEmptyStateProjectDismissed(false)
    void runNewChatWithLauncher(() => startNewProjectChat(project), taskLauncherAgent === agent)
  }, [agent, runNewChatWithLauncher, startNewProjectChat, taskLauncherAgent])

  const switchToAddedProjectChat = useCallback(async (project: ProjectInfo): Promise<StartNewChatResult> => {
    if (needsModelSetup || isBotProject(project)) return 'cancelled'
    setEmptyStateProjectDismissed(false)
    const explicit = !showNewChatEmptyState || taskLauncherAgent === agent
    return runNewChatWithLauncher(() => startNewProjectChat(project), explicit)
  }, [agent, needsModelSetup, runNewChatWithLauncher, showNewChatEmptyState, startNewProjectChat, taskLauncherAgent])

  const handleClearEmptyStateProject = useCallback(() => {
    setEmptyStateProjectDismissed(true)
    void runNewChatWithLauncher(startNewGlobalChat, taskLauncherAgent === agent)
  }, [agent, runNewChatWithLauncher, startNewGlobalChat, taskLauncherAgent])

  const handleSelectEmptyStateNewProject = useCallback(() => {
    selectProjectDirectory()
  }, [selectProjectDirectory])

  const handleCreateEmptyStateProject = useCallback(
    (name: string) => createProjectInWorkspace(name),
    [createProjectInWorkspace],
  )

  return {
    showNewChatEmptyState,
    newChatGreeting,
    startNewDefaultSession,
    startNewExplicitGlobalSession,
    startNewGlobalChatWithInspectorReset,
    startNewProjectChatWithInspectorReset,
    handleSelectEmptyStateProject,
    switchToAddedProjectChat,
    handleClearEmptyStateProject,
    handleSelectEmptyStateNewProject,
    handleCreateEmptyStateProject,
    taskLauncherAgent,
    invalidateTaskLauncher,
  }
}
