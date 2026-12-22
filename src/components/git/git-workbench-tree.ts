import type { GitChangedFile, GitFileStatus } from '@/components/workspace/workspace-types'

export type GitTreeFileEntry<T extends { path: string }> = {
  file: T
  fileName: string
  dirPath: string
}

export type GitDirectoryNode<T extends { path: string }> = {
  name: string
  fullPath: string
  dirs: GitDirectoryNode<T>[]
  files: GitTreeFileEntry<T>[]
}

type MutableDirectoryNode<T extends { path: string }> = {
  name: string
  fullPath: string
  dirs: Map<string, MutableDirectoryNode<T>>
  files: GitTreeFileEntry<T>[]
}

function compactDirectoryNode<T extends { path: string }>(node: MutableDirectoryNode<T>): GitDirectoryNode<T> {
  const dirs: GitDirectoryNode<T>[] = []
  for (const child of node.dirs.values()) {
    let compacted = compactDirectoryNode(child)
    while (compacted.files.length === 0 && compacted.dirs.length === 1) {
      const only = compacted.dirs[0]
      compacted = {
        name: `${compacted.name}/${only.name}`,
        fullPath: only.fullPath,
        dirs: only.dirs,
        files: only.files,
      }
    }
    dirs.push(compacted)
  }
  dirs.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }))
  const files = [...node.files].sort((left, right) => left.fileName.localeCompare(right.fileName, undefined, { sensitivity: 'base' }))
  return {
    name: node.name,
    fullPath: node.fullPath,
    dirs,
    files,
  }
}

/** 按路径构建目录树并自动压缩仅含单个子目录的中间路径段（IDEA Compact Middle Packages 风格）。 */
export function buildGitFileTree<T extends { path: string }>(files: T[]): GitDirectoryNode<T> {
  const root: MutableDirectoryNode<T> = {
    name: '',
    fullPath: '',
    dirs: new Map(),
    files: [],
  }

  for (const file of files) {
    const normalized = file.path.replace(/\\/g, '/')
    const parts = normalized.split('/').filter(Boolean)
    const fileName = parts[parts.length - 1] ?? normalized
    const dirParts = parts.slice(0, -1)
    let current = root
    for (let index = 0; index < dirParts.length; index += 1) {
      const segment = dirParts[index]
      let next = current.dirs.get(segment)
      if (!next) {
        next = {
          name: segment,
          fullPath: dirParts.slice(0, index + 1).join('/'),
          dirs: new Map(),
          files: [],
        }
        current.dirs.set(segment, next)
      }
      current = next
    }
    current.files.push({
      file,
      fileName,
      dirPath: dirParts.join('/'),
    })
  }

  return compactDirectoryNode(root)
}

/** 收集目录节点下的全部文件条目（深度优先，按目录优先顺序）。 */
export function collectGitTreeFiles<T extends { path: string }>(node: GitDirectoryNode<T>): T[] {
  const out: T[] = []
  for (const dir of node.dirs) {
    out.push(...collectGitTreeFiles(dir))
  }
  for (const entry of node.files) {
    out.push(entry.file)
  }
  return out
}

/** 按当前展开/折叠状态收集视觉上可见的文件列表，用于键盘上下键连续浏览。 */
export function collectVisibleGitTreeFiles<T extends { path: string }>(
  node: GitDirectoryNode<T>,
  collapsedIds: ReadonlySet<string>,
  dirIdPrefix: string,
): T[] {
  const out: T[] = []
  for (const dir of node.dirs) {
    const dirId = `${dirIdPrefix}:${dir.fullPath}`
    if (!collapsedIds.has(dirId)) {
      out.push(...collectVisibleGitTreeFiles(dir, collapsedIds, dirIdPrefix))
    }
  }
  for (const entry of node.files) {
    out.push(entry.file)
  }
  return out
}

/** 将本地变更拆分为 IDEA 习惯的 Changes（已纳入版本控制）与 Unversioned Files（未跟踪）两组。 */
export function splitLocalChangeGroups(files: GitChangedFile[]) {
  const changes: GitChangedFile[] = []
  const unversioned: GitChangedFile[] = []
  for (const file of files) {
    if (file.status === 'untracked') unversioned.push(file)
    else changes.push(file)
  }
  return { changes, unversioned }
}

/**
 * 刷新 Git 状态时同步勾选集合：
 * - 已知文件严格保留用户的勾选/取消勾选偏好（不丢中间态）；
 * - 新出现的已跟踪改动默认勾选，新出现的未跟踪文件默认不勾选；
 * - 已消失的文件自动移除。
 */
export function reconcileCheckedPaths(
  files: GitChangedFile[],
  previousChecked: ReadonlySet<string>,
  previousKnownPaths: ReadonlySet<string>,
): { checked: Set<string>; knownPaths: Set<string> } {
  const checked = new Set<string>()
  const knownPaths = new Set<string>()

  for (const file of files) {
    knownPaths.add(file.path)
    if (previousKnownPaths.has(file.path)) {
      if (previousChecked.has(file.path)) checked.add(file.path)
    } else if (file.status !== 'untracked') {
      checked.add(file.path)
    }
  }

  return { checked, knownPaths }
}

/** 返回 IDEA 风格文件名语义着色类名。 */
export function gitStatusTextClass(status: GitFileStatus): string {
  if (status === 'added') return 'qf-git-st-added'
  if (status === 'deleted') return 'qf-git-st-deleted'
  if (status === 'renamed') return 'qf-git-st-renamed'
  if (status === 'untracked') return 'qf-git-st-untracked'
  if (status === 'conflicted') return 'qf-git-st-conflicted'
  return 'qf-git-st-modified'
}

/** 提取相对路径中的文件名与所在目录。 */
export function splitFilePath(path: string): { fileName: string; dirPath: string } {
  const normalized = path.replace(/\\/g, '/')
  const lastSlash = normalized.lastIndexOf('/')
  if (lastSlash < 0) return { fileName: normalized, dirPath: '' }
  return {
    fileName: normalized.slice(lastSlash + 1),
    dirPath: normalized.slice(0, lastSlash),
  }
}
