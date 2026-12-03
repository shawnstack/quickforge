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

  // The counter is incremented inside the statement: reading the old value and
  // writing it back would lose one of two concurrent reads.
  const upsert = handle.prepare(`INSERT INTO experience_reads (name, read_count, last_read_at)
    VALUES (?, 1, ?)
    ON CONFLICT(name) DO UPDATE SET
      read_count = read_count + 1,
      last_read_at = MAX(last_read_at, excluded.last_read_at)`)

  return {
    /** Count one read. `name` is the note's own file name, as the reader resolved it. */
    recordRead(name, readAt = Date.now()) {
      const key = String(name ?? '').trim()
      if (!key) return null
      const at = Math.max(0, Math.trunc(Number(readAt) || 0))
      upsert.run(key, at)
      return { name: key, readAt: at }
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
