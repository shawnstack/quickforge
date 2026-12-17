import { useCallback } from 'react'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { AgentManager } from '@/hooks/useAgentManager'
import { showAlert } from '@/components/ui/confirm-dialog'
import { t } from '@/lib/i18n'
import {
  copyTextToClipboard,
  draftTextFromUserMessage,
  turnEndedWithError,
  rollbackStartIndexFromMessage,
  generateForkTitle,
  hasUserMessage,
} from '@/lib/message-utils'
import type { ProjectInfo, RestoredDraft } from '@/lib/types'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import { logger } from '@/lib/logger'
import { randomId } from '@/lib/random-id'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import { useProjectStore } from '@/stores/project-store'
import { resolveAttachmentsForDraft, resolveMessagesForUpload } from '@/components/chat/surface/attachment-client'

type UseChatActionsOptions = {
  activeModelRef: React.MutableRefObject<Model<Api>>
  activeProjectRef: React.MutableRefObject<ProjectInfo | undefined>
  currentChatScopeRef: AgentManager['currentChatScopeRef']
  currentSessionIdRef: AgentManager['currentSessionIdRef']
  taskMapRef: AgentManager['taskMapRef']
  agentRef: AgentManager['agentRef']
  startDeferredSession: AgentManager['startDeferredSession']
  createAgent: AgentManager['createAgent']
  syncSessionUI: AgentManager['syncSessionUI']
  setChatPanelRevision: AgentManager['setChatPanelRevision']
  refreshSessions: (opts?: { broadcast?: boolean }) => Promise<void>
  capabilities: ChatCapabilities
  needsModelSetup: boolean
  setNeedsModelSetup: React.Dispatch<React.SetStateAction<boolean>>
  switchActiveProject: (projectId: string) => Promise<ProjectInfo>
  closeWorkspacePage: () => void
  setRestoredDraft: React.Dispatch<React.SetStateAction<RestoredDraft | undefined>>
}

function clearSessionQueryParam() {
  const url = new URL(window.location.href)
  url.searchParams.delete('session')
  window.history.replaceState({}, '', url)
}

type StartNewChatResult = 'created' | 'reused' | 'cancelled'

const newChatRequestSeqByRef = new WeakMap<object, number>()

function nextNewChatRequestSeq(key: object): number {
  const next = (newChatRequestSeqByRef.get(key) ?? 0) + 1
  newChatRequestSeqByRef.set(key, next)
  return next
}

