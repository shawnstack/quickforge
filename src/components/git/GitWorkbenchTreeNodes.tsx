import { useEffect, useRef } from 'react'
import { ChevronDown, Folder, Loader2, RotateCcw } from 'lucide-react'
import { FileIcon } from '@/components/workspace/file-icon'
import type { GitFileStatus } from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  collectGitTreeFiles,
  gitStatusTextClass,
  type GitDirectoryNode,
  type GitTreeFileEntry,
} from './git-workbench-tree'

export type WorkbenchFileLike = {
  path: string
  oldPath?: string
  status: GitFileStatus
  additions?: number
  deletions?: number
}

type TriStateCheckboxProps = {
  checked: boolean
  indeterminate?: boolean
  ariaLabel: string
  onToggle: (nextChecked: boolean) => void
}

/** 支持全选 / 部分选 / 未选三态的紧凑勾选框。 */
export function TriStateCheckbox({ checked, indeterminate = false, ariaLabel, onToggle }: TriStateCheckboxProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate
    }
  }, [indeterminate])

  return (
    <input
      ref={inputRef}
      type="checkbox"
      checked={checked}
      aria-label={ariaLabel}
      className="size-3.5 shrink-0 cursor-pointer accent-primary"
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onToggle(event.target.checked)}
    />
  )
}

type TreeRowRenderOptions<T extends WorkbenchFileLike> = {
  node: GitDirectoryNode<T>
  depth: number
  dirIdPrefix: string
  collapsedIds: ReadonlySet<string>
  onToggleDir: (dirId: string) => void
  selectedPath?: string
  onSelectFile: (file: T) => void
  checkedPaths?: ReadonlySet<string>
  onTogglePaths?: (paths: string[], nextChecked: boolean) => void
  onRollbackFile?: (file: T) => void
  rollingBackPath?: string
}

/** 递归渲染 IDEA 风格目录树节点（支持可选三态复选框、状态着色与单文件还原）。 */
export function GitDirectoryTreeRows<T extends WorkbenchFileLike>({
  node,
  depth,
  dirIdPrefix,
  collapsedIds,
  onToggleDir,
  selectedPath,
  onSelectFile,
  checkedPaths,
  onTogglePaths,
  onRollbackFile,
  rollingBackPath,
}: TreeRowRenderOptions<T>) {
  return (
    <>
      {node.dirs.map((dir) => {
        const dirId = `${dirIdPrefix}:${dir.fullPath}`
        const collapsed = collapsedIds.has(dirId)
        const descendantFiles = collectGitTreeFiles(dir)
        const checkedCount = checkedPaths
          ? descendantFiles.filter((file) => checkedPaths.has(file.path)).length
          : 0
        const allChecked = descendantFiles.length > 0 && checkedCount === descendantFiles.length
        const partiallyChecked = checkedCount > 0 && checkedCount < descendantFiles.length

        return (
          <div key={dirId}>
            <div
              role="button"
              tabIndex={0}
              style={{ paddingLeft: `${6 + depth * 14}px` }}
              className="flex h-[26px] cursor-pointer select-none items-center gap-1.5 rounded-md pr-2 text-xs text-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)]/70"
              onClick={() => onToggleDir(dirId)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onToggleDir(dirId)
                }
              }}
              aria-expanded={!collapsed}
            >
              <span className={cn('inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground transition-transform', collapsed && '-rotate-90')}>
                <ChevronDown className="size-3" />
              </span>
              {checkedPaths && onTogglePaths ? (
                <TriStateCheckbox
                  checked={allChecked}
                  indeterminate={partiallyChecked}
                  ariaLabel={dir.fullPath}
                  onToggle={(nextChecked) => onTogglePaths(descendantFiles.map((file) => file.path), nextChecked)}
                />
              ) : null}
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate text-[12.5px]">{dir.name}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{descendantFiles.length}</span>
            </div>
            {!collapsed ? (
              <GitDirectoryTreeRows
                node={dir}
                depth={depth + 1}
                dirIdPrefix={dirIdPrefix}
                collapsedIds={collapsedIds}
                onToggleDir={onToggleDir}
                selectedPath={selectedPath}
                onSelectFile={onSelectFile}
                checkedPaths={checkedPaths}
                onTogglePaths={onTogglePaths}
                onRollbackFile={onRollbackFile}
                rollingBackPath={rollingBackPath}
              />
            ) : null}
          </div>
        )
      })}
      {node.files.map((entry) => (
        <GitTreeFileRow
          key={entry.file.path}
          entry={entry}
          depth={depth}
          showDirHint={false}
          selected={selectedPath === entry.file.path}
          checked={checkedPaths ? checkedPaths.has(entry.file.path) : undefined}
          onToggleChecked={checkedPaths && onTogglePaths ? (nextChecked) => onTogglePaths([entry.file.path], nextChecked) : undefined}
          onSelect={() => onSelectFile(entry.file)}
          onRollback={onRollbackFile ? () => onRollbackFile(entry.file) : undefined}
          rollingBack={rollingBackPath === entry.file.path}
        />
      ))}
    </>
  )
}

