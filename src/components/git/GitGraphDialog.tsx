import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  CloudDownload,
  GitBranch,
  GitGraph,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GitBranchMenu } from '@/components/git/GitBranchMenu'
import {
  fetchGitRemote,
  getGitStatus,
  pullGitBranch,
  pushGitBranch,
} from '@/components/workspace/workspace-api'
import type { GitStatusResponse } from '@/components/workspace/workspace-types'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { GitWorkbenchTab } from '@/stores/git-store'
import { GitWorkbenchLocalChanges } from './GitWorkbenchLocalChanges'
import { GitWorkbenchLog } from './GitWorkbenchLog'

type GitGraphDialogProps = {
  projectId: string
  projectName: string
  worktreePath?: string
  initialTab?: GitWorkbenchTab
  status?: GitStatusResponse
  onStatusChange?: (status: GitStatusResponse) => void
  onCheckout?: (branch: string) => Promise<void>
  onCompleted?: (status: GitStatusResponse) => void
  onClose: () => void
}

type RemoteAction = 'fetch' | 'pull' | 'push'

/** IDEA 风格 Git 工作台弹窗：整合 Local Changes 树形勾选/常驻并排 Diff 与三栏联动 Git Log。 */
export function GitGraphDialog({
  projectId,
  projectName,
  worktreePath,
  initialTab = 'log',
  status: externalStatus,
  onStatusChange,
  onCheckout,
  onCompleted,
  onClose,
}: GitGraphDialogProps) {
  const [activeTab, setActiveTab] = useState<GitWorkbenchTab>(initialTab)
  const [statusOverride, setStatusOverride] = useState<GitStatusResponse | undefined>(undefined)
  const localStatus = statusOverride ?? externalStatus
  const [statusLoading, setStatusLoading] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [remoteBusy, setRemoteBusy] = useState<RemoteAction>()
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null)
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const statusSeqRef = useRef(0)
  const statusAbortRef = useRef<AbortController | null>(null)
  const noticeTimerRef = useRef<number | undefined>(undefined)

  useDialogFocusTrap(dialogRef)
  useModalIsolation(dialogRef)

  const showNotice = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setNotice({ text, tone })
    window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2600)
  }, [])

  useEffect(() => {
    return () => window.clearTimeout(noticeTimerRef.current)
  }, [])

  const refreshStatus = useCallback(async (force = true) => {
    if (typeof getGitStatus !== 'function') return
    statusAbortRef.current?.abort()
    const seq = statusSeqRef.current + 1
    statusSeqRef.current = seq
    const controller = new AbortController()
    statusAbortRef.current = controller
    setStatusLoading(true)
    try {
      const payload = await getGitStatus(projectId, controller.signal, { force, worktreePath })
      if (statusSeqRef.current !== seq) return
      setStatusOverride(payload)
      onStatusChange?.(payload)
    } catch (err: unknown) {
      if (statusSeqRef.current !== seq) return
      if (err instanceof DOMException && err.name === 'AbortError') return
    } finally {
      if (statusSeqRef.current === seq) setStatusLoading(false)
    }
  }, [onStatusChange, projectId, worktreePath])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshStatus(false)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      statusAbortRef.current?.abort()
    }
  }, [refreshStatus])

  useEffect(() => {
    if (!branchMenuOpen) return
    const closeMenu = () => setBranchMenuOpen(false)
    window.addEventListener('click', closeMenu)
    return () => window.removeEventListener('click', closeMenu)
  }, [branchMenuOpen])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (branchMenuOpen) {
        setBranchMenuOpen(false)
        return
      }
      onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [branchMenuOpen, onClose])

  const handleStatusUpdated = useCallback((nextStatus: GitStatusResponse) => {
    setStatusOverride(nextStatus)
    onStatusChange?.(nextStatus)
    setRefreshToken((value) => value + 1)
  }, [onStatusChange])

  const handleRefreshAll = useCallback(() => {
    void refreshStatus(true)
    setRefreshToken((value) => value + 1)
  }, [refreshStatus])

  const runRemoteAction = useCallback(async (action: RemoteAction) => {
    if (remoteBusy) return
    setRemoteBusy(action)
    try {
      let nextStatus: GitStatusResponse | undefined
      if (action === 'fetch' && typeof fetchGitRemote === 'function') {
        nextStatus = await fetchGitRemote(projectId, worktreePath)
        showNotice(t('gitWorkbenchFetchDone'))
      } else if (action === 'pull' && typeof pullGitBranch === 'function') {
        nextStatus = await pullGitBranch(projectId, worktreePath)
        showNotice(t('gitWorkbenchPullDone'))
      } else if (action === 'push' && typeof pushGitBranch === 'function') {
        nextStatus = await pushGitBranch(projectId, worktreePath)
        showNotice(t('gitOperationCompleted'))
      }
      if (nextStatus) {
        handleStatusUpdated(nextStatus)
        onCompleted?.(nextStatus)
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : t('gitOperationFailed'), 'error')
    } finally {
      setRemoteBusy(undefined)
    }
  }, [handleStatusUpdated, onCompleted, projectId, remoteBusy, showNotice, worktreePath])

  const dirtyCount = localStatus?.counts?.total ?? localStatus?.files?.length ?? 0

  return createPortal(
    <div
      className="quickforge-dialog-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm sm:p-5"
      onClick={(event) => (event.target === event.currentTarget ? onClose() : undefined)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="quickforge-dialog-panel-in flex qf-git-workbench h-[86vh] w-[92vw] max-w-[1560px] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-quickforge"
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-4">
          <GitGraph className="size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span id={titleId} className="truncate text-sm font-semibold text-foreground">
              {t('gitWorkbenchTitle')}
            </span>
            <span className="hidden truncate text-xs text-muted-foreground sm:inline">· {projectName}</span>
          </div>

          <div className="ml-1 inline-flex items-center rounded-lg bg-muted p-0.5" role="tablist" aria-label={t('gitWorkbenchTitle')}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'local'}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                activeTab === 'local'
                  ? 'border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              onClick={() => setActiveTab('local')}
            >
              <span>{t('gitWorkbenchTabLocal')}</span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{dirtyCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'log'}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                activeTab === 'log'
                  ? 'border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              onClick={() => setActiveTab('log')}
            >
              <span>{t('gitWorkbenchTabLog')}</span>
            </button>
          </div>

          {notice ? (
            <span
              className={cn(
                'hidden max-w-xs truncate rounded-md px-2 py-0.5 text-[11.5px] lg:inline-block',
                notice.tone === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground',
              )}
            >
              {notice.text}
            </span>
          ) : null}

          <div className="flex-1" />

          {localStatus?.branch && onCheckout ? (
            <div className="relative" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)]"
                onClick={() => setBranchMenuOpen((value) => !value)}
                aria-expanded={branchMenuOpen}
              >
                <GitBranch className="size-3.5 text-muted-foreground" />
                <span className="max-w-[160px] truncate">{localStatus.branch}</span>
                <ChevronDown className={cn('size-3 text-muted-foreground transition-transform', branchMenuOpen && 'rotate-180')} />
              </button>
              {branchMenuOpen ? (
                <GitBranchMenu
                  projectId={projectId}
                  worktreePath={worktreePath}
                  currentBranch={localStatus.branch}
                  dirtyCount={dirtyCount}
                  className="left-auto right-0 top-9"
                  onCheckout={async (branch) => {
                    await onCheckout(branch)
                    setBranchMenuOpen(false)
                    handleRefreshAll()
                  }}
                  onCreated={(nextStatus) => {
                    handleStatusUpdated(nextStatus)
                    onCompleted?.(nextStatus)
                    setBranchMenuOpen(false)
                  }}
                />
              ) : null}
            </div>
          ) : null}

          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => void runRemoteAction('fetch')}
            disabled={Boolean(remoteBusy)}
            aria-label={t('gitWorkbenchFetch')}
            title={t('gitWorkbenchFetch')}
          >
            {remoteBusy === 'fetch' ? <Loader2 className="size-3.5 animate-spin" /> : <CloudDownload className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => void runRemoteAction('pull')}
            disabled={Boolean(remoteBusy)}
            aria-label={t('gitWorkbenchPull')}
            title={t('gitWorkbenchPull')}
          >
            {remoteBusy === 'pull' ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowDownToLine className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => void runRemoteAction('push')}
            disabled={Boolean(remoteBusy)}
            aria-label={t('gitPushOnly')}
            title={t('gitPushOnly')}
          >
            {remoteBusy === 'push' ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowUpFromLine className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={handleRefreshAll}
            disabled={statusLoading}
            aria-label={t('refresh')}
            title={t('refresh')}
          >
            {statusLoading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={onClose}
            aria-label={t('close')}
            title={t('close')}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {activeTab === 'local' ? (
            <GitWorkbenchLocalChanges
              projectId={projectId}
              worktreePath={worktreePath}
              status={localStatus}
              loading={statusLoading}
              onStatusChange={handleStatusUpdated}
              onCompleted={onCompleted}
              onNotify={(text) => showNotice(text)}
            />
          ) : (
            <GitWorkbenchLog
              projectId={projectId}
              worktreePath={worktreePath}
              refreshToken={refreshToken}
              onNotify={(text) => showNotice(text)}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
