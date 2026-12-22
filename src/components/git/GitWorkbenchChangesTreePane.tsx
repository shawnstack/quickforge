import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderTree,
  List,
  Loader2,
  RotateCcw,
} from 'lucide-react'
import type { GitChangedFile } from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { GitDirectoryTreeRows, GitTreeFileRow, TriStateCheckbox } from './GitWorkbenchTreeNodes'
import { splitFilePath, type GitDirectoryNode } from './git-workbench-tree'

type ChangeGroup = {
  key: 'changes' | 'unversioned'
  title: string
  items: GitChangedFile[]
  tree: GitDirectoryNode<GitChangedFile>
}

type GitWorkbenchChangesTreePaneProps = {
  files: GitChangedFile[]
  groups: ChangeGroup[]
  loading: boolean
  treeMode: boolean
  onTreeModeChange: (treeMode: boolean) => void
  collapsedIds: ReadonlySet<string>
  onToggleNode: (id: string) => void
  onExpandAll: () => void
  onCollapseAll: () => void
  checkedPaths: ReadonlySet<string>
  checkedCount: number
  onTogglePaths: (paths: string[], nextChecked: boolean) => void
  selectedPath?: string
  onSelectPath: (path: string) => void
  onTreeKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
  onRollbackSelected: () => void
  onRollbackFile: (file: GitChangedFile) => void
  busyAction?: string
  rollingBackPath?: string
}

/** Local Changes 左侧顶部工具栏与 IDEA 分组目录树区域。 */
export function GitWorkbenchChangesTreePane({
  files,
  groups,
  loading,
  treeMode,
  onTreeModeChange,
  collapsedIds,
  onToggleNode,
  onExpandAll,
  onCollapseAll,
  checkedPaths,
  checkedCount,
  onTogglePaths,
  selectedPath,
  onSelectPath,
  onTreeKeyDown,
  onRollbackSelected,
  onRollbackFile,
  busyAction,
  rollingBackPath,
}: GitWorkbenchChangesTreePaneProps) {
  return (
    <>
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-2">
        <button
          type="button"
          className={cn('inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground', treeMode && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground')}
          onClick={() => onTreeModeChange(true)}
          aria-label={t('gitWorkbenchTreeView')}
          title={t('gitWorkbenchTreeView')}
        >
          <FolderTree className="size-3.5" />
        </button>
        <button
          type="button"
          className={cn('inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground', !treeMode && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground')}
          onClick={() => onTreeModeChange(false)}
          aria-label={t('gitWorkbenchFlatView')}
          title={t('gitWorkbenchFlatView')}
        >
          <List className="size-3.5" />
        </button>
        <span className="mx-1 h-3.5 w-px bg-[color-mix(in_oklab,var(--border)_60%,transparent)]" />
        <button
          type="button"
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
          onClick={onExpandAll}
          aria-label={t('gitWorkbenchExpandAll')}
          title={t('gitWorkbenchExpandAll')}
        >
          <ChevronsUpDown className="size-3.5" />
        </button>
        <button
          type="button"
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
          onClick={onCollapseAll}
          aria-label={t('gitWorkbenchCollapseAll')}
          title={t('gitWorkbenchCollapseAll')}
        >
          <ChevronsDownUp className="size-3.5" />
        </button>
        <span className="mx-1 h-3.5 w-px bg-[color-mix(in_oklab,var(--border)_60%,transparent)]" />
        <button
          type="button"
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
          onClick={onRollbackSelected}
          disabled={Boolean(busyAction) || checkedCount === 0}
          aria-label={t('gitWorkbenchRollbackSelected')}
          title={t('gitWorkbenchRollbackSelected')}
        >
          {busyAction === 'rollback' && !rollingBackPath ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
        </button>
        <span className="ml-auto pr-1 text-[11px] tabular-nums text-muted-foreground">
          {t('gitWorkbenchSelectedCount', { selected: checkedCount, total: files.length })}
        </span>
      </div>

      <div
        className="min-h-0 flex-1 overflow-auto px-1.5 py-1.5 focus-visible:outline-none"
        tabIndex={0}
        onKeyDown={onTreeKeyDown}
        aria-label={t('gitWorkbenchTabLocal')}
      >
        {loading && files.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>{t('gitRefreshingStatus')}</span>
          </div>
        ) : files.length === 0 ? (
          <div className="px-3 py-6 text-xs text-muted-foreground">{t('workspaceNoWorkingTreeChanges')}</div>
        ) : (
          groups.map((group) => {
            if (group.items.length === 0) return null
            const groupId = `grp:${group.key}`
            const collapsed = collapsedIds.has(groupId)
            const groupChecked = group.items.filter((file) => checkedPaths.has(file.path)).length
            const allChecked = groupChecked === group.items.length
            const partial = groupChecked > 0 && groupChecked < group.items.length

            return (
              <div key={group.key} className="mb-1">
                <div
                  role="button"
                  tabIndex={0}
                  className="flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)]/70"
                  onClick={() => onToggleNode(groupId)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onToggleNode(groupId)
                    }
                  }}
                  aria-expanded={!collapsed}
                >
                  <span className={cn('inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground transition-transform', collapsed && '-rotate-90')}>
                    <ChevronDown className="size-3" />
                  </span>
                  <TriStateCheckbox
                    checked={allChecked}
                    indeterminate={partial}
                    ariaLabel={group.title}
                    onToggle={(nextChecked) => onTogglePaths(group.items.map((item) => item.path), nextChecked)}
                  />
                  <span className="truncate">{group.title}</span>
                  <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                    {t('filesCount', { count: group.items.length })}
                  </span>
                </div>
                {!collapsed ? (
                  treeMode ? (
                    <GitDirectoryTreeRows
                      node={group.tree}
                      depth={1}
                      dirIdPrefix={`dir:${group.key}`}
                      collapsedIds={collapsedIds}
                      onToggleDir={onToggleNode}
                      selectedPath={selectedPath}
                      onSelectFile={(file) => onSelectPath(file.path)}
                      checkedPaths={checkedPaths}
                      onTogglePaths={onTogglePaths}
                      onRollbackFile={onRollbackFile}
                      rollingBackPath={rollingBackPath}
                    />
                  ) : (
                    group.items.map((file) => {
                      const { fileName, dirPath } = splitFilePath(file.path)
                      return (
                        <GitTreeFileRow
                          key={file.path}
                          entry={{ file, fileName, dirPath }}
                          depth={1}
                          showDirHint
                          selected={selectedPath === file.path}
                          checked={checkedPaths.has(file.path)}
                          onToggleChecked={(nextChecked) => onTogglePaths([file.path], nextChecked)}
                          onSelect={() => onSelectPath(file.path)}
                          onRollback={() => onRollbackFile(file)}
                          rollingBack={rollingBackPath === file.path}
                        />
                      )
                    })
                  )
                ) : null}
              </div>
            )
          })
        )}
      </div>
    </>
  )
}
