import { isPinnedIndexEntry, startOfToday } from '@/lib/workbench-today-stats'

export type Completion = {
  key: string
  sessionId: string
  name: string
  at: number
  ok: boolean
  status: string
}

export type OverallRunStats = {
  runs: number | null
  success: number | null
}

type MetaEntry = {
  id?: string
  title?: string
  preview?: string
  pinnedAt?: string | null
  lastModified?: string | null
  taskFinishedAt?: string | null
  taskStatus?: string | null
}

const PAGE_SIZE = 200
const MAX_PAGES = 3
const COMPLETION_CAP = 24

/** 只认当天完成、且带会话 id 的快照；idle 视为正常结束，error/aborted 视为未成功。 */
export function toCompletions(values: MetaEntry[], dayStart: number): Completion[] {
  const out: Completion[] = []
  for (const value of values) {
    const at = value.taskFinishedAt ? Date.parse(value.taskFinishedAt) : Number.NaN
    const id = (value.id || '').trim()
    if (!id || !Number.isFinite(at) || at < dayStart) continue
    const status = value.taskStatus || ''
    const rawName = (value.title || value.preview || id.slice(0, 8)).trim().split('\n')[0]
    out.push({
      key: `hist:${id}:${value.taskFinishedAt}`,
      sessionId: id,
      name: rawName.slice(0, 48) || id.slice(0, 8),
      at,
      ok: status === 'idle',
      status,
    })
  }
  return out.sort((a, b) => b.at - a.at)
}

/** 按 lastModified 倒序翻页，翻到昨天即停；单源失败时降级为空列表。 */
export async function fetchTodayCompletions(now: number = Date.now()): Promise<Completion[]> {
  const dayStart = startOfToday(now)
  const out: Completion[] = []
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await fetch(
        `/api/storage/sessions-metadata/index/lastModified?direction=desc&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
        { cache: 'no-store' },
      )
      if (!res.ok) break
      const payload = await res.json().catch(() => null)
      const values: MetaEntry[] = Array.isArray(payload?.values) ? payload.values : []
      if (values.length === 0) break
      let reachedPast = false
      for (const value of values) {
        const modified = value.lastModified ? Date.parse(value.lastModified) : Number.NaN
        if (!Number.isFinite(modified)) continue
        if (modified >= dayStart) continue
        if (isPinnedIndexEntry(value)) continue
        reachedPast = true
        break
      }
      out.push(...toCompletions(values, dayStart))
      if (reachedPast || values.length < PAGE_SIZE || out.length >= COMPLETION_CAP) break
    }
  } catch {
    return []
  }
  return out.slice(0, COMPLETION_CAP)
}

async function runTotal(status: 'success' | 'failed'): Promise<number | null> {
  try {
    const res = await fetch(`/api/scheduled-tasks/runs?page=1&pageSize=1&status=${status}`, { cache: 'no-store' })
    if (!res.ok) return null
    const payload = await res.json().catch(() => null)
    return typeof payload?.total === 'number' && Number.isFinite(payload.total) ? payload.total : null
  } catch {
    return null
  }
}

/** 不带时间窗的全部运行计数；单源失败时返回 null，让仪表保持空态。 */
export async function fetchOverallRunStats(): Promise<OverallRunStats> {
  const [success, failed] = await Promise.all([runTotal('success'), runTotal('failed')])
  return {
    runs: success !== null && failed !== null ? success + failed : null,
    success,
  }
}
