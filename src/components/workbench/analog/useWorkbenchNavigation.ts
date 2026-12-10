import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import { t } from '@/lib/i18n'
import { openBotWorkspace, type BotSummary } from '@/components/bots/bots-data'
import { useProjectStore } from '@/stores/project-store'
import { useUIStore } from '@/stores/ui-store'
import {
  openWorkbenchProjectFolder,
  toggleWorkbenchSessionPin,
  type WorkbenchSession,
} from '../workbench-analog-data'
import { errText } from './workbench-analog-helpers'
import type { Toast } from './workbench-analog-types'

/** 管理工作台 toast 提示与跳转/文件夹/置顶等辅助导航动作。 */
export function useWorkbenchNavigation(params: {
  onClose: () => void
  setActionBusy: Dispatch<SetStateAction<boolean>>
  setRecentSessions: Dispatch<SetStateAction<WorkbenchSession[]>>
}) {
  const { onClose, setActionBusy, setRecentSessions } = params
  const [toasts, setToasts] = useState<Toast[]>([])

  const requestOpenSession = useUIStore((s) => s.requestOpenSession)
  const requestWorkbenchNewChat = useUIStore((s) => s.requestWorkbenchNewChat)
  const requestWorkbenchNewBot = useUIStore((s) => s.requestWorkbenchNewBot)
  const setSettingsInitialTab = useUIStore((s) => s.setSettingsInitialTab)
  const setSettingsDialogOpen = useUIStore((s) => s.setSettingsDialogOpen)
  const setProjectPickerOpen = useProjectStore((s) => s.setProjectPickerOpen)

  const pushToast = useCallback((tone: Toast['tone'], text: string) => {
    const id = Date.now() + Math.random()
    setToasts((list) => [...list.slice(-2), { id, tone, text }])
    window.setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 3600)
  }, [])

  const dismissToast = useCallback((id: number) => {
    setToasts((list) => list.filter((item) => item.id !== id))
  }, [])

  const doOpenFolder = useCallback(async (bot: BotSummary) => {
    try {
      await openBotWorkspace(bot.id)
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    }
  }, [pushToast])

  const doOpenProjectFolder = useCallback(async (projectId: string) => {
    try {
      await openWorkbenchProjectFolder(projectId)
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    }
  }, [pushToast])

  const doTogglePin = useCallback(async (sessionId: string) => {
    setActionBusy(true)
    try {
      const nextPinnedAt = await toggleWorkbenchSessionPin(sessionId)
      setRecentSessions((list) => list.map((item) => (
        item.id === sessionId ? { ...item, pinnedAt: nextPinnedAt } : item
      )))
      pushToast('ok', nextPinnedAt !== null ? t('wbToastPinned') : t('wbToastUnpinned'))
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    } finally {
      setActionBusy(false)
    }
  }, [pushToast, setActionBusy, setRecentSessions])

  const doNewChat = useCallback((projectId?: string) => {
    requestWorkbenchNewChat?.(projectId)
    onClose()
  }, [onClose, requestWorkbenchNewChat])

  const doSelectProject = useCallback(() => {
    setProjectPickerOpen?.(true)
    onClose()
  }, [onClose, setProjectPickerOpen])

  const doOpenScheduledTasks = useCallback(() => {
    setSettingsInitialTab?.('scheduledTasks')
    setSettingsDialogOpen?.(true)
    onClose()
  }, [onClose, setSettingsDialogOpen, setSettingsInitialTab])

  const doNewBot = useCallback(() => {
    requestWorkbenchNewBot?.()
    onClose()
  }, [onClose, requestWorkbenchNewBot])

  const openChatSession = useCallback((sessionId: string) => {
    requestOpenSession(sessionId, { skipMetadataPrecheck: true })
    onClose()
  }, [onClose, requestOpenSession])

  return {
    toasts,
    requestOpenSession,
    pushToast,
    dismissToast,
    doOpenFolder,
    doOpenProjectFolder,
    doTogglePin,
    doNewChat,
    doSelectProject,
    doOpenScheduledTasks,
    doNewBot,
    openChatSession,
  }
}
