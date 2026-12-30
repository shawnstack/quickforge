import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import type { SideChatAgent } from './side-chat-agent'

function readSideChatExportState(agent?: SideChatAgent) {
  const messages = agent?.state?.messages ?? []
  const ready = Boolean(messages.length && !agent?.state?.isStreaming)
  let hasQuestions = false
  let hasAnswers = false
  for (const message of messages) {
    if (message.role === 'user' || message.role === 'user-with-attachments') hasQuestions = true
    else if (message.role === 'assistant') hasAnswers = true
    if (hasQuestions && hasAnswers) break
  }
  return { ready, canChooseQuestions: ready && hasQuestions && hasAnswers }
}

/** 管理侧边聊天整段离线 HTML 导出的就绪态、取消守卫与下载触发。 */
export function useSideChatExport(params?: {
  agent: SideChatAgent
  revision: number
  sessionId?: string
  sessionTitle?: string
}) {
  const agent = params?.agent
  const revision = params?.revision ?? 0
  const sessionId = params?.sessionId
  const sessionTitle = params?.sessionTitle
  const [status, setStatus] = useState(() => readSideChatExportState(agent))
  const [exporting, setExporting] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const sync = () => setStatus(readSideChatExportState(agent))
    sync()
    if (typeof agent?.subscribe !== 'function') return undefined
    return agent.subscribe(sync)
  }, [agent, revision])

  useEffect(() => () => {
    controllerRef.current?.abort()
    controllerRef.current = null
    setExporting(false)
  }, [sessionId, revision])

  const exportSideChat = useCallback(async (options?: { includeQuestions?: boolean }) => {
    if (controllerRef.current) return
    const messages = agent?.state?.messages ?? []
    if (!messages.length || agent?.state?.isStreaming) return
    const controller = new AbortController()
    controllerRef.current = controller
    setExporting(true)
    const toast = { sessionId: sessionId || 'side-chat', title: t('exportHtml') }
    try {
      const { downloadMessages } = await import('../chat/export/download')
      controller.signal.throwIfAborted()
      const result = await downloadMessages(
        messages,
        sessionTitle || t('sideChatTitle'),
        {
          suffix: t('sideChatTitle'),
          signal: controller.signal,
          includeQuestions: options?.includeQuestions,
        },
      )
      if (!controller.signal.aborted) {
        useTaskToastsStore.getState().addToast({ ...toast, status: 'idle', message: t('exportRequested', result) })
      }
    } catch {
      if (!controller.signal.aborted) {
        useTaskToastsStore.getState().addToast({ ...toast, status: 'error', message: t('exportAnswerFailed') })
      }
    } finally {
      if (controller === controllerRef.current) controllerRef.current = null
      if (!controllerRef.current) setExporting(false)
    }
  }, [agent, sessionId, sessionTitle])

  return {
    sideChatExportReady: status.ready,
    sideChatCanChooseQuestions: status.canChooseQuestions,
    sideChatExporting: exporting,
    handleExportSideChat: exportSideChat,
  }
}
