import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  GitBranch,
  GitFork,
  GitGraph,
  GitMerge,
  Loader2,
  MessageSquarePlus,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import {
  createGitBranch,
  getGitBranches,
  getGitWorktrees,
  pruneGitWorktreesApi,
  removeGitWorktreeApi,
  type GitWorktreeApiError,
} from '@/components/workspace/workspace-api'
import type {
  GitBranchSummary,
  GitStatusResponse,
  GitWorktreeInfo,
} from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useWorktreeSettings } from '@/lib/worktree-settings'
import { showPrompt } from '@/components/ui/prompt-dialog'
import { showAlert, showConfirm } from '@/components/ui/confirm-dialog'

type GitBranchMenuProps = {
  projectId: string
  worktreePath?: string
  currentBranch?: string
  dirtyCount?: number
  className?: string
  style?: CSSProperties
  openChangesClassName?: string
  initialTab?: 'branches' | 'worktrees'
  onCheckout: (branch: string) => Promise<void>
  onCreated?: (status: GitStatusResponse) => void
  onOpenGraph?: () => void
  onOpenChanges?: () => void
  onCreateWorktree?: () => void
  onStartWorktreeSession?: (worktree: GitWorktreeInfo) => void
  onOpenWorktreeSession?: (sessionId: string) => void
  onMergeWorktree?: (worktree: GitWorktreeInfo) => void
  onWorktreeChanged?: () => void
}

function samePathLoose(a?: string, b?: string) {
  if (!a || !b) return false
  return a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()
}

