import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, GitFork, GitMerge, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  createGitWorktreeApi,
  getGitBranches,
  mergeGitWorktreeApi,
  type GitWorktreeApiError,
} from '@/components/workspace/workspace-api'
import type {
  GitBranchSummary,
  GitWorktreeCreateResponse,
  GitWorktreeMergeResponse,
} from '@/components/workspace/workspace-types'
import { t, type AppTextKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useWorktreeSettings } from '@/lib/worktree-settings'

type GitWorktreeCreateDialogProps = {
  open: boolean
  projectId: string
  defaultBaseBranch?: string
  onClose: () => void
  onCreated: (result: GitWorktreeCreateResponse) => void
}

export function GitWorktreeCreateDialog({
  open,
  projectId,
  defaultBaseBranch,
  onClose,
  onCreated,
}: GitWorktreeCreateDialogProps) {
  const titleId = useId()
  const worktreeSettings = useWorktreeSettings()
  const [branch, setBranch] = useState('')
  const [baseBranch, setBaseBranch] = useState(defaultBaseBranch || '')
  const [branches, setBranches] = useState<GitBranchSummary[]>([])
  const [loadingBranches, setLoadingBranches] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setLoadingBranches(true)
      void getGitBranches(projectId)
        .then((res) => {
          if (cancelled) return
          setBranches(res.branches)
          if (!defaultBaseBranch && res.current) setBaseBranch(res.current)
        })
        .catch(() => {
          if (!cancelled) setBranches([])
        })
        .finally(() => {
          if (!cancelled) setLoadingBranches(false)
        })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, projectId, defaultBaseBranch])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  if (!open) return null

  const localBranches = branches.filter((item) => !item.remote)

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const created = await createGitWorktreeApi(projectId, {
        branch: branch.trim() || undefined,
        baseBranch: baseBranch.trim() || undefined,
      })
      onCreated(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('gitWorktreeCreateFailed'))
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 px-6 py-8"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="quickforge-dialog-in w-full max-w-[440px] overflow-hidden rounded-2xl border border-border bg-popover shadow-quickforge">
        <div className="flex items-center justify-between border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <GitFork className="size-4 text-muted-foreground" />
            <h2 id={titleId} className="text-sm font-semibold text-foreground">{t('gitWorktreeCreateTitle')}</h2>
          </div>
          <Button variant="ghost" size="icon" className="size-7" onClick={onClose} disabled={busy} aria-label={t('close')}>
            <X className="size-4" />
          </Button>
        </div>

        <form onSubmit={(e) => { void handleSubmit(e) }} className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-muted-foreground">{t('gitWorktreeCreateDescription')}</p>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">{t('gitWorktreeBaseBranchLabel')}</label>
            <select
              value={baseBranch}
              onChange={(event) => setBaseBranch(event.target.value)}
              disabled={busy || loadingBranches}
              className="h-9 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-ring"
            >
              {localBranches.length === 0 && baseBranch ? (
                <option value={baseBranch}>{baseBranch}</option>
              ) : null}
              {localBranches.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.name}{item.current ? ` (${t('currentBranch')})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">{t('gitWorktreeBranchLabel')}</label>
            <Input
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder={worktreeSettings.branchPrefix === 'qf'
                ? t('gitWorktreeBranchPlaceholder')
                : `${worktreeSettings.branchPrefix}/wt-...`}
              disabled={busy}
              className="h-9 rounded-xl text-sm"
              autoFocus
            />
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{error}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <GitFork className="mr-1.5 size-3.5" />}
              {t('gitWorktreeCreateAction')}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

type GitWorktreeMergeError =
  | { kind: 'key'; key: AppTextKey; params?: Record<string, string | number> }
  | { kind: 'message'; text: string }

type GitWorktreeMergeErrorContext = {
  worktreePath: string
  worktreeBranch: string
}

/** 把合流失败的结构化错误码映射到 i18n 键；未识别的错误保留服务端原文。 */
function describeGitWorktreeMergeError(err: unknown, context: GitWorktreeMergeErrorContext): GitWorktreeMergeError {
  const apiErr = err as GitWorktreeApiError
  const code = apiErr?.code
  if (code === 'MERGE_CONFLICT' && apiErr.conflicts?.length) {
    return { kind: 'key', key: 'gitWorktreeMergeConflicts', params: { files: apiErr.conflicts.join(', ') } }
  }
  if (code === 'WORKTREE_HAS_UNCOMMITTED_CHANGES') {
    return { kind: 'key', key: 'gitWorktreeMergeDirtyWorktree', params: { count: apiErr.dirtyCount ?? 0 } }
  }
  if (code === 'WORKTREE_DIRTY') {
    return { kind: 'key', key: 'gitWorktreeMergeDirtyRemote', params: { count: apiErr.dirtyCount ?? 0 } }
  }
  if (code === 'MAIN_WORKSPACE_DIRTY') {
    return { kind: 'key', key: 'gitWorktreeMergeDirtyMain', params: { count: apiErr.dirtyCount ?? 0 } }
  }
  if (code === 'WORKTREE_DETACHED_HEAD') return { kind: 'key', key: 'gitWorktreeMergeWorktreeDetachedHead' }
  if (code === 'DETACHED_WORKTREE') return { kind: 'key', key: 'gitWorktreeMergeRemoteDetachedHead' }
  if (code === 'MAIN_DETACHED_HEAD') return { kind: 'key', key: 'gitWorktreeMergeMainDetachedHead' }
  if (code === 'SAME_BRANCH_MERGE') {
    return {
      kind: 'key',
      key: 'gitWorktreeMergeSameBranch',
      params: { branch: apiErr.branch || context.worktreeBranch },
    }
  }
  if (code === 'CANNOT_MERGE_MAIN_WORKTREE') return { kind: 'key', key: 'gitWorktreeMergeMainWorktree' }
  if (code === 'NOT_A_GIT_REPOSITORY') return { kind: 'key', key: 'gitWorktreeMergeNotGitRepository' }
  if (code === 'INVALID_WORKTREE_PATH') return { kind: 'key', key: 'gitWorktreeMergeInvalidWorktree' }
  if (code === 'WORKTREE_MISSING') {
    return { kind: 'key', key: 'gitWorktreeMergeWorktreeMissing', params: { path: context.worktreePath } }
  }
  if (err instanceof Error) return { kind: 'message', text: err.message }
  return { kind: 'key', key: 'gitWorktreeMergeFailed' }
}

function gitWorktreeMergeErrorText(error: GitWorktreeMergeError) {
  return error.kind === 'key' ? t(error.key, error.params) : error.text
}

type GitWorktreeMergeDialogProps = {
  open: boolean
  projectId: string
  worktreePath: string
  worktreeBranch: string
  defaultTargetBranch?: string
  onClose: () => void
  onMerged: (result: GitWorktreeMergeResponse) => void
}

export function GitWorktreeMergeDialog({
  open,
  projectId,
  worktreePath,
  worktreeBranch,
  defaultTargetBranch,
  onClose,
  onMerged,
}: GitWorktreeMergeDialogProps) {
  const titleId = useId()
  const worktreeSettings = useWorktreeSettings()
  const [targetBranch, setTargetBranch] = useState(defaultTargetBranch || '')
  const [branches, setBranches] = useState<GitBranchSummary[]>([])
  const [strategy, setStrategy] = useState<'merge' | 'squash'>(worktreeSettings.defaultMergeStrategy)
  const [commitMessage, setCommitMessage] = useState('')
  const [removeAfter, setRemoveAfter] = useState(worktreeSettings.removeAfterMerge)
  const [deleteBranchAfter, setDeleteBranchAfter] = useState(
    worktreeSettings.removeAfterMerge && worktreeSettings.deleteBranchAfterMerge,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<GitWorktreeMergeError | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void getGitBranches(projectId)
        .then((res) => {
          if (cancelled) return
          setBranches(res.branches)
          if (!defaultTargetBranch && res.current && res.current !== worktreeBranch) {
            setTargetBranch(res.current)
          }
        })
        .catch(() => {
          if (!cancelled) setBranches([])
        })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, projectId, defaultTargetBranch, worktreeBranch])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  if (!open) return null

  const targetCandidates = branches.filter((item) => !item.remote && item.name !== worktreeBranch)

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await mergeGitWorktreeApi(projectId, worktreePath, {
        targetBranch: targetBranch.trim() || undefined,
        strategy,
        commitMessage: commitMessage.trim() || undefined,
        removeAfter,
        deleteBranchAfter: removeAfter && deleteBranchAfter,
      })
      onMerged(result)
    } catch (err) {
      setError(describeGitWorktreeMergeError(err, { worktreePath, worktreeBranch }))
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 px-6 py-8"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="quickforge-dialog-in w-full max-w-[460px] overflow-hidden rounded-2xl border border-border bg-popover shadow-quickforge">
        <div className="flex items-center justify-between border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <GitMerge className="size-4 text-muted-foreground" />
            <h2 id={titleId} className="text-sm font-semibold text-foreground">{t('gitWorktreeMergeTitle')}</h2>
          </div>
          <Button variant="ghost" size="icon" className="size-7" onClick={onClose} disabled={busy} aria-label={t('close')}>
            <X className="size-4" />
          </Button>
        </div>

        <form onSubmit={(e) => { void handleSubmit(e) }} className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('gitWorktreeMergeDescription', { branch: worktreeBranch })}
          </p>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">{t('gitWorktreeMergeTargetLabel')}</label>
            <select
              value={targetBranch}
              onChange={(event) => setTargetBranch(event.target.value)}
              disabled={busy}
              className="h-9 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-ring"
            >
              {targetCandidates.length === 0 && targetBranch ? (
                <option value={targetBranch}>{targetBranch}</option>
              ) : null}
              {targetCandidates.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">{t('gitWorktreeMergeStrategyLabel')}</label>
            <div className="grid grid-cols-2 gap-2">
              {(['merge', 'squash'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={busy}
                  onClick={() => setStrategy(item)}
                  className={cn(
                    'rounded-xl border px-3 py-2 text-left text-xs transition-colors',
                    strategy === item
                      ? 'border-border bg-muted font-medium text-foreground'
                      : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {item === 'merge' ? t('gitWorktreeMergeStrategyMerge') : t('gitWorktreeMergeStrategySquash')}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">{t('gitWorktreeMergeMessageLabel')}</label>
            <Input
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder={`Merge ${worktreeBranch}`}
              disabled={busy}
              className="h-9 rounded-xl text-sm"
            />
          </div>

          <div className="space-y-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/30 px-3.5 py-2.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={removeAfter}
                onChange={(event) => setRemoveAfter(event.target.checked)}
                disabled={busy}
                className="size-3.5 rounded accent-foreground"
              />
              <span>{t('gitWorktreeMergeRemoveAfter')}</span>
            </label>
            {removeAfter ? (
              <label className="flex cursor-pointer items-center gap-2 pl-5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={deleteBranchAfter}
                  onChange={(event) => setDeleteBranchAfter(event.target.checked)}
                  disabled={busy}
                  className="size-3.5 rounded accent-foreground"
                />
                <span>{t('gitWorktreeMergeDeleteBranchAfter')}</span>
              </label>
            ) : null}
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{gitWorktreeMergeErrorText(error)}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <GitMerge className="mr-1.5 size-3.5" />}
              {t('gitWorktreeMergeAction')}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
