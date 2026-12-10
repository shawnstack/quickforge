import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'

const LOG_RETENTION_DAYS = 7
const LOG_MAX_TOTAL_SIZE_MB = 100
const COMMAND_LOG_RETENTION_DAYS = 14
const COMMAND_LOG_MAX_TOTAL_SIZE_MB = 512

const MEMORY_LAYOUT_MOVES = Object.freeze([
  ['MEMORY.md', 'MEMORY.md'],
  ['working-memory', 'notes'],
  ['experiences', 'experiences'],
  ['dreaming-snapshots', 'snapshots'],
])

/** Unlink a file best-effort and return whether deletion succeeded. */
async function unlinkQuietly(filePath) {
  try {
    await fs.unlink(filePath)
    return true
  } catch {
    return false
  }
}

/** Stat a file best-effort and return null if it disappeared concurrently. */
async function statQuietly(filePath) {
  try {
    return await fs.stat(filePath)
  } catch {
    return null
  }
}

/** Enforce age and total-size retention caps on a list of file stat entries. */
async function enforceRetentionCaps(fileStats, initialSize, cutoff, maxBytes) {
  let totalSize = initialSize
  for (const file of fileStats) {
    if (file.mtime < cutoff) {
      if (await unlinkQuietly(file.path)) totalSize -= file.size
    }
  }
  if (totalSize > maxBytes) {
    const remaining = fileStats.filter((file) => file.mtime >= cutoff).sort((a, b) => a.mtime - b.mtime)
    for (const file of remaining) {
      if (totalSize <= maxBytes) break
      if (await unlinkQuietly(file.path)) totalSize -= file.size
    }
  }
}

/**
 * Create log retention, temp-agent cleanup, and memory-layout migration
 * maintenance tasks bound to one storage runtime context.
 */
export function createStorageMaintenance(ctx) {
  const { dataDir, logsDir, tempAgentsDir, memoryDirOf } = ctx
  let memoryLayoutMigration = null

  /** Enforce 14-day and 512MB caps on logs/commands/. */
  async function cleanOldCommandLogs() {
    try {
      const dir = path.join(logsDir, 'commands')
      const entries = await fs.readdir(dir).catch(() => [])
      const cutoff = Date.now() - COMMAND_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
      let totalSize = 0
      const fileStats = []
      for (const name of entries) {
        const filePath = path.join(dir, name)
        const stat = await statQuietly(filePath)
        if (!stat) continue
        totalSize += stat.size
        fileStats.push({ path: filePath, mtime: stat.mtimeMs, size: stat.size })
      }
      await enforceRetentionCaps(fileStats, totalSize, cutoff, COMMAND_LOG_MAX_TOTAL_SIZE_MB * 1024 * 1024)
    } catch {
      return
    }
  }

  /** Enforce 7-day and 100MB caps on all top-level log files, then prune command logs. */
  async function cleanOldLogs() {
    try {
      await fs.mkdir(logsDir, { recursive: true })
      const entries = await fs.readdir(logsDir, { withFileTypes: true })
      const cutoff = Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
      let totalSize = 0
      const fileStats = []

      for (const entry of entries) {
        if (!entry.isFile()) continue
        const filePath = path.join(logsDir, entry.name)
        const stat = await statQuietly(filePath)
        if (!stat) continue
        totalSize += stat.size
        fileStats.push({ name: entry.name, path: filePath, mtime: stat.mtimeMs, size: stat.size })
      }

      await enforceRetentionCaps(fileStats, totalSize, cutoff, LOG_MAX_TOTAL_SIZE_MB * 1024 * 1024)
      await cleanOldCommandLogs()
    } catch {
      return
    }
  }

  async function cleanOldTempAgents(retentionMs = 7 * 24 * 60 * 60 * 1000) {
    try {
      await fs.mkdir(tempAgentsDir, { recursive: true })
      const cutoff = Date.now() - retentionMs
      const sessionDirs = await fs.readdir(tempAgentsDir, { withFileTypes: true }).catch(() => [])
      for (const sessionDir of sessionDirs) {
        if (!sessionDir.isDirectory()) continue
        const sessionPath = path.join(tempAgentsDir, sessionDir.name)
        const runDirs = await fs.readdir(sessionPath, { withFileTypes: true }).catch(() => [])
        await Promise.all(runDirs.map(async (runDir) => {
          if (!runDir.isDirectory()) return
          const runPath = path.join(sessionPath, runDir.name)
          const stat = await statQuietly(runPath)
          if (stat && stat.mtimeMs < cutoff) {
            await fs.rm(runPath, { recursive: true, force: true }).catch(() => undefined)
          }
        }))
        const remaining = await fs.readdir(sessionPath).catch(() => [])
        if (remaining.length === 0) await fs.rm(sessionPath, { recursive: true, force: true }).catch(() => undefined)
      }
    } catch {
      return
    }
  }

  /** Return what the one-time memory layout move did, or null if already current. */
  function getMemoryLayoutMigration() {
    return memoryLayoutMigration
  }

  /**
   * Move legacy memory artefacts under `memory/` with a pre-move backup,
   * conflict parking, and rollback on failure.
   */
  async function migrateMemoryLayout(baseDir = dataDir) {
    const root = memoryDirOf(baseDir)
    const moves = []
    for (const [from, to] of MEMORY_LAYOUT_MOVES) {
      const oldPath = path.join(baseDir, from)
      if (!existsSync(oldPath)) continue
      const newPath = path.join(root, to)
      moves.push({ oldPath, newPath, conflict: existsSync(newPath) })
    }
    await fs.mkdir(root, { recursive: true })
    if (moves.length === 0) return null

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupDir = path.join(baseDir, '_backups', `memory-layout-${stamp}`)
    await fs.mkdir(backupDir, { recursive: true })
    for (const move of moves) {
      await fs.cp(move.oldPath, path.join(backupDir, path.basename(move.oldPath)), { recursive: true })
    }

    const done = []
    let conflicts = 0
    try {
      for (const move of moves) {
        if (move.conflict) {
          const parked = path.join(backupDir, 'conflict', path.basename(move.oldPath))
          await fs.mkdir(path.dirname(parked), { recursive: true })
          await fs.rename(move.oldPath, parked)
          conflicts += 1
          continue
        }
        await fs.rename(move.oldPath, move.newPath)
        done.push(move)
      }
    } catch (error) {
      for (const move of done.reverse()) {
        await fs.rename(move.newPath, move.oldPath).catch(() => undefined)
      }
      throw new Error(`Memory layout migration failed and was rolled back: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }

    memoryLayoutMigration = { moved: done.length, conflicts, backupDir }
    return memoryLayoutMigration
  }

  return {
    cleanOldLogs,
    cleanOldCommandLogs,
    cleanOldTempAgents,
    getMemoryLayoutMigration,
    migrateMemoryLayout,
  }
}