export function GitBranchMenu({
  projectId,
  worktreePath,
  currentBranch,
  dirtyCount = 0,
  className,
  style,
  openChangesClassName,
  initialTab = 'branches',
  onCheckout,
  onCreated,
  onOpenGraph,
  onOpenChanges,
  onCreateWorktree,
  onStartWorktreeSession,
  onOpenWorktreeSession,
  onMergeWorktree,
  onWorktreeChanged,
}: GitBranchMenuProps) {
  const searchRef = useRef<HTMLInputElement>(null)
  const worktreeSettings = useWorktreeSettings()
  const showWorktreesTab = worktreeSettings.enabled || Boolean(worktreePath)
  const [tab, setTab] = useState<'branches' | 'worktrees'>(showWorktreesTab ? initialTab : 'branches')
  const activeTab = showWorktreesTab ? tab : 'branches'
  const [query, setQuery] = useState('')
  const [branches, setBranches] = useState<GitBranchSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [busyBranch, setBusyBranch] = useState<string>()

  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([])
  const [worktreesLoading, setWorktreesLoading] = useState(false)
  const [worktreesError, setWorktreesError] = useState<string>()
  const [busyWorktreePath, setBusyWorktreePath] = useState<string>()
  const [pruning, setPruning] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(undefined)
    try {
      const payload = worktreePath
        ? await getGitBranches(projectId, worktreePath)
        : await getGitBranches(projectId)
      setBranches(payload.branches)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('gitBranchesFailed'))
    } finally {
      setLoading(false)
    }
  }, [projectId, worktreePath])

  const refreshWorktrees = useCallback(async () => {
    setWorktreesLoading(true)
    setWorktreesError(undefined)
    try {
      const payload = await getGitWorktrees(projectId)
      setWorktrees(payload.worktrees)
    } catch (err) {
      setWorktreesError(err instanceof Error ? err.message : t('gitWorktreeLoadFailed'))
    } finally {
      setWorktreesLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh()
      if (activeTab === 'branches') searchRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh, activeTab])

  useEffect(() => {
    if (activeTab !== 'worktrees') return
    const timer = window.setTimeout(() => {
      void refreshWorktrees()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [activeTab, refreshWorktrees])

  const visibleBranches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return branches
    return branches.filter((branch) => branch.name.toLowerCase().includes(needle))
  }, [branches, query])

  const hasPrunable = useMemo(
    () => worktrees.some((wt) => !wt.isMain && (wt.prunable || !wt.exists)),
    [worktrees],
  )

  const extraWorktreeCount = useMemo(
    () => worktrees.filter((wt) => !wt.isMain).length,
    [worktrees],
  )

  const handleCheckout = useCallback(async (branch: GitBranchSummary) => {
    if (branch.current || busyBranch) return
    setBusyBranch(branch.name)
    try {
      await onCheckout(branch.name)
      await refresh()
    } finally {
      setBusyBranch(undefined)
    }
  }, [busyBranch, onCheckout, refresh])

  const handleCreateBranch = useCallback(async () => {
    const branch = await showPrompt({
      title: t('createBranchTitle'),
      description: t('createBranchDescription'),
      placeholder: t('createBranchPlaceholder'),
      confirmLabel: t('createAndCheckoutBranch'),
      cancelLabel: t('cancel'),
    })
    if (!branch) return
    setBusyBranch(branch)
    try {
      const status = await createGitBranch(projectId, branch, worktreePath)
      onCreated?.(status)
      await refresh()
    } catch (err) {
      void showAlert(err instanceof Error ? err.message : t('gitCheckoutFailed'))
    } finally {
      setBusyBranch(undefined)
    }
  }, [onCreated, projectId, worktreePath, refresh])

  const handleRemoveWorktree = useCallback(async (wt: GitWorktreeInfo) => {
    if (wt.isMain || busyWorktreePath) return
    const label = wt.branch || wt.path
    const confirmed = await showConfirm({
      title: t('gitWorktreeRemoveTitle'),
      description: t('gitWorktreeRemoveConfirm', { branch: label, path: wt.path }),
      confirmLabel: t('gitWorktreeRemove'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!confirmed) return

    setBusyWorktreePath(wt.path)
    try {
      await removeGitWorktreeApi(projectId, wt.path, { deleteBranch: wt.managed })
      await refreshWorktrees()
      onWorktreeChanged?.()
    } catch (err) {
      const apiErr = err as GitWorktreeApiError
      if (apiErr?.code === 'WORKTREE_DIRTY_OR_UNMERGED') {
        const forceConfirmed = await showConfirm({
          title: t('gitWorktreeRemoveTitle'),
          description: t('gitWorktreeRemoveForceConfirm', {
            branch: apiErr.branch || label,
            dirty: String(apiErr.dirtyCount ?? 0),
            unmerged: String(apiErr.unmergedCommits ?? 0),
          }),
          confirmLabel: t('gitWorktreeRemoveForceAction'),
          cancelLabel: t('cancel'),
          variant: 'destructive',
        })
        if (forceConfirmed) {
          try {
            await removeGitWorktreeApi(projectId, wt.path, { force: true, deleteBranch: wt.managed })
            await refreshWorktrees()
            onWorktreeChanged?.()
          } catch (forceErr) {
            void showAlert(forceErr instanceof Error ? forceErr.message : t('gitWorktreeRemoveFailed'))
          }
        }
      } else {
        void showAlert(err instanceof Error ? err.message : t('gitWorktreeRemoveFailed'))
      }
    } finally {
      setBusyWorktreePath(undefined)
    }
  }, [busyWorktreePath, onWorktreeChanged, projectId, refreshWorktrees])

  const handlePruneWorktrees = useCallback(async () => {
    if (pruning) return
    setPruning(true)
    try {
      const result = await pruneGitWorktreesApi(projectId)
      setWorktrees(result.worktrees)
      onWorktreeChanged?.()
    } catch (err) {
      void showAlert(err instanceof Error ? err.message : t('gitWorktreeLoadFailed'))
    } finally {
      setPruning(false)
    }
  }, [onWorktreeChanged, projectId, pruning])

  return (
    <div className={cn('quickforge-menu-in absolute left-0 top-10 z-40 w-[340px] origin-top-left overflow-hidden rounded-2xl border border-border bg-popover shadow-quickforge', className)} style={style} onClick={(event) => event.stopPropagation()}>
      {showWorktreesTab ? (
        <div className="flex items-center gap-1 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-2">
          <button
            type="button"
            className={cn(
              'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
              activeTab === 'branches' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setTab('branches')}
          >
            <GitBranch className="size-3.5" />
            <span>{t('gitBranchesTab')}</span>
          </button>
          <button
            type="button"
            className={cn(
              'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
              activeTab === 'worktrees' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setTab('worktrees')}
          >
            <GitFork className="size-3.5" />
            <span>{t('gitWorktrees')}</span>
            {extraWorktreeCount > 0 ? (
              <span className="rounded-full bg-background px-1.5 text-[10px] text-muted-foreground">{extraWorktreeCount}</span>
            ) : null}
          </button>
        </div>
      ) : null}

      {activeTab === 'branches' ? (
        <>
          <div className="border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('searchBranches')}
                className="h-9 rounded-xl border-transparent bg-muted/50 pl-9 text-sm shadow-none"
              />
            </div>
          </div>

          {onOpenChanges ? (
            <button
              type="button"
              className={cn('flex w-full cursor-pointer items-center justify-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground', openChangesClassName)}
              onClick={onOpenChanges}
            >
              <span>{t('uncommittedChanges')}</span>
              <span>{t('filesCount', { count: dirtyCount })}</span>
            </button>
          ) : null}

          <div className="max-h-[340px] overflow-y-auto p-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 px-3 py-8 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                <span>{t('loading')}</span>
              </div>
            ) : error ? (
              <div className="rounded-xl px-3 py-4 text-sm text-muted-foreground">{error}</div>
            ) : visibleBranches.length === 0 ? (
              <div className="rounded-xl px-3 py-4 text-sm text-muted-foreground">{t('noBranchesFound')}</div>
            ) : visibleBranches.map((branch) => {
              const active = branch.current || branch.name === currentBranch
              const busy = busyBranch === branch.name
              return (
                <button
                  key={`${branch.remote ? 'remote' : 'local'}:${branch.name}`}
                  type="button"
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors',
                    active ? 'bg-muted font-medium text-foreground' : 'cursor-pointer text-[color-mix(in_oklab,var(--foreground)_85%,transparent)] hover:bg-muted hover:text-foreground',
                  )}
                  onClick={() => void handleCheckout(branch)}
                  disabled={active || Boolean(busyBranch)}
                  title={branch.name}
                >
                  {busy ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <GitBranch className={cn('size-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} />}
                  <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                  {active ? <span className="text-xs text-muted-foreground">{t('currentBranch')}</span> : null}
                </button>
              )
            })}
          </div>

          {onCreated || onOpenGraph ? (
            <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] p-2">
              {onCreated ? (
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted"
                  onClick={() => void handleCreateBranch()}
                  disabled={Boolean(busyBranch)}
                >
                  <Plus className="size-4 text-muted-foreground" />
                  <span>{t('createAndCheckoutBranchEllipsis')}</span>
                </button>
              ) : null}
              {onOpenGraph ? (
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted"
                  onClick={onOpenGraph}
                >
                  <GitGraph className="size-4 text-muted-foreground" />
                  <span>{t('gitGraph')}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="max-h-[360px] overflow-y-auto p-2">
            {worktreesLoading ? (
              <div className="flex items-center justify-center gap-2 px-3 py-8 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                <span>{t('loading')}</span>
              </div>
            ) : worktreesError ? (
              <div className="rounded-xl px-3 py-4 text-sm text-muted-foreground">{worktreesError}</div>
            ) : worktrees.length === 0 ? (
              <div className="rounded-xl px-3 py-4 text-sm text-muted-foreground">{t('gitWorktreeEmpty')}</div>
            ) : (
              <div className="space-y-1">
                {worktrees.map((wt) => {
                  const isActive = wt.isMain ? !worktreePath : samePathLoose(wt.path, worktreePath)
                  const isBusy = busyWorktreePath === wt.path
                  const branchLabel = wt.branch || (wt.detached ? `HEAD ${wt.head.slice(0, 7)}` : wt.path)
                  const linkedSessions = wt.sessions ?? []
                  return (
                    <div
                      key={wt.path}
                      className={cn(
                        'group rounded-xl px-3 py-2.5 transition-colors',
                        isActive ? 'bg-muted' : 'hover:bg-muted',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        {wt.isMain ? (
                          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <GitFork className={cn('size-3.5 shrink-0', isActive ? 'text-foreground' : 'text-muted-foreground')} />
                        )}
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={wt.path}>
                          {branchLabel}
                        </span>
                        <span className="shrink-0 rounded-md bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {wt.isMain
                            ? t('gitWorktreeMain')
                            : !wt.exists
                              ? t('gitWorktreeMissing')
                              : wt.managed
                                ? t('gitWorktreeManaged')
                                : t('gitWorktreeExternal')}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-5 text-[11px] text-muted-foreground">
                        {wt.dirtyCount > 0 ? <span>{t('gitWorktreeDirtyBadge', { count: wt.dirtyCount })}</span> : null}
                        {!wt.isMain && wt.ahead > 0 ? <span>{t('gitWorktreeAheadBadge', { count: wt.ahead })}</span> : null}
                        {!wt.isMain && wt.behind > 0 ? <span>{t('gitWorktreeBehindBadge', { count: wt.behind })}</span> : null}
                        <span className="min-w-0 truncate opacity-75" title={wt.path}>{wt.path}</span>
                      </div>

                      {linkedSessions.length > 0 && onOpenWorktreeSession ? (
                        <div className="mt-1.5 flex flex-wrap gap-1 pl-5">
                          {linkedSessions.slice(0, 2).map((session) => (
                            <button
                              key={session.id}
                              type="button"
                              className="max-w-[200px] truncate rounded-md bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                              onClick={() => onOpenWorktreeSession(session.id)}
                              title={session.title}
                            >
                              {session.title}
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {!wt.isMain ? (
                        <div className="mt-2 flex items-center gap-1 pl-5">
                          {wt.exists && onStartWorktreeSession ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                              onClick={() => onStartWorktreeSession(wt)}
                              disabled={isBusy}
                            >
                              <MessageSquarePlus className="size-3" />
                              <span>{t('gitWorktreeStartSession')}</span>
                            </button>
                          ) : null}
                          {wt.exists && wt.branch && onMergeWorktree ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                              onClick={() => onMergeWorktree(wt)}
                              disabled={isBusy}
                            >
                              <GitMerge className="size-3" />
                              <span>{t('gitWorktreeMerge')}</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => void handleRemoveWorktree(wt)}
                            disabled={isBusy}
                            title={t('gitWorktreeRemove')}
                          >
                            {isBusy ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                            <span>{t('gitWorktreeRemove')}</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="border-t-[0.5px] border-[color-mix(in_oklab,var(--border)_34%,transparent)] p-2">
            {onCreateWorktree ? (
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted"
                onClick={onCreateWorktree}
              >
                <Plus className="size-4 text-muted-foreground" />
                <span>{t('gitWorktreeNewEllipsis')}</span>
              </button>
            ) : null}
            {hasPrunable ? (
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={() => void handlePruneWorktrees()}
                disabled={pruning}
              >
                {pruning ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                <span>{t('gitWorktreePrune')}</span>
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
