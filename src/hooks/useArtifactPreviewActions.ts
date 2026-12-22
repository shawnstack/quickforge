import { useCallback, useEffect } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { WorkspaceExternalOpenTarget } from '@/components/workspace/workspace-api'
import { openPresentationFromClick } from '@/components/workspace/workspace-presentation'
import { openWorkspaceExternal } from '@/components/workspace/workspace-api'
import type { WorkspaceInspectorOpenRequest, WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { artifactPreviewMode, documentFormatFromPath, findBestPreviewableArtifact, isExternalOnlyPresentationPath, workspaceArtifactDiskPath } from '@/components/workspace/artifact-preview-utils'
import { t } from '@/lib/i18n'
import { isBotProject } from '@/lib/bot-project'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import type { ProjectInfo } from '@/lib/types'
import { useUIStore } from '@/stores/ui-store'
import type { AddToast } from '@/hooks/useAgentSessionEvents'

/** 产物预览 / 打开的统一规则（原 MainApp 内联的回调组）。
 *
 *  - `openArtifactPreview`：产物列表与工具卡片预览的统一入口，按类型分流
 *    Reader / Document / Browser（iframe + 磁盘路径）；
 *  - `openLivePresentedArtifacts`：自动预览的唯一入口。`ChatPanelHost` 在
 *    `tool_execution_end` 时上报「本次工具执行刚刚产出的文件」，且只由当前
 *    活跃视图上报。这是事件而不是状态差分，因此历史补齐、缓存校准、SSE
 *    重连、回滚都不会误触发打开右侧面板；
 *  - 文件卡三动作：预览 / 审查（git 工作区 diff）/ 外部打开（explorer /
 *    vscode / idea，走服务端带安全校验的 open-external 路由）；
 *  - 工具卡片预览桥接（tool-renderers/shared.tsx 经 useUIStore 发起）与
 *    项目切换时的预览收起，也挂在这里。
 */
export function useArtifactPreviewActions(context: {
  currentToolProject: ProjectInfo | undefined
  currentSessionId: string | undefined
  addToast: AddToast
  requestWorkspaceInspector: (request: WorkspaceInspectorOpenRequestInput, scope?: WorkspaceInspectorRuntimeScope) => boolean
  setArtifactPreviewOpen: Dispatch<SetStateAction<boolean>>
  setWorkspaceInspectorRequest: Dispatch<SetStateAction<WorkspaceInspectorOpenRequest | undefined>>
}) {
  const {
    currentToolProject,
    currentSessionId,
    addToast,
    requestWorkspaceInspector,
    setArtifactPreviewOpen,
    setWorkspaceInspectorRequest,
  } = context

  const openArtifactPreview = useCallback((projectId: string, path: string, kind?: Parameters<typeof artifactPreviewMode>[1]) => {
    const project = currentToolProject
    if (!project || project.id !== projectId) return
    if (isExternalOnlyPresentationPath(path)) {
      void openPresentationFromClick(projectId, path)
      return
    }
    const mode = artifactPreviewMode(path, kind)
    if (!mode) return
    setArtifactPreviewOpen(false)
    if (mode === 'reader') {
      requestWorkspaceInspector({ projectId, kind: 'reader', path })
      return
    }
    if (mode === 'document') {
      const format = documentFormatFromPath(path)
      if (format) requestWorkspaceInspector({ projectId, kind: 'document', path, format })
      return
    }
    requestWorkspaceInspector({
      projectId,
      kind: 'browser',
      url: workspaceArtifactDiskPath(project.path, path),
    })
  }, [currentToolProject, requestWorkspaceInspector, setArtifactPreviewOpen])

  const openFilePreviewFromArtifactCard = useCallback((relativePath: string) => {
    const projectId = currentToolProject?.id
    if (!projectId) return
    openArtifactPreview(projectId, relativePath)
  }, [currentToolProject?.id, openArtifactPreview])

  const reviewFileChangesFromArtifactCard = useCallback((relativePath: string) => {
    const projectId = currentToolProject?.id
    if (!projectId) return
    requestWorkspaceInspector({ projectId, kind: 'review', view: 'changes', path: relativePath })
  }, [currentToolProject?.id, requestWorkspaceInspector])

  const revealFileFromArtifactCard = useCallback(async (relativePath: string, target: WorkspaceExternalOpenTarget = 'explorer') => {
    const projectId = currentToolProject?.id
    if (!projectId) return
    try {
      await openWorkspaceExternal(projectId, relativePath, target)
    } catch (error) {
      const failureKey = target === 'vscode' ? 'openInVSCodeFailed' : target === 'idea' ? 'openInIDEAFailed' : 'assistantArtifactRevealFailed'
      addToast({
        sessionId: currentSessionId ?? '',
        title: t(failureKey),
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }, [addToast, currentSessionId, currentToolProject?.id])

  const openLivePresentedArtifacts = useCallback((sessionId: string, artifacts: AiTurnArtifact[]) => {
    const project = currentToolProject
    const projectId = project?.id
    if (!projectId || isBotProject(project) || !sessionId || sessionId !== currentSessionId) return
    const artifact = findBestPreviewableArtifact(artifacts)
    if (!artifact?.path) return
    const mode = artifactPreviewMode(artifact.path, artifact.kind)
    if (!mode) return
    setArtifactPreviewOpen(false)
    if (mode === 'reader') {
      requestWorkspaceInspector({ projectId, kind: 'reader', path: artifact.path })
      return
    }
    if (mode === 'document') {
      const format = documentFormatFromPath(artifact.path)
      if (format) requestWorkspaceInspector({ projectId, kind: 'document', path: artifact.path, format })
      return
    }
    requestWorkspaceInspector({
      projectId,
      kind: 'browser',
      url: workspaceArtifactDiskPath(project.path, artifact.path),
    })
  }, [currentSessionId, currentToolProject, requestWorkspaceInspector, setArtifactPreviewOpen])

  useEffect(() => {
    setArtifactPreviewOpen(false)
    setWorkspaceInspectorRequest(undefined)
  }, [currentToolProject?.id, setArtifactPreviewOpen, setWorkspaceInspectorRequest])

  const artifactPreviewRequest = useUIStore((s) => s.artifactPreviewRequest)
  useEffect(() => {
    const request = artifactPreviewRequest
    if (!request) return
    if (openArtifactPreview) {
      const projectId = currentToolProject?.id
      if (projectId && typeof request.path === 'string') {
        openArtifactPreview(projectId, request.path, request.kind)
      }
    }
    useUIStore.getState().clearArtifactPreviewRequest()
  }, [artifactPreviewRequest, currentToolProject?.id, openArtifactPreview])

  return {
    openArtifactPreview,
    openFilePreviewFromArtifactCard,
    reviewFileChangesFromArtifactCard,
    revealFileFromArtifactCard,
    openLivePresentedArtifacts,
  }
}
