import { useCallback } from 'react'
import type { AgentManager } from '@/hooks/useAgentManager'
import { ServerAgent } from '@/lib/server-agent'
import type { QuickForgeSessionData, QuickForgeSessionMetadata } from '@/lib/types'
import { initializePiStorage } from '@/lib/pi-chat'
import { t } from '@/lib/i18n'
import { showPrompt } from '@/components/ui/prompt-dialog'
import { disposeAgentTask } from '@/lib/agent-task-retention'

type UseSessionActionsOptions = {
  storageRef: React.MutableRefObject<Awaited<ReturnType<typeof initializePiStorage>> | null>
  taskMapRef: AgentManager['taskMapRef']
  currentSessionIdRef: AgentManager['currentSessionIdRef']
  agentRef: AgentManager['agentRef']
  loadAgentSession: AgentManager['loadSession']
  refreshSessions: (opts?: { broadcast?: boolean }) => Promise<void>
  removeSession: (sessionId: string) => void
  notifySessionsChanged: () => void
  closeWorkspacePage: () => void
  startNewGlobalChat: () => Promise<unknown>
}

export function useSessionActions({
  storageRef,
  taskMapRef,
  currentSessionIdRef,
  agentRef,
  loadAgentSession,
  refreshSessions,
  removeSession,
  notifySessionsChanged,
  closeWorkspacePage,
  startNewGlobalChat,
}: UseSessionActionsOptions) {
  const loadSession = useCallback((sessionId: string) => {
    closeWorkspacePage()
    return loadAgentSession(sessionId)
  }, [loadAgentSession, closeWorkspacePage])

  const renameSession = useCallback(async (sessionId: string, currentTitle: string) => {
    const storage = storageRef.current
    if (!storage) return
    const newTitle = await showPrompt({
      title: t('renameSession'),
      description: t('sessionName'),
      defaultValue: currentTitle,
      confirmLabel: t('save'),
      cancelLabel: t('cancel'),
    })
    if (!newTitle || newTitle === currentTitle) return
    // 写请求走当前 agent：由它携带会话写租约头，非持有者窗口在本地就被拦下。
    const agent = agentRef.current
    if (!(agent instanceof ServerAgent) || agent.sessionId !== sessionId) return
    await agent.renameSession(newTitle)
    // 服务端是标题的权威来源，`title_updated` 事件会把它广播回列表与标题栏；
    // 这里不先行改写本地标题，避免请求失败或被拦下时界面显示一个并未生效的名字。
  }, [agentRef, storageRef])

  const togglePinSession = useCallback(async (sessionId: string) => {
    const storage = storageRef.current
    if (!storage) return
    const metadata = await storage.sessions.getMetadata(sessionId) as QuickForgeSessionMetadata | null
    if (!metadata) return

    const pinnedAt = metadata.pinnedAt ? null : new Date().toISOString()
    const nextMetadata = { ...metadata, pinnedAt }
    await storage.backend.set('sessions-metadata', sessionId, nextMetadata)
    await refreshSessions({ broadcast: true })
  }, [refreshSessions, storageRef])

  const archiveSession = useCallback(async (sessionId: string) => {
    const storage = storageRef.current
    if (!storage) return

    const session = await storage.sessions.get(sessionId) as QuickForgeSessionData | null
    if (!session) return
    const metadata = await storage.sessions.getMetadata(sessionId) as QuickForgeSessionMetadata | null
    if (!metadata) return

    const archivedAt = new Date().toISOString()
    const nextSession: QuickForgeSessionData = { ...session, archivedAt }
    const nextMetadata: QuickForgeSessionMetadata = { ...metadata, archivedAt }
    await storage.sessions.save(nextSession, nextMetadata)
    disposeAgentTask(taskMapRef.current, sessionId)
    removeSession(sessionId)
    notifySessionsChanged()
    if (currentSessionIdRef.current === sessionId) {
      closeWorkspacePage()
      await startNewGlobalChat()
    }
  }, [currentSessionIdRef, removeSession, notifySessionsChanged, closeWorkspacePage, startNewGlobalChat, storageRef, taskMapRef])

  const startNewGlobalSession = useCallback(() => {
    closeWorkspacePage()
    void startNewGlobalChat()
  }, [closeWorkspacePage, startNewGlobalChat])

  return {
    loadSession,
    renameSession,
    togglePinSession,
    archiveSession,
    startNewGlobalSession,
  }
}
