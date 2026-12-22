import { useCallback, useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { GitStatusResponse } from '@/components/workspace/workspace-types'
import { checkoutGitBranch, getGitStatus } from '@/components/workspace/workspace-api'
import { useGitStore } from '@/stores/git-store'
import { showAlert } from '@/components/ui/confirm-dialog'
import { isCurrentProjectRequest } from '@/lib/project-request-guard'
import { shouldRefreshTitleGitStatusOnToolEnd } from '@/lib/title-git-status-refresh'
import { subscribeToAgentEvents } from '@/lib/server-agent'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import type { useTaskToasts } from './useTaskToasts'

/** Git 域 UI 状态已迁入 useGitStore（zustand）。
 *  本 hook 保留为兼容层：字段与旧实现完全一致（含 useState 风格的
 *  Dispatch<SetStateAction<T>> setter 签名），App.tsx 接线不变；
 *  action 引用恒定，等价于旧 useState setter 的稳定引用。
 *
 *  注意：titleGitStatus 的 fetch、SSE 工具结束 400ms debounce 与请求守卫
 *  （titleGitRequestIdRef / titleGitAbortRef）是有副作用的 ref 逻辑，
 *  不进 store 响应式状态，仍由本 hook 以 useRef 创建并经参数传递
 *  （useAppGit 的副作用链与 App.tsx 的项目切换中止 effect 依赖它们）。
 */
export function useAppGitState() {
  const titleGitStatus = useGitStore((s) => s.titleGitStatus)
  const setTitleGitStatus = useGitStore((s) => s.setTitleGitStatus)
  const branchMenuOpen = useGitStore((s) => s.branchMenuOpen)
  const setBranchMenuOpen = useGitStore((s) => s.setBranchMenuOpen)
  const gitToolsExpanded = useGitStore((s) => s.gitToolsExpanded)
  const setGitToolsExpanded = useGitStore((s) => s.setGitToolsExpanded)
  const gitCommitDialogOpen = useGitStore((s) => s.gitCommitDialogOpen)
  const setGitCommitDialogOpen = useGitStore((s) => s.setGitCommitDialogOpen)
  const gitGraphOpen = useGitStore((s) => s.gitGraphOpen)
  const setGitGraphOpen = useGitStore((s) => s.setGitGraphOpen)
  const gitWorkbenchTab = useGitStore((s) => s.gitWorkbenchTab)
  const setGitWorkbenchTab = useGitStore((s) => s.setGitWorkbenchTab)
  const titleGitRequestIdRef = useRef(0)
  const titleGitAbortRef = useRef<AbortController | null>(null)
  return { titleGitStatus, setTitleGitStatus, titleGitRequestIdRef, titleGitAbortRef, branchMenuOpen, setBranchMenuOpen, gitToolsExpanded, setGitToolsExpanded, gitCommitDialogOpen, setGitCommitDialogOpen, gitGraphOpen, setGitGraphOpen, gitWorkbenchTab, setGitWorkbenchTab }
}

type GitState = ReturnType<typeof useAppGitState>
type GitOptions = GitState & {
  projectId: string | undefined
  worktreePath?: string
  currentSessionId: string | undefined
  currentSessionIdRef: RefObject<string | undefined>
  currentToolProjectIdRef: RefObject<string | undefined>
  addToast: ReturnType<typeof useTaskToasts>['addToast']
}

// The shared project-scope invalidation effect remains owned by MainApp.
export function useAppGit({ projectId, worktreePath, currentSessionId, currentSessionIdRef, currentToolProjectIdRef, addToast, titleGitRequestIdRef, titleGitAbortRef, setTitleGitStatus, setBranchMenuOpen }: GitOptions) {
  const refreshTitleGitStatus = useCallback(async (force = false) => {
    const requestId = titleGitRequestIdRef.current + 1
    titleGitRequestIdRef.current = requestId
    titleGitAbortRef.current?.abort()
    const controller = new AbortController()
    titleGitAbortRef.current = controller
    if (!projectId) {
      setTitleGitStatus(undefined)
      return undefined
    }
    try {
      const status = worktreePath
        ? await getGitStatus(projectId, controller.signal, { force, worktreePath })
        : await getGitStatus(projectId, controller.signal, { force })
      if (!isCurrentProjectRequest({ projectId, requestId }, currentToolProjectIdRef.current, titleGitRequestIdRef.current)) return undefined
      setTitleGitStatus(status)
      return status
    } catch (error) {
      if (controller.signal.aborted) return undefined
      if (!isCurrentProjectRequest({ projectId, requestId }, currentToolProjectIdRef.current, titleGitRequestIdRef.current)) return undefined
      logger.warn('Failed to refresh title git status:', error)
      setTitleGitStatus(undefined)
      return undefined
    } finally {
      if (titleGitAbortRef.current === controller) titleGitAbortRef.current = null
    }
  }, [projectId, worktreePath, currentToolProjectIdRef, titleGitRequestIdRef, titleGitAbortRef, setTitleGitStatus])

  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshTitleGitStatus() }, 0)
    return () => window.clearTimeout(timer)
  }, [refreshTitleGitStatus])

  useEffect(() => {
    let refreshTimer: number | undefined
    const unsubscribe = subscribeToAgentEvents((event) => {
      if (!shouldRefreshTitleGitStatusOnToolEnd(
        event,
        currentSessionIdRef.current,
        currentToolProjectIdRef.current,
      )) return

      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined
        void refreshTitleGitStatus(true)
      }, 400)
    })

    return () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      unsubscribe()
    }
  }, [currentSessionId, currentSessionIdRef, currentToolProjectIdRef, refreshTitleGitStatus])

  const handleCheckoutTitleBranch = useCallback(async (branch: string) => {
    if (!projectId) return
    const requestId = titleGitRequestIdRef.current + 1
    titleGitRequestIdRef.current = requestId
    try {
      const status = await checkoutGitBranch(projectId, branch, worktreePath)
      if (!isCurrentProjectRequest({ projectId, requestId }, currentToolProjectIdRef.current, titleGitRequestIdRef.current)) return
      setTitleGitStatus(status)
      setBranchMenuOpen(false)
      addToast({
        sessionId: currentSessionId ?? '',
        title: t('gitBranchSwitched'),
        status: 'idle',
        message: branch,
      })
    } catch (error) {
      if (!isCurrentProjectRequest({ projectId, requestId }, currentToolProjectIdRef.current, titleGitRequestIdRef.current)) return
      logger.error('Failed to checkout git branch:', error)
      void showAlert(error instanceof Error ? error.message : t('gitCheckoutFailed'))
      throw error
    }
  }, [addToast, currentSessionId, projectId, worktreePath, currentToolProjectIdRef, titleGitRequestIdRef, setTitleGitStatus, setBranchMenuOpen])

  const handleBranchCreated = useCallback((status: GitStatusResponse) => {
    setTitleGitStatus(status)
    setBranchMenuOpen(false)
    addToast({
      sessionId: currentSessionId ?? '',
      title: t('gitBranchCreated'),
      status: 'idle',
      message: status.branch ?? '',
    })
  }, [addToast, currentSessionId, setTitleGitStatus, setBranchMenuOpen])

  const handleGitOperationCompleted = useCallback((status: GitStatusResponse) => {
    setTitleGitStatus(status)
    addToast({
      sessionId: currentSessionId ?? '',
      title: t('gitOperationCompleted'),
      status: 'idle',
      message: status.branch ?? '',
    })
  }, [addToast, currentSessionId, setTitleGitStatus])
  return { refreshTitleGitStatus, handleCheckoutTitleBranch, handleBranchCreated, handleGitOperationCompleted }
}

export function useAppGitMenu({ branchMenuOpen, setBranchMenuOpen }: Pick<GitState, 'branchMenuOpen' | 'setBranchMenuOpen'>) {
  useEffect(() => {
    if (!branchMenuOpen) return
    const closeMenu = () => setBranchMenuOpen(false)
    window.addEventListener('click', closeMenu)
    window.addEventListener('blur', closeMenu)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('blur', closeMenu)
    }
  }, [branchMenuOpen, setBranchMenuOpen])
}
