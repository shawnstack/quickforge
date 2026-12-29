import { useEffect, useRef } from 'react'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { AgentManager } from '@/hooks/useAgentManager'
import type { initializePiStorage } from '@/lib/pi-chat'
import {
  getSelectableConfiguredModels,
  loadActiveModel,
  mergeAvailableModels,
} from '@/lib/pi-chat'
import { disposeAllAgentTasks } from '@/lib/agent-task-retention'
import { reconnectGlobalAgentSseForHostChange } from '@/lib/global-agent-sse-client'
import { useActiveLanHost } from '@/lib/lan-host-context'
import { logger } from '@/lib/logger'
import { clearProviderKeysCache } from '@/lib/provider-keys-cache'
import { loadExpandedProjectIds } from '@/lib/project-expanded-ids'
import { invalidateSlashCatalog } from '@/lib/slash-catalog'
import { chooseStartupModel } from '@/lib/startup-model'
import { t } from '@/lib/i18n'
import type { AgentAccessMode } from '@/lib/types'
import { useAgentSessionStore } from '@/stores/agent-session-store'
import { useGitStore } from '@/stores/git-store'
import { useInlineCardsStore } from '@/stores/inline-cards-store'
import { useNextIntentsStore } from '@/stores/next-intents-store'
import { useProjectStore } from '@/stores/project-store'
import { useRuntimeStatusesStore } from '@/stores/runtime-statuses-store'
import { useUIStore } from '@/stores/ui-store'
import type { AddToast } from '@/hooks/useAgentSessionEvents'

type UseLanHostSwitchOptions = {
  ready: boolean
  storageRef: React.MutableRefObject<Awaited<ReturnType<typeof initializePiStorage>> | null>
  activeModelRef: React.MutableRefObject<Model<Api>>
  agentAccessModeRef: React.MutableRefObject<AgentAccessMode>
  taskMapRef: AgentManager['taskMapRef']
  loadProject: (forceRefresh?: boolean, options?: { reloadExpanded?: boolean }) => Promise<void>
  reloadForHostSwitch: (expandedProjectIds?: Iterable<string>) => Promise<void>
  initAgentAccessMode: (storage: Awaited<ReturnType<typeof initializePiStorage>>) => Promise<AgentAccessMode>
  startDeferredSession: AgentManager['startDeferredSession']
  setNeedsModelSetup: React.Dispatch<React.SetStateAction<boolean>>
  addToast: AddToast
}

function clearSessionQueryParam(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('session')) return
    url.searchParams.delete('session')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // 忽略特殊环境 URL 改写异常
  }
}

/**
 * 应用内无刷新热切换局域网电脑上下文：
 * 不触发整页 reload 与 StartupSplash，保持外壳、主题、字号、语言和侧栏布局稳定；
 * 仅原子清理旧主机工作区状态、重连 Agent SSE 并按世代守卫加载目标主机的项目、会话与模型。
 */
export function useLanHostSwitch({
  ready,
  storageRef,
  activeModelRef,
  agentAccessModeRef,
  taskMapRef,
  loadProject,
  reloadForHostSwitch,
  initAgentAccessMode,
  startDeferredSession,
  setNeedsModelSetup,
  addToast,
}: UseLanHostSwitchOptions): void {
  const activeHost = useActiveLanHost()
  const activeHostKey = activeHost?.id ?? 'local'
  const lastAppliedHostKeyRef = useRef<string | null>(null)
  const switchGenRef = useRef(0)

  const depsRef = useRef({
    loadProject,
    reloadForHostSwitch,
    initAgentAccessMode,
    startDeferredSession,
    setNeedsModelSetup,
    addToast,
  })
  useEffect(() => {
    depsRef.current = {
      loadProject,
      reloadForHostSwitch,
      initAgentAccessMode,
      startDeferredSession,
      setNeedsModelSetup,
      addToast,
    }
  })

  useEffect(() => {
    if (!ready) return
    // 首次就绪时记录当前主机基线，不重复拉取 bootstrap 已加载的数据。
    if (lastAppliedHostKeyRef.current === null) {
      lastAppliedHostKeyRef.current = activeHostKey
      return
    }
    if (lastAppliedHostKeyRef.current === activeHostKey) return
    lastAppliedHostKeyRef.current = activeHostKey

    const gen = ++switchGenRef.current
    const isStale = () => switchGenRef.current !== gen

    const performSwitch = async () => {
      const storage = storageRef.current
      if (!storage) return

      const uiState = useUIStore.getState()
      if (uiState.settingsDialogOpen) uiState.setSettingsDialogOpen(false)
      if (uiState.botMode) uiState.setBotMode(false)
      uiState.setWorkspaceInspectorOpenScopeId(null)
      uiState.setWorkspaceInspectorRequest(undefined)
      uiState.setArtifactPreviewOpen(false)
      uiState.setActiveArtifactPath(undefined)

      const gitState = useGitStore.getState()
      gitState.setTitleGitStatus(undefined)
      gitState.setBranchMenuOpen(false)
      gitState.setGitCommitDialogOpen(false)
      gitState.setGitGraphOpen(false)

      disposeAllAgentTasks(taskMapRef.current)
      clearProviderKeysCache()
      invalidateSlashCatalog()
      useInlineCardsStore.getState().reset()
      useNextIntentsStore.getState().reset()
      useRuntimeStatusesStore.getState().setStatuses({})
      useRuntimeStatusesStore.getState().setCompletedSessionIds(new Set())
      useAgentSessionStore.getState().setTaskStatuses({})
      clearSessionQueryParam()

      reconnectGlobalAgentSseForHostChange()

      try {
        // 先拉取目标主机项目列表并恢复该主机自己的展开集合，再原子替换会话分页，避免侧栏先空后闪。
        const [, savedAccessMode, configuredModels, savedModel] = await Promise.all([
          depsRef.current.loadProject(true, { reloadExpanded: true }),
          depsRef.current.initAgentAccessMode(storage),
          getSelectableConfiguredModels(storage),
          loadActiveModel(storage),
        ])
        if (isStale()) return

        const targetExpandedIds = useProjectStore.getState().expandedProjectIds
        await depsRef.current.reloadForHostSwitch(
          targetExpandedIds.size > 0 ? targetExpandedIds : loadExpandedProjectIds(),
        )
        if (isStale()) return

        agentAccessModeRef.current = savedAccessMode
        const initialModel = chooseStartupModel(
          mergeAvailableModels(configuredModels, []),
          undefined,
          savedModel,
        )
        if (initialModel) activeModelRef.current = initialModel
        depsRef.current.setNeedsModelSetup(!initialModel)

        if (initialModel) {
          await depsRef.current.startDeferredSession({ scope: 'global' })
        }
      } catch (error) {
        if (isStale()) return
        logger.error('Failed to switch active LAN host:', error)
        depsRef.current.addToast({
          sessionId: '',
          title: error instanceof Error ? error.message : t('requestFailed'),
          status: 'error',
        })
      }
    }

    void performSwitch()
  }, [ready, activeHostKey, storageRef, activeModelRef, agentAccessModeRef, taskMapRef])
}
