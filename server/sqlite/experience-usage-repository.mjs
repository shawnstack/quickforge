import { getSqliteStorage } from './database.mjs'

/**
 * The experience library's usage counters.
 *
 * One row per experience: how many times it was opened, and when that last
 * happened. Aggregated rather than one row per read: the only consumer is the
 * Settings list, nobody wants the individual history, and an append log would
 * grow with every read forever.
 *
 * Written only by `read_memory_note` (scope "experience"). The curator reads
 * through the same tool but passes `{ countUsage: false }` — its reads are
 * maintenance, not use, and counting them would inflate every pass.
 */

export function createExperienceUsageRepository(handle = getSqliteStorage()) {
  if (!handle || typeof handle.prepare !== 'function') {
    throw new TypeError('Experience usage repository requires a SQLite storage handle')
  }

  const upsert = handle.prepare(`INSERT INTO experience_reads (name, read_count, last_read_at)
    VALUES (?, 1, ?)
    ON CONFLICT(name) DO UPDATE SET
      read_count = read_count + 1,
      last_read_at = MAX(last_read_at, excluded.last_read_at)`)
  const mergeRow = handle.prepare(`INSERT INTO experience_reads (name, read_count, last_read_at)
    VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      read_count = read_count + excluded.read_count,
      last_read_at = MAX(last_read_at, excluded.last_read_at)`)
  const findRow = handle.prepare('SELECT read_count, last_read_at FROM experience_reads WHERE name = ?')
  const deleteRow = handle.prepare('DELETE FROM experience_reads WHERE name = ?')

  return {
    /** Count one read. `name` is the note's own file name, as the reader resolved it. */
    recordRead(name, readAt = Date.now()) {
      const key = String(name ?? '').trim()
      if (!key) return null
      const at = Math.max(0, Math.trunc(Number(readAt) || 0))
      upsert.run(key, at)
      return { name: key, readAt: at }
    },

    /** Move usage counts when an experience file is renamed, merging if the destination already has stats. */
    renameEntry(fromName, toName) {
      const fromKey = String(fromName ?? '').trim()
      const toKey = String(toName ?? '').trim()
      if (!fromKey || !toKey || fromKey === toKey) return false
      const existing = findRow.get(fromKey)
      if (!existing) return false
      mergeRow.run(toKey, Number(existing.read_count) || 0, Number(existing.last_read_at) || 0)
      deleteRow.run(fromKey)
      return true
    },

    /** Remove a retired experience's usage row so archived entries do not linger as orphans. */
    deleteEntry(name) {
      const key = String(name ?? '').trim()
      if (!key) return false
      return deleteRow.run(key).changes > 0
    },

    /** Drop usage rows whose files no longer exist on disk after a snapshot restore. */
    pruneMissing(validNames) {
      const keep = new Set(Array.from(validNames || [], (name) => String(name ?? '').trim()).filter(Boolean))
      const rows = handle.prepare('SELECT name FROM experience_reads').all()
      let removed = 0
      for (const row of rows) {
        if (!keep.has(row.name)) {
          deleteRow.run(row.name)
          removed += 1
        }
      }
      return removed
    },

    /**
     * name → { readCount, lastReadAt }.
     *
     * Whole-table read on purpose: the row count is the number of experiences,
     * which is bounded by the library itself (the index stops at 200).
     */
    listUsage() {
      const rows = handle.prepare('SELECT name, read_count, last_read_at FROM experience_reads').all()
      return new Map(rows.map((row) => [row.name, {
        readCount: Number(row.read_count),
        lastReadAt: Number(row.last_read_at),
      }]))
    },
  }
}