type GitTreeFileRowProps<T extends WorkbenchFileLike> = {
  entry: GitTreeFileEntry<T>
  depth: number
  showDirHint: boolean
  selected: boolean
  checked?: boolean
  onToggleChecked?: (nextChecked: boolean) => void
  onSelect: () => void
  onRollback?: () => void
  rollingBack?: boolean
}

/** 渲染单个文件变更行（IDEA 状态色 + 增删计数 + hover 单文件还原）。 */
export function GitTreeFileRow<T extends WorkbenchFileLike>({
  entry,
  depth,
  showDirHint,
  selected,
  checked,
  onToggleChecked,
  onSelect,
  onRollback,
  rollingBack = false,
}: GitTreeFileRowProps<T>) {
  const { file, fileName, dirPath } = entry
  const title = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path

  return (
    <div
      role="button"
      tabIndex={0}
      style={{ paddingLeft: `${6 + depth * 14}px` }}
      className={cn(
        'group flex h-[26px] cursor-pointer select-none items-center gap-1.5 rounded-md pr-2 transition-colors',
        selected ? 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground' : 'hover:bg-[var(--quickforge-sidebar-hover-bg)]/70',
      )}
      title={title}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect()
        }
      }}
    >
      <span className="invisible inline-flex size-4 shrink-0" aria-hidden="true" />
      {typeof checked === 'boolean' && onToggleChecked ? (
        <TriStateCheckbox checked={checked} ariaLabel={file.path} onToggle={onToggleChecked} />
      ) : null}
      <FileIcon path={file.path} className="size-3.5 shrink-0" />
      <span className={cn('min-w-0 truncate text-[12.5px]', gitStatusTextClass(file.status))}>{fileName}</span>
      {showDirHint && dirPath ? (
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">{dirPath}</span>
      ) : null}
      <span className={cn('ml-auto inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums', onRollback && 'group-hover:hidden')}>
        {typeof file.additions === 'number' && file.additions > 0 ? (
          <span className="text-emerald-600 dark:text-emerald-400">+{file.additions}</span>
        ) : null}
        {typeof file.deletions === 'number' && file.deletions > 0 ? (
          <span className="text-red-600 dark:text-red-400">-{file.deletions}</span>
        ) : null}
      </span>
      {onRollback ? (
        <span className="ml-auto hidden shrink-0 items-center group-hover:inline-flex">
          <button
            type="button"
            className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
            onClick={(event) => {
              event.stopPropagation()
              onRollback()
            }}
            disabled={rollingBack}
            aria-label={t('workspaceRestoreFile')}
            title={t('workspaceRestoreFile')}
          >
            {rollingBack ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />}
          </button>
        </span>
      ) : null}
    </div>
  )
}
