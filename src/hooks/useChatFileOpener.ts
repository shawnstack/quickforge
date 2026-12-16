import { useCallback } from 'react'
import type { RefObject } from 'react'
import { inferArtifactKind, workspaceArtifactDiskPath, workspacePreviewUrl } from '@/components/workspace/artifact-preview-utils'
import { resolveWorkspacePath } from '@/components/workspace/workspace-api'
import { workspaceInspectorRuntimeScopeMatches } from '@/components/workspace/workspace-inspector-request'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { isCurrentProjectRequest } from '@/lib/project-request-guard'
import { t } from '@/lib/i18n'
import type { AddToast } from '@/hooks/useAgentSessionEvents'

/** 从路径末尾剥离常见行号后缀（`path:42`、`path:42:5`、`path#L42`），避免影响磁盘路径解析。 */
export function splitFilePathAndLine(rawPath: string): { path: string; line?: number } {
  const hashMatch = rawPath.match(/^(.*)#L(\d+)(?:-L?\d+)?$/i)
  if (hashMatch && hashMatch[1]) {
    const line = Number.parseInt(hashMatch[2], 10)
    if (Number.isFinite(line) && line > 0) return { path: hashMatch[1], line }
  }
  const colonLineColMatch = rawPath.match(/^(.*):(\d+):(\d+)$/)
  if (colonLineColMatch && colonLineColMatch[1] && !/^[A-Za-z]$/.test(colonLineColMatch[1])) {
    const line = Number.parseInt(colonLineColMatch[2], 10)
    if (Number.isFinite(line) && line > 0) return { path: colonLineColMatch[1], line }
  }
  const colonLineMatch = rawPath.match(/^(.*):(\d+)$/)
  if (colonLineMatch && colonLineMatch[1] && !/^[A-Za-z]$/.test(colonLineMatch[1])) {
    const line = Number.parseInt(colonLineMatch[2], 10)
    if (Number.isFinite(line) && line > 0) return { path: colonLineMatch[1], line }
  }
  return { path: rawPath }
}

/** 对话里的本地文件路径打开规则（原 MainApp 内联的 openLocalFilePathFromChat）。
 *
 *  聊天里点文件路径链接时按路径来源分流：
 *  - QuickForge 自己的临时文本附件（`<dataDir>/cache/global/tmp/conversations/`，
 *    工作区之外）走 `/open-text-attachment`，由服务端用系统默认程序打开；
 *  - 其余路径视为工作区相对路径：先剥离行号并经 `/resolve-path` 归一化，图片文件打开
 *    Browser 图片预览，其余打开 Reader tab 并携带目标行号。
 *  打开前后做「请求仍是当前项目 / 当前 inspector scope」双重守卫，跨会话、
 *  跨项目的迟到响应一律丢弃；失败给出带 sessionId 的错误 toast。
 */
export function useChatFileOpener(context: {
  currentSessionId: string | undefined
  currentToolProjectId: string | undefined
  currentToolProjectPath?: string
  addToast: AddToast
  requestWorkspaceInspector: (request: WorkspaceInspectorOpenRequestInput, scope?: WorkspaceInspectorRuntimeScope) => boolean
  workspaceInspectorScopeRef: RefObject<WorkspaceInspectorRuntimeScope>
  currentToolProjectIdRef: RefObject<string | undefined>
  chatFileRequestIdRef: RefObject<number>
}) {
  const {
    currentSessionId,
    currentToolProjectId,
    currentToolProjectPath,
    addToast,
    requestWorkspaceInspector,
    workspaceInspectorScopeRef,
    currentToolProjectIdRef,
    chatFileRequestIdRef,
  } = context

  const openLocalFilePathFromChat = useCallback(async (filePath: string, explicitLine?: number) => {
    const sessionId = currentSessionId ?? 'local'
    const normalizedPath = filePath.replace(/[\\\\/]+/g, '/').toLowerCase()
    const isQuickForgeTextAttachment = normalizedPath.includes('/cache/global/tmp/conversations/')
    if (isQuickForgeTextAttachment) {
      try {
        const response = await fetch(`/api/agents/${encodeURIComponent(sessionId)}/open-text-attachment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: filePath }),
        })
        if (response.ok) return
        const payload = await response.json().catch(() => null) as { error?: string; message?: string } | null
        throw new Error(payload?.message || payload?.error || `HTTP ${response.status}`)
      } catch (error) {
        const message = error instanceof Error ? error.message : t('chatFileOpenAttachmentFailed')
        addToast({ sessionId: currentSessionId ?? '', title: t('chatFileOpenFailedTitle'), status: 'error', message })
        return
      }
    }
    const projectId = currentToolProjectId
    const requestScope = workspaceInspectorScopeRef.current
    if (!projectId) {
      addToast({ sessionId: currentSessionId ?? '', title: t('chatFileOpenFailedTitle'), status: 'error', message: t('chatFileNoProject') })
      return
    }
    const { path: cleanPath, line: parsedLine } = splitFilePathAndLine(filePath)
    const line = explicitLine && Number.isInteger(explicitLine) && explicitLine > 0 ? explicitLine : parsedLine
    const requestId = chatFileRequestIdRef.current + 1
    chatFileRequestIdRef.current = requestId

    try {
      const resolved = await resolveWorkspacePath(projectId, cleanPath)
      if (!isCurrentProjectRequest({ projectId, requestId }, currentToolProjectIdRef.current, chatFileRequestIdRef.current)) return
      if (!workspaceInspectorRuntimeScopeMatches(requestScope, workspaceInspectorScopeRef.current)) return
      if (!resolved.isDirectory && inferArtifactKind(resolved.relativePath) === 'image') {
        const previewUrl = currentToolProjectPath
          ? workspaceArtifactDiskPath(currentToolProjectPath, resolved.relativePath)
          : workspacePreviewUrl(projectId, resolved.relativePath)
        requestWorkspaceInspector({ projectId, kind: 'browser', url: previewUrl }, requestScope)
      } else {
        requestWorkspaceInspector(
          line
            ? { projectId, kind: 'reader', path: resolved.relativePath, line }
            : { projectId, kind: 'reader', path: resolved.relativePath },
          requestScope,
        )
      }
    } catch (error) {
      if (!isCurrentProjectRequest({ projectId, requestId }, currentToolProjectIdRef.current, chatFileRequestIdRef.current)) return
      if (!workspaceInspectorRuntimeScopeMatches(requestScope, workspaceInspectorScopeRef.current)) return
      const message = error instanceof Error ? error.message : t('chatFileOpenFailed')
      addToast({ sessionId: currentSessionId ?? '', title: t('chatFileOpenFailedTitle'), status: 'error', message })
    }
  }, [addToast, chatFileRequestIdRef, currentSessionId, currentToolProjectId, currentToolProjectIdRef, currentToolProjectPath, requestWorkspaceInspector, workspaceInspectorScopeRef])

  return { openLocalFilePathFromChat }
}
