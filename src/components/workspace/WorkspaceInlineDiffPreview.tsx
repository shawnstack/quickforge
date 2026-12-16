import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { buildInlineDiffLines, type DiffLine } from './inline-diff-lines'
import type { GitFileDiffResponse } from './workspace-types'

type CollapsedDiffLine = {
  kind: 'collapsed'
  id: string
  count: number
  rows: DiffLine[]
}

type InlineDiffRow = DiffLine | CollapsedDiffLine

type WorkspaceInlineDiffPreviewProps = {
  diff?: GitFileDiffResponse
  loading?: boolean
  error?: string
  noChanges?: boolean
}

const INLINE_DIFF_CONTEXT_RADIUS = 3

function collapseUnmodifiedRows(rows: DiffLine[]) {
  const keep = rows.map((row) => row.kind !== 'context')
  rows.forEach((row, index) => {
    if (row.kind === 'context') return
    const start = Math.max(0, index - INLINE_DIFF_CONTEXT_RADIUS)
    const end = Math.min(rows.length - 1, index + INLINE_DIFF_CONTEXT_RADIUS)
    for (let current = start; current <= end; current += 1) keep[current] = true
  })

  const nextRows: InlineDiffRow[] = []
  let index = 0
  let collapsedIndex = 0
  while (index < rows.length) {
    if (keep[index] || rows[index].kind !== 'context') {
      nextRows.push(rows[index])
      index += 1
      continue
    }

    const start = index
    while (index < rows.length && !keep[index] && rows[index].kind === 'context') index += 1
    const hiddenRows = rows.slice(start, index)
    nextRows.push({
      kind: 'collapsed',
      id: `collapsed-${collapsedIndex++}-${start}`,
      count: hiddenRows.length,
      rows: hiddenRows,
    })
  }

  return nextRows
}

function lineClassName(kind: DiffLine['kind']) {
  if (kind === 'add') return 'bg-emerald-500/12 text-foreground'
  if (kind === 'delete') return 'bg-red-500/12 text-foreground'
  return 'bg-background'
}

function linePrefix(kind: DiffLine['kind']) {
  if (kind === 'add') return '+'
  if (kind === 'delete') return '-'
  return ' '
}

function DiffContentLine({ row }: { row: DiffLine }) {
  const lineNumber = row.kind === 'delete' ? row.oldLine : row.newLine ?? row.oldLine
  return (
    <div className={cn('grid w-max min-w-full grid-cols-[3rem_auto] text-[13px] leading-6', lineClassName(row.kind))}>
      <span className={cn('select-none pr-3 text-right font-mono text-xs leading-6', row.kind === 'delete' && 'text-red-600 dark:text-red-500', row.kind === 'add' && 'text-emerald-600 dark:text-emerald-500', row.kind === 'context' && 'text-muted-foreground')}>{lineNumber ?? ''}</span>
      <code className="whitespace-pre pr-4 font-mono">
        <span className={cn('mr-3 select-none', row.kind === 'add' && 'text-emerald-600 dark:text-emerald-500', row.kind === 'delete' && 'text-red-600 dark:text-red-500', row.kind === 'context' && 'text-muted-foreground/50')}>{linePrefix(row.kind)}</span>
        {row.text || ' '}
      </code>
    </div>
  )
}

function toggleExpandedGroup(current: Record<string, string[]>, diffKey: string, id: string) {
  const currentGroups = new Set(current[diffKey] ?? [])
  if (currentGroups.has(id)) currentGroups.delete(id)
  else currentGroups.add(id)
  const keys = Object.keys(current)
  const next = keys.length >= 24 && !Object.prototype.hasOwnProperty.call(current, diffKey)
    ? Object.fromEntries(keys.slice(-23).map((key) => [key, current[key]]))
    : { ...current }
  next[diffKey] = [...currentGroups]
  return next
}

export function WorkspaceInlineDiffPreview({ diff, loading, error, noChanges }: WorkspaceInlineDiffPreviewProps) {
  const [expandedGroupsByDiff, setExpandedGroupsByDiff] = useState<Record<string, string[]>>({})
  const diffKey = diff ? `${diff.path}\u0000${diff.oldContent.length}\u0000${diff.newContent.length}` : ''
  const expandedGroups = useMemo(() => new Set(expandedGroupsByDiff[diffKey] ?? []), [diffKey, expandedGroupsByDiff])
  const rows = useMemo(() => {
    if (!diff) return undefined
    const diffRows = buildInlineDiffLines(diff.oldContent, diff.newContent)
    return diffRows ? collapseUnmodifiedRows(diffRows) : undefined
  }, [diff])

  if (loading) {
    return <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 py-4 text-sm text-muted-foreground">{t('workspaceLoadingDiff')}</div>
  }

  if (noChanges) {
    return <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 py-4 text-sm text-muted-foreground">{t('workspaceFileNoWorkingTreeChanges')}</div>
  }

  if (error) {
    return <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 py-4 text-sm text-destructive">{error}</div>
  }

  if (!diff) {
    return <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 py-4 text-sm text-muted-foreground">{t('workspaceNoDiffPreview')}</div>
  }

  if (!rows) {
    return <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 py-4 text-sm text-muted-foreground">{t('workspaceDiffTooLarge')}</div>
  }

  if (rows.length === 0) {
    return <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-3 py-4 text-sm text-muted-foreground">{t('workspaceNoDiffPreview')}</div>
  }

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-b-xl border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background">
      <div className="max-h-[28rem] min-w-0 overflow-auto pb-1">
        <div className="w-max min-w-full py-1.5">
          {rows.map((row) => {
            if (row.kind !== 'collapsed') return <DiffContentLine key={`${row.kind}:${row.oldLine ?? ''}:${row.newLine ?? ''}:${row.text}`} row={row} />
            const expanded = expandedGroups.has(row.id)
            return (
              <div key={row.id}>
                <div className="grid w-full min-w-0 grid-cols-[3rem_minmax(0,1fr)] gap-1 px-1 py-0.5">
                  <button
                    type="button"
                    className="flex h-7 items-center justify-center rounded-md bg-muted/60 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    onClick={() => {
                      setExpandedGroupsByDiff((current) => toggleExpandedGroup(current, diffKey, row.id))
                    }}
                    aria-expanded={expanded}
                    title={t('workspaceUnmodifiedLines', { count: row.count })}
                  >
                    <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} />
                  </button>
                  <button
                    type="button"
                    className="flex h-7 items-center rounded-md bg-muted/60 px-3 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    onClick={() => {
                      setExpandedGroupsByDiff((current) => toggleExpandedGroup(current, diffKey, row.id))
                    }}
                    aria-expanded={expanded}
                  >
                    {t('workspaceUnmodifiedLines', { count: row.count })}
                  </button>
                </div>
                {expanded ? row.rows.map((hiddenRow) => <DiffContentLine key={`hidden:${row.id}:${hiddenRow.oldLine}:${hiddenRow.newLine}`} row={hiddenRow} />) : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