export function useChatActions({
  activeModelRef,
  activeProjectRef,
  currentChatScopeRef,
  currentSessionIdRef,
  taskMapRef,
  agentRef,
  startDeferredSession,
  createAgent,
  syncSessionUI,
  setChatPanelRevision,
  refreshSessions,
  capabilities,
  needsModelSetup,
  switchActiveProject,
  closeWorkspacePage,
  setRestoredDraft,
}: UseChatActionsOptions) {
  const startNewGlobalChat = useCallback(async (): Promise<StartNewChatResult> => {
    if (needsModelSetup) {
      void showAlert(t('modelSetupRequired'))
      return 'cancelled'
    }

    nextNewChatRequestSeq(activeProjectRef)
    closeWorkspacePage()
    const currentAgent = agentRef.current
    const reusableBlankSession = currentAgent instanceof DeferredSessionAgent
      && !currentAgent.state.isStreaming
      && currentAgent.state.messages.length === 0
      && currentChatScopeRef.current === 'global'
    if (reusableBlankSession) return 'reused'
    setRestoredDraft(undefined)
    clearSessionQueryParam()

    await startDeferredSession({ scope: 'global' })
    return 'created'
  }, [activeProjectRef, agentRef, currentChatScopeRef, needsModelSetup, setRestoredDraft, closeWorkspacePage, startDeferredSession])

  const startNewProjectChat = useCallback(async (targetProject?: ProjectInfo): Promise<StartNewChatResult> => {
    if (needsModelSetup) {
      void showAlert(t('modelSetupRequired'))
      return 'cancelled'
    }

    closeWorkspacePage()

    const nextProject = targetProject ?? activeProjectRef.current
    if (!nextProject) return 'cancelled'

    const requestSeq = nextNewChatRequestSeq(activeProjectRef)
    const currentAgent = agentRef.current
    const matchesCurrentProject = activeProjectRef.current?.id === nextProject.id
    const reusableBlankSession = matchesCurrentProject
      && currentAgent instanceof DeferredSessionAgent
      && currentAgent.project?.id === nextProject.id
      && !currentAgent.state.isStreaming
      && currentAgent.state.messages.length === 0
      && currentChatScopeRef.current === 'project'
    if (reusableBlankSession) return 'reused'

    if (!matchesCurrentProject) {
      const previousProjectId = activeProjectRef.current?.id
      try {
        await switchActiveProject(nextProject.id)
      } catch (error) {
        logger.error('Failed to switch project for new chat:', error)
        if (newChatRequestSeqByRef.get(activeProjectRef) === requestSeq) {
          void showAlert(t('projectSwitchFailed'))
        }
        return 'cancelled'
      }
      if (newChatRequestSeqByRef.get(activeProjectRef) !== requestSeq) {
        return 'cancelled'
      }
      const storeActiveProjectId = useProjectStore.getState().activeProject?.id
      if (storeActiveProjectId !== undefined && storeActiveProjectId !== nextProject.id) {
        return 'cancelled'
      }
      const refActiveProjectId = activeProjectRef.current?.id
      if (refActiveProjectId !== undefined && refActiveProjectId !== nextProject.id && refActiveProjectId !== previousProjectId) {
        return 'cancelled'
      }
    }

    setRestoredDraft(undefined)
    clearSessionQueryParam()

    await startDeferredSession({ scope: 'project', project: nextProject })
    return 'created'
  }, [activeProjectRef, agentRef, currentChatScopeRef, needsModelSetup, setRestoredDraft, closeWorkspacePage, startDeferredSession, switchActiveProject])

  const performRollback = useCallback(async (messageIndex: number, restoreDraft: boolean): Promise<boolean> => {
    const currentAgent = agentRef.current
    if (!currentAgent) return false

    if (!capabilities.rollback) {
      void showAlert(t('botHistoryImmutable'))
      return false
    }

    if (currentAgent.state.isStreaming) {
      void showAlert(t('generationStillRunning'))
      return false
    }

    const rollbackIndex = rollbackStartIndexFromMessage(currentAgent.state.messages, messageIndex)
    if (rollbackIndex < 0) return false
    const rollbackMessage = currentAgent.state.messages[rollbackIndex]

    let rollbackAttachments
    try {
      rollbackAttachments = rollbackMessage?.role === 'user-with-attachments'
        ? await resolveAttachmentsForDraft(rollbackMessage.attachments)
        : undefined
    } catch (error) {
      logger.error('Failed to resolve rollback attachments:', error)
      void showAlert(error instanceof Error ? error.message : t('rollbackFailed'))
      return false
    }

    const restoredRollbackDraft = {
      id: Date.now(),
      sessionId: currentAgent.sessionId,
      text: rollbackMessage ? draftTextFromUserMessage(rollbackMessage) : '',
      attachments: rollbackAttachments,
    }

    try {
      await currentAgent.rollback(messageIndex)
    } catch (error) {
      logger.error('Failed to rollback conversation:', error)
      void showAlert(error instanceof Error ? error.message : t('rollbackFailed'))
      return false
    }

    const currentTask = currentSessionIdRef.current
      ? taskMapRef.current.get(currentSessionIdRef.current)
      : undefined

    if (restoreDraft) setRestoredDraft(restoredRollbackDraft)
    setChatPanelRevision((value) => value + 1)
    if (currentTask) {
      syncSessionUI(currentTask).catch((err) => logger.error('Failed to sync session UI:', err))
    }
    return true
  }, [
    agentRef,
    capabilities,
    currentSessionIdRef,
    setChatPanelRevision,
    setRestoredDraft,
    syncSessionUI,
    taskMapRef,
  ])

  const rollbackFromMessage = useCallback(async (messageIndex: number) => {
    await performRollback(messageIndex, true)
  }, [performRollback])

  const rollbackForResend = useCallback(
    (messageIndex: number) => performRollback(messageIndex, false),
    [performRollback],
  )

  const copyAnswer = useCallback(async (text: string) => {
    try {
      await copyTextToClipboard(text)
    } catch (error) {
      logger.error('Failed to copy answer:', error)
      void showAlert(t('copyFailed'))
      throw error
    }
  }, [])

  const forkFromMessage = useCallback(async (messageIndex: number) => {
    const currentAgent = agentRef.current
    if (!currentAgent) return

    if (!capabilities.forkFromMessage) {
      void showAlert(t('botHistoryImmutable'))
      return
    }

    if (currentAgent.state.isStreaming) {
      void showAlert(t('generationAlreadyRunning'))
      return
    }

    const messages = currentAgent.state.messages.slice(0, messageIndex + 1)
    if (!hasUserMessage(messages)) return

    const forkMessages = await resolveMessagesForUpload(messages)
    const scope = currentChatScopeRef.current
    const project = scope === 'project' ? activeProjectRef.current : undefined
    const newSessionId = randomId()
    const title = generateForkTitle(messages)

    await createAgent(
      {
        model: currentAgent.state.model ?? activeModelRef.current,
        thinkingLevel: currentAgent.state.thinkingLevel,
        messages: forkMessages,
        tools: [],
      },
      newSessionId,
      {
        scope,
        project,
        attachToView: true,
        title,
        refreshSessions: false,
      },
    )

    refreshSessions({ broadcast: true }).catch((error) => logger.error('Failed to refresh sessions:', error))
  }, [activeModelRef, activeProjectRef, agentRef, capabilities, createAgent, currentChatScopeRef, refreshSessions])

  const retryFromMessage = useCallback(async (messageIndex: number): Promise<boolean> => {
    const currentAgent = agentRef.current
    if (!currentAgent) return false

    if (!capabilities.retry) {
      void showAlert(t('botHistoryImmutable'))
      return false
    }

    if (currentAgent.state.isStreaming) {
      void showAlert(t('generationAlreadyRunning'))
      return false
    }

    const messages = currentAgent.state.messages
    if (messageIndex < 0 || messageIndex >= messages.length) return false

    const message = messages[messageIndex]
    if (message.role !== 'user' && message.role !== 'user-with-attachments') return false

    const turnFailed = turnEndedWithError(messages, messageIndex)

    try {
      if (turnFailed) {
        const continueMessage = {
          role: 'user',
          content: t('errorContinueMessage'),
          timestamp: Date.now(),
        } as unknown as AgentMessage
        await currentAgent.continue(continueMessage)
        setChatPanelRevision((value) => value + 1)
      } else {
        currentAgent.trimTrailingMessages(messageIndex + 1)
        setChatPanelRevision((value) => value + 1)

        await currentAgent.continue()
      }
    } catch (error) {
      logger.error('Failed to retry:', error)
      void showAlert(error instanceof Error ? error.message : t('retryFailed'))
      return false
    }

    const currentTask = currentSessionIdRef.current
      ? taskMapRef.current.get(currentSessionIdRef.current)
      : undefined
    if (currentTask) {
      syncSessionUI(currentTask).catch((err) => logger.error('Failed to sync session UI after retry:', err))
      setChatPanelRevision((value) => value + 1)
    }
    return true
  }, [agentRef, capabilities, currentSessionIdRef, setChatPanelRevision, syncSessionUI, taskMapRef])

  return {
    startNewGlobalChat,
    startNewProjectChat,
    rollbackFromMessage,
    rollbackForResend,
    retryFromMessage,
    copyAnswer,
    forkFromMessage,
  }
}
