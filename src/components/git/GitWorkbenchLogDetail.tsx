import { useCallback, useMemo, useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import type { GitCommitDetailFile, GitCommitDetailResponse } from '@/components/workspace/workspace-types'
import { getDateLocale, t } from '@/lib/i18n'
import { GitDirectoryTreeRows } from './GitWorkbenchTreeNodes'
import { buildGitFileTree } from './git-workbench-tree'

type GitWorkbenchLogDetailProps = {
  detail?: GitCommitDetailResponse
  loading: boolean
  error?: string
  selectedFilePath?: string
  onSelectFile: (file: GitCommitDetailFile) => void
  onSelectParentHash: (hash: string) => void
  onNotify?: (message: string) => void
}

function formatDetailDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(getDateLocale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

/** Git Log 右侧提交详情面板：上部为改动文件树（单击打开历史 Diff），下部为完整提交说明与元信息。 */
export function GitWorkbenchLogDetail({
  detail,
  loading,
  error,
  selectedFilePath,
  onSelectFile,
  onSelectParentHash,
  onNotify,
}: GitWorkbenchLogDetailProps) {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [copiedHash, setCopiedHash] = useState(false)

  const fileTree = useMemo(
    () => buildGitFileTree(detail?.files ?? []),
    [detail?.files],
  )

  const toggleDir = useCallback((dirId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(dirId)) next.delete(dirId)
      else next.add(dirId)
      return next
    })
  }, [])

  const handleCopyHash = useCallback(() => {
    if (!detail?.hash) return
    void navigator.clipboard?.writeText(detail.hash).then(() => {
      setCopiedHash(true)
      onNotify?.(t('gitWorkbenchHashCopied'))
      window.setTimeout(() => setCopiedHash(false), 1500)
    }).catch(() => undefined)
  }, [detail, onNotify])

  return (
    <aside className="flex w-[340px] min-w-[260px] shrink-0 flex-col bg-background">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3">
        <span className="text-xs font-medium text-foreground">
          {t('gitWorkbenchChangedFilesTitle', { count: detail?.files.length ?? 0 })}
        </span>
        <span className="truncate text-[11px] text-muted-foreground">{t('gitWorkbenchClickFileForDiff')}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-1.5 py-1.5">
        {loading ? (
          <div className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>{t('gitWorkbenchDetailLoading')}</span>
          </div>
        ) : error ? (
          <div className="px-3 py-6 text-xs text-destructive">{error}</div>
        ) : !detail ? (
          <div className="px-3 py-6 text-xs text-muted-foreground">{t('gitWorkbenchSelectCommitHint')}</div>
        ) : detail.files.length === 0 ? (
          <div className="px-3 py-6 text-xs text-muted-foreground">{t('workspaceNoWorkingTreeChanges')}</div>
        ) : (
          <GitDirectoryTreeRows
            node={fileTree}
            depth={0}
            dirIdPrefix={`commit:${detail.hash}`}
            collapsedIds={collapsedIds}
            onToggleDir={toggleDir}
            selectedPath={selectedFilePath}
            onSelectFile={onSelectFile}
          />
        )}
      </div>

      {detail ? (
        <div className="flex shrink-0 flex-col gap-2 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--muted)_20%,transparent)] p-3">
          <div className="text-[13px] font-semibold leading-snug text-foreground">{detail.subject}</div>
          {detail.body ? (
            <div className="max-h-28 overflow-auto whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
              {detail.body}
            </div>
          ) : null}
          <div className="grid grid-cols-[54px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
            <span>{t('commit')}</span>
            <span className="flex items-center gap-1.5 font-mono text-[11px] text-foreground">
              <span>{detail.shortHash}</span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
                onClick={handleCopyHash}
              >
                {copiedHash ? <Check className="size-3 text-emerald-600 dark:text-emerald-400" /> : <Copy className="size-3" />}
                <span>{t('gitWorkbenchCopyHash')}</span>
              </button>
            </span>

            <span>{t('author')}</span>
            <span className="truncate text-foreground">
              {detail.author} · {formatDetailDate(detail.date)}
            </span>

            <span>{t('gitWorkbenchParents')}</span>
            <span className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-foreground">
              {detail.parents.length === 0 ? (
                <span className="font-sans text-muted-foreground">{t('gitWorkbenchRootCommit')}</span>
              ) : (
                detail.parents.map((parentHash) => (
                  <button
                    key={parentHash}
                    type="button"
                    className="rounded px-1 py-0.5 text-foreground underline-offset-2 hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:underline"
                    onClick={() => onSelectParentHash(parentHash)}
                  >
                    {parentHash.slice(0, 7)}
                  </button>
                ))
              )}
            </span>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
