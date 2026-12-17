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

    const managedWorktree = session.worktree?.managed && session.projectId && session.worktree.path
      ? session.worktree
      : null
    if (managedWorktree && session.projectId) {
      const [{ showAlert, showConfirm }, { removeGitWorktreeApi }] = await Promise.all([
        import('@/components/ui/confirm-dialog'),
        import('@/components/workspace/workspace-api'),
      ])
      const shouldRemoveWorktree = await showConfirm({
        title: t('gitWorktreeArchiveConfirmTitle'),
        description: t('gitWorktreeArchiveConfirmDescription', {
          branch: managedWorktree.branch || managedWorktree.path,
        }),
        confirmLabel: t('gitWorktreeArchiveAndRemove'),
        cancelLabel: t('gitWorktreeArchiveOnly'),
        variant: 'destructive',
      })
      if (shouldRemoveWorktree) {
        try {
          await removeGitWorktreeApi(session.projectId, managedWorktree.path, {
            baseBranch: managedWorktree.baseBranch,
          })
        } catch (err) {
          const apiErr = err as Error & { code?: string; dirtyCount?: number; unmergedCommits?: number; branch?: string }
          if (apiErr?.code === 'WORKTREE_DIRTY_OR_UNMERGED') {
            const forceRemove = await showConfirm({
              title: t('gitWorktreeRemoveTitle'),
              description: t('gitWorktreeRemoveForceConfirm', {
                branch: apiErr.branch || managedWorktree.branch || managedWorktree.path,
                dirty: String(apiErr.dirtyCount ?? 0),
                unmerged: String(apiErr.unmergedCommits ?? 0),
              }),
              confirmLabel: t('gitWorktreeRemoveForceAction'),
              cancelLabel: t('cancel'),
              variant: 'destructive',
            })
            if (forceRemove) {
              try {
                await removeGitWorktreeApi(session.projectId, managedWorktree.path, {
                  force: true,
                  deleteBranch: true,
                  baseBranch: managedWorktree.baseBranch,
                })
              } catch (forceErr) {
                await showAlert(forceErr instanceof Error ? forceErr.message : t('gitWorktreeRemoveFailed'))
              }
            }
          } else if (apiErr?.code !== 'WORKTREE_MISSING' && apiErr?.code !== 'INVALID_WORKTREE_PATH') {
            await showAlert(err instanceof Error ? err.message : t('gitWorktreeRemoveFailed'))
          }
        }
      }
    }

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
