import { useMemo, useState } from 'react'
import { GitBranch, GitFork, Search, Tag } from 'lucide-react'
import type { GitBranchSummary, GitWorktreeInfo } from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type GitWorkbenchLogBranchesProps = {
  branches: GitBranchSummary[]
  tags: string[]
  worktrees: GitWorktreeInfo[]
  selectedBranch: string
  onSelectBranch: (branch: string) => void
}

/** Git Log 左侧可折叠分支 / Worktree / Tag 筛选树。 */
export function GitWorkbenchLogBranches({
  branches,
  tags,
  worktrees,
  selectedBranch,
  onSelectBranch,
}: GitWorkbenchLogBranchesProps) {
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLowerCase()

  const localBranches = useMemo(
    () => branches.filter((branch) => !branch.remote && (!normalized || branch.name.toLowerCase().includes(normalized))),
    [branches, normalized],
  )
  const remoteBranches = useMemo(
    () => branches.filter((branch) => branch.remote && (!normalized || branch.name.toLowerCase().includes(normalized))),
    [branches, normalized],
  )
  const visibleWorktrees = useMemo(
    () => worktrees.filter((wt) => {
      const label = `${wt.branch || ''} ${wt.path}`.toLowerCase()
      return !normalized || label.includes(normalized)
    }),
    [normalized, worktrees],
  )
  const visibleTags = useMemo(
    () => tags.filter((tag) => !normalized || tag.toLowerCase().includes(normalized)),
    [normalized, tags],
  )

  return (
    <aside className="flex w-[220px] min-w-[180px] shrink-0 flex-col border-r border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--muted)_15%,transparent)]">
      <div className="border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] p-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('gitWorkbenchFilterBranches')}
            aria-label={t('gitWorkbenchFilterBranches')}
            className="h-7 w-full rounded-md border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-1.5">
        <button
          type="button"
          className={cn(
            'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs transition-colors',
            selectedBranch === 'all'
              ? 'bg-[var(--quickforge-sidebar-hover-bg)] font-medium text-foreground'
              : 'text-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)]/70',
          )}
          onClick={() => onSelectBranch('all')}
        >
          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{t('gitWorkbenchAllBranches')}</span>
        </button>

        {localBranches.length > 0 ? (
          <div className="mt-2">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground">
              <span>{t('gitWorkbenchSectionLocal')}</span>
              <span className="tabular-nums">{localBranches.length}</span>
            </div>
            {localBranches.map((branch) => {
              const active = selectedBranch === branch.name
              return (
                <button
                  key={`local:${branch.name}`}
                  type="button"
                  title={branch.name}
                  className={cn(
                    'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-[var(--quickforge-sidebar-hover-bg)] font-medium text-foreground'
                      : 'text-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)]/70',
                  )}
                  onClick={() => onSelectBranch(branch.name)}
                >
                  <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                  {branch.current ? (
                    <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                      HEAD
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}

        {remoteBranches.length > 0 ? (
          <div className="mt-2">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground">
              <span>{t('gitWorkbenchSectionRemote')}</span>
              <span className="tabular-nums">{remoteBranches.length}</span>
            </div>
            {remoteBranches.map((branch) => {
              const active = selectedBranch === branch.name
              return (
                <button
                  key={`remote:${branch.name}`}
                  type="button"
                  title={branch.name}
                  className={cn(
                    'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-[var(--quickforge-sidebar-hover-bg)] font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)]/70 hover:text-foreground',
                  )}
                  onClick={() => onSelectBranch(branch.name)}
                >
                  <GitBranch className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{branch.name}</span>
                </button>
              )
            })}
          </div>
        ) : null}

        {visibleWorktrees.length > 0 ? (
          <div className="mt-2">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground">
              <span>{t('gitWorkbenchSectionWorktrees')}</span>
              <span className="tabular-nums">{visibleWorktrees.length}</span>
            </div>
            {visibleWorktrees.map((wt) => {
              const target = wt.branch || wt.head
              const active = Boolean(target && selectedBranch === target)
              return (
                <button
                  key={wt.path}
                  type="button"
                  title={wt.path}
                  className={cn(
                    'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-[var(--quickforge-sidebar-hover-bg)] font-medium text-foreground'
                      : 'text-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)]/70',
                  )}
                  onClick={() => {
                    if (target) onSelectBranch(target)
                  }}
                >
                  <GitFork className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{wt.branch || wt.head.slice(0, 7)}</span>
                  {wt.dirtyCount > 0 ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title={t('filesCount', { count: wt.dirtyCount })} />
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}

        {visibleTags.length > 0 ? (
          <div className="mt-2">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground">
              <span>{t('gitWorkbenchSectionTags')}</span>
              <span className="tabular-nums">{visibleTags.length}</span>
            </div>
            {visibleTags.map((tag) => {
              const active = selectedBranch === tag
              return (
                <button
                  key={`tag:${tag}`}
                  type="button"
                  title={tag}
                  className={cn(
                    'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-[var(--quickforge-sidebar-hover-bg)] font-medium text-foreground'
                      : 'text-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)]/70',
                  )}
                  onClick={() => onSelectBranch(tag)}
                >
                  <Tag className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span className="min-w-0 flex-1 truncate">{tag}</span>
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
    </aside>
  )
}
