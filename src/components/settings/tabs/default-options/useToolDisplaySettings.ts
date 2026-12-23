import { useRef, useState } from 'react'
import { getAppStorage } from '@/storage'
import {
  getCachedToolDisplaySettings,
  saveToolDisplaySettings,
  type ToolDisplayMode,
} from '@/lib/tool-display-settings'
import { t } from '@/lib/i18n'

type ToolDisplaySettingsParams = {
  loadPendingRef: { current: boolean }
  markSaved: (message?: string) => void
  setSaved: (value: boolean) => void
  setError: (message: string) => void
}

type LoadedToolDisplaySettings = {
  toolDisplayMode: ToolDisplayMode
  showContextUsage: boolean
  showConversationTrace: boolean
}

/** 管理工具展示模式、上下文用量与对话追踪开关的状态、加载竞态守卫与失败回滚。 */
export function useToolDisplaySettings({
  loadPendingRef,
  markSaved,
  setSaved,
  setError,
}: ToolDisplaySettingsParams) {
  const [toolDisplayMode, setToolDisplayMode] = useState<ToolDisplayMode>('compact')
  const [showContextUsage, setShowContextUsage] = useState(() => getCachedToolDisplaySettings().showContextUsage)
  const [showConversationTrace, setShowConversationTrace] = useState(false)

  const toolDisplayModeRef = useRef(toolDisplayMode)
  const showContextUsageRef = useRef(showContextUsage)
  const showConversationTraceRef = useRef(showConversationTrace)
  const toolDisplayEditedBeforeLoadRef = useRef(false)

  const resetToolDisplayEditedBeforeLoad = () => {
    toolDisplayEditedBeforeLoadRef.current = false
  }

  const applyLoadedToolDisplaySettings = (toolDisplaySettings: LoadedToolDisplaySettings) => {
    if (!toolDisplayEditedBeforeLoadRef.current) {
      setToolDisplayMode(toolDisplaySettings.toolDisplayMode)
      setShowContextUsage(toolDisplaySettings.showContextUsage)
      setShowConversationTrace(toolDisplaySettings.showConversationTrace)
      toolDisplayModeRef.current = toolDisplaySettings.toolDisplayMode
      showContextUsageRef.current = toolDisplaySettings.showContextUsage
      showConversationTraceRef.current = toolDisplaySettings.showConversationTrace
    }
    toolDisplayEditedBeforeLoadRef.current = false
  }

  /** 加载还没返回时拨过开关：晚到的加载结果不许盖掉用户的值。 */
  const markToolDisplayEdited = () => {
    if (loadPendingRef.current) toolDisplayEditedBeforeLoadRef.current = true
  }

  const saveToolDisplayOptions = async () => {
    try {
      await saveToolDisplaySettings(getAppStorage(), {
        toolDisplayMode: toolDisplayModeRef.current,
        showContextUsage: showContextUsageRef.current,
        showConversationTrace: showConversationTraceRef.current,
      })
      markSaved()
    } catch (err) {
      const persisted = getCachedToolDisplaySettings()
      setToolDisplayMode(persisted.toolDisplayMode)
      setShowContextUsage(persisted.showContextUsage)
      setShowConversationTrace(persisted.showConversationTrace)
      toolDisplayModeRef.current = persisted.toolDisplayMode
      showContextUsageRef.current = persisted.showContextUsage
      showConversationTraceRef.current = persisted.showConversationTrace
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const updateToolDisplayMode = (next: ToolDisplayMode) => {
    if (toolDisplayMode === next) return
    markToolDisplayEdited()
    setToolDisplayMode(next)
    toolDisplayModeRef.current = next
    setSaved(false)
    void saveToolDisplayOptions()
  }

  const updateShowContextUsage = (checked: boolean) => {
    markToolDisplayEdited()
    setShowContextUsage(checked)
    showContextUsageRef.current = checked
    setSaved(false)
    void saveToolDisplayOptions()
  }

  const updateShowConversationTrace = (checked: boolean) => {
    markToolDisplayEdited()
    setShowConversationTrace(checked)
    showConversationTraceRef.current = checked
    setSaved(false)
    void saveToolDisplayOptions()
  }

  return {
    toolDisplayMode,
    showContextUsage,
    showConversationTrace,
    resetToolDisplayEditedBeforeLoad,
    applyLoadedToolDisplaySettings,
    updateToolDisplayMode,
    updateShowContextUsage,
    updateShowConversationTrace,
  }
}
