import { createHash, randomUUID } from 'node:crypto'
import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { writeWorkspaceMemoryFile } from './global-memory.mjs'
import { isSensitiveFilePath } from './utils/workspace.mjs'
import { createTextDiff } from './utils/text-diff.mjs'
import { logger } from './utils/logger.mjs'

export const MAX_SNAPSHOT_FILES = 500
export const MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024
export const MAX_SNAPSHOT_TOTAL_BYTES = 20 * 1024 * 1024
export const MAX_DIFF_TEXT_BYTES = 256 * 1024
export const MAX_REFLECTION_SNAPSHOTS = 10

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  'dist',
  'build',
  '.cache',
  '.pytest_cache',
  '.mypy_cache',
])

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function isUtf8TextBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_DIFF_TEXT_BYTES) return false
  if (buffer.includes(0)) return false
  const text = buffer.toString('utf8')
  return Buffer.from(text, 'utf8').equals(buffer)
}

function normalizeRelative(rel) {
  return String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')
}

function assertSafeRelativePath(rel) {
  const normalized = normalizeRelative(rel)
  if (!normalized || normalized === '.' || normalized === '..') {
    throw new Error(`Invalid snapshot relative path: ${rel}`)
  }
  const parts = normalized.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Unsafe snapshot relative path: ${rel}`)
  }
  return normalized
}

async function assertSafeWorkspaceRoot(root) {
  if (!root || !path.isAbsolute(root) || path.parse(root).root === root) {
    throw new Error('Invalid bot workspace root')
  }
  const stat = await fs.lstat(root)
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('Bot workspace root must be a regular directory')
  }
  const real = await fs.realpath(root)
  if (path.relative(root, real) !== '') {
    throw new Error('Bot workspace root cannot be redirected')
  }
  return root
}

/** 扫描 Bot 工作区内的常规非敏感文件（跳过符号链接、依赖目录与超限文件）。 */
async function scanWorkspaceFiles(root) {
  await assertSafeWorkspaceRoot(root)
  const files = new Map()
  const skipped = []
  let totalBytes = 0
  let truncated = false

  async function walk(currentDir, relativePrefix) {
    let dir
    try {
      dir = await fs.opendir(currentDir)
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    const entries = []
    for await (const entry of dir) entries.push(entry)
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      const name = entry.name
      const rel = relativePrefix ? `${relativePrefix}/${name}` : name
      const full = path.join(currentDir, name)

      if (entry.isSymbolicLink()) {
        skipped.push({ path: rel, reason: 'symlink' })
        continue
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(name)) continue
        await walk(full, rel)
        continue
      }
      if (!entry.isFile()) continue
      if (isSensitiveFilePath(rel)) {
        skipped.push({ path: rel, reason: 'sensitive' })
        continue
      }
      if (files.size >= MAX_SNAPSHOT_FILES) {
        truncated = true
        skipped.push({ path: rel, reason: 'max_files' })
        continue
      }
      let stat
      try {
        stat = await fs.lstat(full)
      } catch {
        continue
      }
      if (!stat.isFile() || stat.isSymbolicLink()) continue
      if (stat.size > MAX_SNAPSHOT_FILE_BYTES) {
        truncated = true
        skipped.push({ path: rel, reason: 'file_too_large' })
        continue
      }
      if (totalBytes + stat.size > MAX_SNAPSHOT_TOTAL_BYTES) {
        truncated = true
        skipped.push({ path: rel, reason: 'budget_exceeded' })
        continue
      }
      let buffer
      try {
        buffer = await fs.readFile(full, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) })
      } catch {
        skipped.push({ path: rel, reason: 'unreadable' })
        continue
      }
      totalBytes += buffer.length
      files.set(rel, {
        path: rel,
        fullPath: full,
        bytes: buffer.length,
        sha256: sha256Buffer(buffer),
        buffer,
      })
    }
  }

  await walk(root, '')
  return { files, skipped, truncated, totalBytes }
}

export function snapshotRootDir(reflectionDir) {
  return path.join(reflectionDir, 'snapshots')
}

export function snapshotRunDir(reflectionDir, runId) {
  return path.join(snapshotRootDir(reflectionDir), runId)
}

async function writeFileAtomically(filePath, contentBuffer) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmp, contentBuffer, { flag: 'wx' })
    await fs.rename(tmp, filePath)
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

/** 在自省 Subagent 修改工作区前拍摄完整快照，存放于服务端独立目录。 */
export async function captureWorkspaceSnapshot(bot, reflectionDir, runId) {
  const dir = snapshotRunDir(reflectionDir, runId)
  const filesDir = path.join(dir, 'files')
  const scanned = await scanWorkspaceFiles(bot.workspacePath)

  await fs.mkdir(filesDir, { recursive: true, mode: 0o700 })
  const manifestFiles = {}
  for (const [rel, entry] of scanned.files.entries()) {
    const safeRel = assertSafeRelativePath(rel)
    const target = path.join(filesDir, ...safeRel.split('/'))
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    await fs.writeFile(target, entry.buffer, { mode: 0o600 })
    manifestFiles[safeRel] = { sha256: entry.sha256, bytes: entry.bytes }
  }

  const manifest = {
    version: 1,
    runId,
    createdAt: new Date().toISOString(),
    fileCount: scanned.files.size,
    totalBytes: scanned.totalBytes,
    truncated: scanned.truncated,
    skippedCount: scanned.skipped.length,
    files: manifestFiles,
  }
  await writeFileAtomically(path.join(dir, 'manifest.json'), Buffer.from(JSON.stringify(manifest), 'utf8'))

  return {
    dir,
    filesDir,
    manifest,
    files: scanned.files,
    truncated: scanned.truncated,
  }
}

/** 对比自省前快照与当前工作区，返回所有新增、修改、删除的文件清单与行 diff 统计。 */
export async function diffWorkspaceSnapshot(bot, snapshot) {
  if (!snapshot) return { changes: [], memoryChange: null }
  const current = await scanWorkspaceFiles(bot.workspacePath)
  const changes = []
  let memoryChange = null

  const allPaths = new Set([...snapshot.files.keys(), ...current.files.keys()])
  const sortedPaths = [...allPaths].sort((a, b) => a.localeCompare(b))

  for (const rel of sortedPaths) {
    const before = snapshot.files.get(rel) || null
    const after = current.files.get(rel) || null

    if (before && after && before.sha256 === after.sha256) continue

    const action = !before ? 'created' : !after ? 'deleted' : 'modified'
    let addedLines = 0
    let removedLines = 0
    const beforeIsText = !before || isUtf8TextBuffer(before.buffer)
    const afterIsText = !after || isUtf8TextBuffer(after.buffer)

    if (beforeIsText && afterIsText) {
      const beforeText = before ? before.buffer.toString('utf8') : ''
      const afterText = after ? after.buffer.toString('utf8') : ''
      const diff = createTextDiff(beforeText, afterText, rel, { oldExists: Boolean(before) })
      addedLines = diff.addedLines
      removedLines = diff.removedLines

      if (rel === 'MEMORY.md') {
        memoryChange = {
          action,
          before: beforeText,
          after: afterText,
          beforeExists: Boolean(before),
          afterExists: Boolean(after),
        }
      }
    }

    changes.push({
      path: rel,
      action,
      addedLines,
      removedLines,
      beforeBytes: before ? before.bytes : 0,
      afterBytes: after ? after.bytes : 0,
      beforeDigest: before ? before.sha256 : null,
      afterDigest: after ? after.sha256 : null,
    })
  }

  return { changes, memoryChange }
}

/** 删除指定 runId 的快照目录（用于无文件变更或回滚完成后释放磁盘）。 */
export async function removeWorkspaceSnapshot(reflectionDir, runId) {
  const dir = snapshotRunDir(reflectionDir, runId)
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
}

/** 仅保留最近 MAX_REFLECTION_SNAPSHOTS 份快照，防止磁盘无限增长。 */
export async function pruneWorkspaceSnapshots(reflectionDir, { maxSnapshots = MAX_REFLECTION_SNAPSHOTS } = {}) {
  const root = snapshotRootDir(reflectionDir)
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return { removed: 0 }
  }
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse()

  let removed = 0
  for (const name of dirs.slice(maxSnapshots)) {
    try {
      await fs.rm(path.join(root, name), { recursive: true, force: true })
      removed += 1
    } catch (error) {
      logger.warn('Failed to prune bot reflection snapshot', { name, message: error?.message })
    }
  }
  return { removed }
}

async function readCurrentFileDigest(fullPath) {
  try {
    const stat = await fs.lstat(fullPath)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      const error = new Error('Workspace target is no longer a regular file.')
      error.statusCode = 409
      error.errorCode = 'BOT_MEMORY_CONFLICT'
      throw error
    }
    const buffer = await fs.readFile(fullPath, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) })
    return { exists: true, sha256: sha256Buffer(buffer), buffer }
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, sha256: null, buffer: null }
    throw error
  }
}

function conflictError(message = '工作区文件在自省后已被修改，已跳过恢复以保留最新内容。') {
  return Object.assign(new Error(message), { statusCode: 409, errorCode: 'BOT_MEMORY_CONFLICT' })
}

async function removeEmptyParents(workspaceRoot, filePath) {
  let current = path.dirname(filePath)
  const resolvedRoot = path.resolve(workspaceRoot)
  while (current !== resolvedRoot && current.startsWith(resolvedRoot)) {
    try {
      await fs.rmdir(current)
    } catch {
      break
    }
    current = path.dirname(current)
  }
}

/**
 * 将工作区恢复至指定自省运行前的快照状态。
 * - force = false（用户手动恢复）：先全量校验每个变更文件的当前哈希与自省产出一致，有冲突立即拒写 409。
 * - force = true（中断/失败自动回滚）：直接将已变更文件回滚到动手前快照，避免留下半成品工作区。
 */
export async function restoreWorkspaceSnapshot(bot, reflectionDir, runId, changes, { guard, force = false } = {}) {
  await assertSafeWorkspaceRoot(bot.workspacePath)
  const dir = snapshotRunDir(reflectionDir, runId)
  const filesDir = path.join(dir, 'files')
  try {
    await fs.access(path.join(dir, 'manifest.json'))
  } catch {
    throw Object.assign(new Error('本次自省的工作区快照已清理或不存在，无法恢复。'), { statusCode: 409 })
  }

  const list = Array.isArray(changes) ? changes : []
  if (list.length === 0) return { restoredCount: 0 }

  // 1. 预检：所有路径安全性 + 快照源可读性 + 非强回滚时的版本冲突检查
  const plan = []
  for (const change of list) {
    const safeRel = assertSafeRelativePath(change.path)
    if (isSensitiveFilePath(safeRel)) continue
    const targetPath = path.join(bot.workspacePath, ...safeRel.split('/'))
    const current = await readCurrentFileDigest(targetPath)

    if (!force) {
      if (change.action === 'deleted') {
        if (current.exists) throw conflictError()
      } else {
        if (!current.exists || (change.afterDigest && current.sha256 !== change.afterDigest)) {
          throw conflictError()
        }
      }
    }

    let snapshotBuffer = null
    if (change.action !== 'created') {
      const snapshotFile = path.join(filesDir, ...safeRel.split('/'))
      snapshotBuffer = await fs.readFile(snapshotFile)
    }

    plan.push({
      rel: safeRel,
      action: change.action,
      targetPath,
      snapshotBuffer,
      expectedDigest: current.sha256,
    })
  }

  guard?.()

  // 2. 执行恢复：MEMORY.md 共用全局记忆写锁，其它文件原子替换或删除新建文件
  for (const step of plan) {
    if (step.action === 'created') {
      await fs.rm(step.targetPath, { force: true })
      await removeEmptyParents(bot.workspacePath, step.targetPath)
      continue
    }
    if (step.rel === 'MEMORY.md' && isUtf8TextBuffer(step.snapshotBuffer)) {
      await writeWorkspaceMemoryFile(step.targetPath, step.snapshotBuffer.toString('utf8'), {
        ...(force ? {} : { expectedRevision: step.expectedDigest }),
        beforeCommit: guard,
      })
      continue
    }
    await writeFileAtomically(step.targetPath, step.snapshotBuffer)
  }

  return { restoredCount: plan.length }
}
