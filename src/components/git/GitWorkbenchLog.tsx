import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, PanelLeft, Search } from 'lucide-react'
import {
  getGitBranches,
  getGitCommitDetail,
  getGitCommitFileDiff,
  getGitLog,
  getGitWorktrees,
} from '@/components/workspace/workspace-api'
import type {
  GitBranchSummary,
  GitCommitDetailFile,
  GitCommitDetailResponse,
  GitCommitFileDiffResponse,
  GitLogCommit,
  GitLogDecoration,
  GitWorktreeInfo,
} from '@/components/workspace/workspace-types'
import { getDateLocale, t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { GitLogGraphCell } from './GitLogGraphSvg'
import { GitWorkbenchDiffPane } from './GitWorkbenchDiffPane'
import { GitWorkbenchLogBranches } from './GitWorkbenchLogBranches'
import { GitWorkbenchLogDetail } from './GitWorkbenchLogDetail'
import { commitGraphWidth, computeCommitGraphRows } from './git-log-graph-layout'

type GitWorkbenchLogProps = {
  projectId: string
  worktreePath?: string
  refreshToken: number
  onNotify?: (message: string) => void
}

const LOG_PAGE_SIZE = 100

function formatCommitDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(getDateLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function decorationPillClass(decoration: GitLogDecoration) {
  if (decoration.type === 'head') return 'qf-git-ref-head'
  if (decoration.type === 'tag') return 'qf-git-ref-tag'
  if (decoration.type === 'remote') return 'qf-git-ref-remote'
  return 'qf-git-ref-branch'
}

/** IDEA 风格三栏联动 Git Log：左侧分支/Worktree 树 + 中间多轨彩色 DAG 与历史 Diff 抽屉 + 右侧改动文件与提交详情。 */
export function GitWorkbenchLog({
  projectId,
  worktreePath,
  refreshToken,
  onNotify,
}: GitWorkbenchLogProps) {
  const [branchesVisible, setBranchesVisible] = useState(true)
  const [branches, setBranches] = useState<GitBranchSummary[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([])

  const [selectedBranch, setSelectedBranch] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [authorFilter, setAuthorFilter] = useState<string>()

  const [commits, setCommits] = useState<GitLogCommit[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string>()

  const [selectedHash, setSelectedHash] = useState<string>()
  const [detailResult, setDetailResult] = useState<{
    hash: string
    detail?: GitCommitDetailResponse
    error?: string
  }>()

  const [historyDiffState, setHistoryDiffState] = useState<{
    open: boolean
    commitHash?: string
    file?: GitCommitDetailFile
    diff?: GitCommitFileDiffResponse
    loading: boolean
    error?: string
  }>({ open: false, loading: false })

  const logSeqRef = useRef(0)
  const logAbortRef = useRef<AbortController | null>(null)
  const detailSeqRef = useRef(0)
  const detailAbortRef = useRef<AbortController | null>(null)
  const historyDiffSeqRef = useRef(0)
  const historyDiffAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 200)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    const controller = new AbortController()
    if (typeof getGitBranches === 'function') {
      void getGitBranches(projectId, worktreePath, controller.signal)
        .then((payload) => {
          if (controller.signal.aborted) return
          setBranches(payload.branches ?? [])
          setTags(payload.tags ?? [])
        })
        .catch(() => undefined)
    }
    if (typeof getGitWorktrees === 'function') {
      void getGitWorktrees(projectId, controller.signal)
        .then((payload) => {
          if (controller.signal.aborted) return
          setWorktrees(payload.worktrees ?? [])
        })
        .catch(() => undefined)
    }
    return () => controller.abort()
  }, [projectId, refreshToken, worktreePath])

  const loadCommits = useCallback(async (append: boolean, skipOffset: number) => {
    logAbortRef.current?.abort()
    const seq = logSeqRef.current + 1
    logSeqRef.current = seq
    const controller = new AbortController()
    logAbortRef.current = controller

    if (append) setLoadingMore(true)
    else {
      setLoading(true)
      setError(undefined)
    }

    try {
      const payload = await getGitLog(projectId, worktreePath, {
        branch: selectedBranch,
        author: authorFilter,
        search: debouncedSearch || undefined,
        skip: skipOffset,
        limit: LOG_PAGE_SIZE,
        signal: controller.signal,
      })
      if (logSeqRef.current !== seq) return
      const nextCommits = payload.commits ?? []
      setCommits((prev) => (append ? [...prev, ...nextCommits] : nextCommits))
      setHasMore(Boolean(payload.hasMore))
    } catch (err: unknown) {
      if (logSeqRef.current !== seq) return
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(err instanceof Error ? err.message : t('gitGraphFailed'))
    } finally {
      if (logSeqRef.current === seq) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [authorFilter, debouncedSearch, projectId, selectedBranch, worktreePath])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCommits(false, 0)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      logAbortRef.current?.abort()
    }
  }, [loadCommits, refreshToken])

  const effectiveSelectedHash = useMemo(() => {
    if (selectedHash && commits.some((commit) => commit.hash === selectedHash)) return selectedHash
    return commits[0]?.hash
  }, [commits, selectedHash])

  useEffect(() => {
    detailAbortRef.current?.abort()
    historyDiffAbortRef.current?.abort()

    if (!effectiveSelectedHash || typeof getGitCommitDetail !== 'function') {
      detailSeqRef.current += 1
      return
    }
    const seq = detailSeqRef.current + 1
    detailSeqRef.current = seq
    const controller = new AbortController()
    detailAbortRef.current = controller

    void getGitCommitDetail(projectId, effectiveSelectedHash, worktreePath, controller.signal)
      .then((detail) => {
        if (detailSeqRef.current !== seq) return
        setDetailResult({ hash: effectiveSelectedHash, detail })
      })
      .catch((err: unknown) => {
        if (detailSeqRef.current !== seq) return
        if (err instanceof DOMException && err.name === 'AbortError') return
        setDetailResult({
          hash: effectiveSelectedHash,
          error: err instanceof Error ? err.message : t('gitWorkbenchDetailFailed'),
        })
      })

    return () => {
      controller.abort()
    }
  }, [effectiveSelectedHash, projectId, worktreePath])

  const detailLoading = Boolean(effectiveSelectedHash && typeof getGitCommitDetail === 'function' && detailResult?.hash !== effectiveSelectedHash)
  const currentDetail = effectiveSelectedHash && detailResult?.hash === effectiveSelectedHash ? detailResult.detail : undefined
  const currentDetailError = effectiveSelectedHash && detailResult?.hash === effectiveSelectedHash ? detailResult.error : undefined
  const historyDiffOpen = Boolean(historyDiffState.open && historyDiffState.commitHash === effectiveSelectedHash)

  const handleOpenHistoryFileDiff = useCallback((file: GitCommitDetailFile) => {
    if (!effectiveSelectedHash || typeof getGitCommitFileDiff !== 'function') return
    historyDiffAbortRef.current?.abort()
    const seq = historyDiffSeqRef.current + 1
    historyDiffSeqRef.current = seq
    const controller = new AbortController()
    historyDiffAbortRef.current = controller
    setHistoryDiffState({ open: true, commitHash: effectiveSelectedHash, file, loading: true })

    void getGitCommitFileDiff(projectId, effectiveSelectedHash, file.path, worktreePath, controller.signal)
      .then((diff) => {
        if (historyDiffSeqRef.current !== seq) return
        setHistoryDiffState({ open: true, commitHash: effectiveSelectedHash, file, diff, loading: false })
      })
      .catch((err: unknown) => {
        if (historyDiffSeqRef.current !== seq) return
        if (err instanceof DOMException && err.name === 'AbortError') return
        setHistoryDiffState({
          open: true,
          commitHash: effectiveSelectedHash,
          file,
          loading: false,
          error: err instanceof Error ? err.message : t('workspaceLoadFailed'),
        })
      })
  }, [effectiveSelectedHash, projectId, worktreePath])

  const { rows: graphRows, maxLanes } = useMemo(() => computeCommitGraphRows(commits), [commits])
  const graphWidth = useMemo(() => commitGraphWidth(maxLanes), [maxLanes])

  const knownAuthors = useMemo(() => {
    const unique = new Set<string>()
    for (const commit of commits) {
      if (commit.author) unique.add(commit.author)
    }
    return [...unique]
  }, [commits])

  const cycleAuthorFilter = useCallback(() => {
    if (knownAuthors.length === 0) {
      setAuthorFilter(undefined)
      return
    }
    if (!authorFilter) {
      setAuthorFilter(knownAuthors[0])
      return
    }
    const index = knownAuthors.indexOf(authorFilter)
    if (index < 0 || index === knownAuthors.length - 1) setAuthorFilter(undefined)
    else setAuthorFilter(knownAuthors[index + 1])
  }, [authorFilter, knownAuthors])

  const hasFilters = selectedBranch !== 'all' || Boolean(authorFilter) || Boolean(searchInput.trim())
  const historyDiffPayload = historyDiffState.diff
    ? {
        ...historyDiffState.diff,
        additions: historyDiffState.file?.additions,
        deletions: historyDiffState.file?.deletions,
        leftLabel: historyDiffState.diff.parentHash ? historyDiffState.diff.parentHash.slice(0, 7) : t('gitWorkbenchRootCommit'),
        rightLabel: historyDiffState.diff.shortHash,
      }
    : undefined

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {branchesVisible ? (
        <GitWorkbenchLogBranches
          branches={branches}
          tags={tags}
          worktrees={worktrees}
          selectedBranch={selectedBranch}
          onSelectBranch={(branch) => setSelectedBranch(branch)}
        />
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-[color-mix(in_oklab,var(--border)_60%,transparent)]">
        <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-2">
          <button
            type="button"
            className={cn(
              'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
              branchesVisible && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground',
            )}
            onClick={() => setBranchesVisible((value) => !value)}
            aria-label={t('gitWorkbenchToggleBranches')}
            title={t('gitWorkbenchToggleBranches')}
          >
            <PanelLeft className="size-3.5" />
          </button>

          <div className="relative flex w-56 max-w-[40%] items-center">
            <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
            <input
              type="text"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t('gitWorkbenchSearchCommits')}
              aria-label={t('gitWorkbenchSearchCommits')}
              className="h-7 w-full rounded-md border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>

          <button
            type="button"
            className={cn(
              'inline-flex h-6 items-center rounded-md border border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-2 text-[11.5px] transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)]',
              selectedBranch !== 'all' ? 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground' : 'text-muted-foreground',
            )}
            onClick={() => setSelectedBranch('all')}
          >
            {t('gitWorkbenchBranchChip', { value: selectedBranch === 'all' ? t('gitWorkbenchAllBranches') : selectedBranch })}
          </button>

          <button
            type="button"
            className={cn(
              'inline-flex h-6 items-center rounded-md border border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-2 text-[11.5px] transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)]',
              authorFilter ? 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground' : 'text-muted-foreground',
            )}
            onClick={cycleAuthorFilter}
          >
            {t('gitWorkbenchAuthorChip', { value: authorFilter || t('gitWorkbenchAllBranches') })}
          </button>

          {hasFilters ? (
            <button
              type="button"
              className="inline-flex h-6 items-center rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
              onClick={() => {
                setSelectedBranch('all')
                setAuthorFilter(undefined)
                setSearchInput('')
              }}
            >
              {t('gitWorkbenchClearFilters')}
            </button>
          ) : null}

          <span className="ml-auto shrink-0 pr-1 text-[11px] tabular-nums text-muted-foreground">
            {t('gitWorkbenchCommitsCount', { count: commits.length })}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          <div
            style={{ gridTemplateColumns: `${graphWidth + 12}px minmax(220px,1fr) 104px 104px 68px` }}
            className="sticky top-0 z-10 grid h-7 items-center border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--muted)_40%,transparent)] text-[11px] font-medium text-muted-foreground backdrop-blur-sm"
          >
            <div className="px-2">{t('graphColumn')}</div>
            <div className="px-2">{t('description')}</div>
            <div className="px-2">{t('author')}</div>
            <div className="px-2">{t('date')}</div>
            <div className="px-2">{t('commit')}</div>
          </div>

          {loading && commits.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>{t('loading')}</span>
            </div>
          ) : error ? (
            <div className="px-5 py-8 text-xs text-destructive">{error}</div>
          ) : graphRows.length === 0 ? (
            <div className="px-5 py-12 text-center text-xs text-muted-foreground">{t('noGitCommits')}</div>
          ) : (
            <div>
              {graphRows.map((row) => {
                const active = row.commit.hash === effectiveSelectedHash
                return (
                  <div
                    key={row.commit.hash}
                    role="button"
                    tabIndex={0}
                    style={{ gridTemplateColumns: `${graphWidth + 12}px minmax(220px,1fr) 104px 104px 68px` }}
                    className={cn(
                      'grid h-[30px] cursor-pointer items-center border-b border-[color-mix(in_oklab,var(--border)_28%,transparent)] transition-colors',
                      active ? 'bg-[var(--quickforge-sidebar-hover-bg)]' : 'hover:bg-[var(--quickforge-sidebar-hover-bg)]/55',
                    )}
                    onClick={() => setSelectedHash(row.commit.hash)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        setSelectedHash(row.commit.hash)
                      }
                    }}
                  >
                    <div className="flex items-center pl-1.5">
                      <GitLogGraphCell row={row} width={graphWidth} />
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden px-2">
                      {row.commit.decorations.map((decoration) => (
                        <span
                          key={`${row.commit.hash}:${decoration.type}:${decoration.name}`}
                          className={cn(
                            'inline-flex h-[18px] shrink-0 items-center rounded border px-1.5 text-[10.5px] font-medium leading-none',
                            decorationPillClass(decoration),
                          )}
                        >
                          {decoration.name}
                        </span>
                      ))}
                      <span className="min-w-0 truncate text-[12.5px] text-foreground" title={row.commit.subject}>
                        {row.commit.subject}
                      </span>
                    </div>
                    <div className="truncate px-2 text-[11.5px] text-muted-foreground" title={row.commit.author}>
                      {row.commit.author}
                    </div>
                    <div className="truncate px-2 text-[11.5px] tabular-nums text-muted-foreground">
                      {formatCommitDate(row.commit.date)}
                    </div>
                    <div className="truncate px-2 font-mono text-[11px] text-muted-foreground">
                      {row.commit.shortHash}
                    </div>
                  </div>
                )
              })}
              {hasMore ? (
                <div className="flex justify-center py-3">
                  <button
                    type="button"
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 text-xs text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-50"
                    onClick={() => void loadCommits(true, commits.length)}
                    disabled={loadingMore}
                  >
                    {loadingMore ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>{t('gitWorkbenchLoadMore')}</span>
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {historyDiffOpen ? (
          <GitWorkbenchDiffPane
            projectId={projectId}
            diff={historyDiffPayload}
            loading={historyDiffState.loading}
            error={historyDiffState.error}
            readonlyBadge={t('gitWorkbenchHistoryDiffReadonly')}
            onClose={() => {
              historyDiffAbortRef.current?.abort()
              setHistoryDiffState({ open: false, loading: false })
            }}
            className="h-[300px] flex-none border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)]"
          />
        ) : null}
      </div>

      <GitWorkbenchLogDetail
        detail={currentDetail}
        loading={detailLoading}
        error={currentDetailError}
        selectedFilePath={historyDiffOpen ? historyDiffState.file?.path : undefined}
        onSelectFile={handleOpenHistoryFileDiff}
        onSelectParentHash={(parentHash) => setSelectedHash(parentHash)}
        onNotify={onNotify}
      />
    </div>
  )
}
