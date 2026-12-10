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

export type WorkbenchSession = {
  id: string
  title: string
  preview: string
  scope: 'global' | 'project'
  projectId: string | null
  lastModified: number
  createdAt: number
  pinnedAt: number | null
  messageCount: number
  totalTokens: number
  inputTokens: number
  outputTokens: number
  thinkingLevel: string
  taskStatus: string
  taskFinishedAt: number | null
}

export type WorkbenchProject = {
  id: string
  name: string
  path: string
  lastOpenedAt: number | null
}

export type ProjectTokenShare = {
  projectId: string
  name: string
  tokens: number
  percent: number
}

type MetaEntry = {
  id?: string
  title?: string
  preview?: string
  scope?: string
  projectId?: string | null
  createdAt?: string | null
  pinnedAt?: string | null
  archivedAt?: string | null
  lastModified?: string | null
  messageCount?: number | null
  thinkingLevel?: string | null
  taskFinishedAt?: string | null
  taskStatus?: string | null
  usage?: {
    input?: number | null
    output?: number | null
    totalTokens?: number | null
  } | null
}

type RawProject = {
  id?: string
  name?: string
  path?: string
  lastOpenedAt?: string | null
  kind?: string
}

const PAGE_SIZE = 200
const MAX_PAGES = 3
const COMPLETION_CAP = 24
const RECENT_SESSION_FETCH = 60
const RECENT_SESSION_CAP = 32

function parseFinite(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** 转为最近工作会话：排除已归档、保留真实活跃时间戳并按 lastModified 倒序。 */
export function toRecentSessions(values: MetaEntry[]): WorkbenchSession[] {
  const byId = new Map<string, WorkbenchSession>()
  for (const value of values) {
    const id = (value.id || '').trim()
    if (!id || value.archivedAt) continue
    const lastModified = parseFinite(value.lastModified) ?? parseFinite(value.createdAt)
    if (lastModified === null) continue
    const createdAt = parseFinite(value.createdAt) ?? lastModified
    const pinnedAt = isPinnedIndexEntry(value) ? parseFinite(value.pinnedAt) : null
    const rawTitle = (value.title || value.preview || id.slice(0, 8)).trim().split('\n')[0]
    const preview = (value.preview || '').replace(/\s+/g, ' ').trim()
    const item: WorkbenchSession = {
      id,
      title: rawTitle.slice(0, 80) || id.slice(0, 8),
      preview: preview.slice(0, 160),
      scope: value.scope === 'project' && value.projectId ? 'project' : 'global',
      projectId: value.projectId ? String(value.projectId) : null,
      lastModified,
      createdAt,
      pinnedAt,
      messageCount: nonNegativeNumber(value.messageCount),
      totalTokens: nonNegativeNumber(value.usage?.totalTokens),
      inputTokens: nonNegativeNumber(value.usage?.input),
      outputTokens: nonNegativeNumber(value.usage?.output),
      thinkingLevel: typeof value.thinkingLevel === 'string' ? value.thinkingLevel : '',
      taskStatus: typeof value.taskStatus === 'string' ? value.taskStatus : '',
      taskFinishedAt: parseFinite(value.taskFinishedAt),
    }
    const prev = byId.get(id)
    if (!prev || item.lastModified > prev.lastModified) byId.set(id, item)
  }
  return [...byId.values()]
    .sort((a, b) => b.lastModified - a.lastModified)
    .slice(0, RECENT_SESSION_CAP)
}

/** 拉取最近会话：置顶会话排在索引头部，若首屏置顶过多则补拉非置顶段，防止旧置顶挤掉今日活跃会话。 */
export async function fetchRecentSessions(): Promise<WorkbenchSession[]> {
  try {
    const res = await fetch(
      `/api/storage/sessions-metadata/index/lastModified?direction=desc&limit=${RECENT_SESSION_FETCH}&offset=0`,
      { cache: 'no-store' },
    )
    if (!res.ok) return []
    const payload = await res.json().catch(() => null)
    const values: MetaEntry[] = Array.isArray(payload?.values) ? payload.values : []
    const unpinnedCount = values.filter((entry) => !isPinnedIndexEntry(entry)).length
    if (values.length >= RECENT_SESSION_FETCH && unpinnedCount < RECENT_SESSION_CAP) {
      const extraRes = await fetch(
        `/api/storage/sessions-metadata/index/lastModified?direction=desc&pinned=exclude&limit=${RECENT_SESSION_CAP}&offset=0`,
        { cache: 'no-store' },
      ).catch(() => null)
      if (extraRes?.ok) {
        const extraPayload = await extraRes.json().catch(() => null)
        const extraValues: MetaEntry[] = Array.isArray(extraPayload?.values) ? extraPayload.values : []
        return toRecentSessions([...values, ...extraValues])
      }
    }
    return toRecentSessions(values)
  } catch {
    return []
  }
}

/** 过滤掉 bot 专属目录并按最近打开时间倒序。 */
export function toVisibleProjects(values: RawProject[]): WorkbenchProject[] {
  const out: WorkbenchProject[] = []
  for (const item of values) {
    const id = (item.id || '').trim()
    if (!id || item.kind === 'bot') continue
    out.push({
      id,
      name: (item.name || id).trim(),
      path: (item.path || '').trim(),
      lastOpenedAt: parseFinite(item.lastOpenedAt),
    })
  }
  return out.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
}

/** 读取已注册项目列表；失败时降级为空数组。 */
export async function fetchWorkbenchProjects(): Promise<WorkbenchProject[]> {
  try {
    const res = await fetch('/api/project', { cache: 'no-store' })
    if (!res.ok) return []
    const payload = await res.json().catch(() => null)
    const list: RawProject[] = Array.isArray(payload?.projects) ? payload.projects : []
    return toVisibleProjects(list)
  } catch {
    return []
  }
}

export type RhythmTick = {
  pct: number
  label: string
}

export type RhythmDot = {
  sessionId: string
  title: string
  at: number
  pct: number
  tone: 'running' | 'error' | 'focus' | 'idle'
}

export type TodayRhythm = {
  ticks: RhythmTick[]
  dots: RhythmDot[]
}

/** 从项目名称提取 2 位紧凑缩略标。 */
export function projectMark(name: string): string {
  const cleaned = name.trim()
  if (!cleaned) return 'QF'
  const parts = cleaned.split(/[\s\-_./]+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase()
  return cleaned.slice(0, 2).toUpperCase()
}

/** 计算今日活动节奏轴：按今日真实活跃时间戳铺开，今日无活跃时返回空。 */
export function computeTodayRhythm(
  sessions: WorkbenchSession[],
  runningIds: ReadonlySet<string>,
  focusId: string | null,
  now: number,
  fmtTime: (ts: number) => string,
  nowLabel: string,
): TodayRhythm {
  const dayStart = startOfToday(now)
  const todayItems = sessions.filter((s) => s.lastModified >= dayStart && s.lastModified <= now + 60_000)
  if (todayItems.length === 0) return { ticks: [], dots: [] }
  const earliest = todayItems.reduce((min, s) => Math.min(min, s.lastModified), now)
  const hourMs = 3_600_000
  const spanFloor = Math.max(dayStart, Math.floor(Math.min(earliest, now - hourMs) / hourMs) * hourMs)
  const span = Math.max(hourMs, now - spanFloor)
  const totalHours = Math.max(1, Math.ceil(span / hourMs))
  const stepHours = Math.max(1, Math.ceil(totalHours / 4))
  const ticks: RhythmTick[] = []
  for (let at = spanFloor; at < now - 15 * 60_000; at += stepHours * hourMs) {
    ticks.push({ pct: Math.max(0, Math.min(92, ((at - spanFloor) / span) * 100)), label: fmtTime(at) })
  }
  ticks.push({ pct: 100, label: nowLabel })
  const dots: RhythmDot[] = todayItems.map((s) => {
    const pct = Math.max(2, Math.min(98, ((Math.min(s.lastModified, now) - spanFloor) / span) * 100))
    const tone: RhythmDot['tone'] = runningIds.has(s.id)
      ? 'running'
      : s.taskStatus === 'error'
        ? 'error'
        : s.id === focusId
          ? 'focus'
          : 'idle'
    return { sessionId: s.id, title: s.title, at: s.lastModified, pct, tone }
  })
  return { ticks, dots }
}

/** 统计今日有活跃会话的可见项目数。 */
export function countTodayActiveProjects(
  sessions: WorkbenchSession[],
  projects: WorkbenchProject[],
  now: number,
): number {
  const dayStart = startOfToday(now)
  const visible = new Set(projects.map((project) => project.id))
  const active = new Set<string>()
  for (const session of sessions) {
    if (session.lastModified < dayStart || !session.projectId) continue
    if (visible.size > 0 && !visible.has(session.projectId)) continue
    active.add(session.projectId)
  }
  return active.size
}

/** 汇总今日各项目 Token 占比；仅统计有真实用量的可见项目，不编造份额。 */
export function buildProjectTokenMix(
  sessions: WorkbenchSession[],
  projects: WorkbenchProject[],
  nowOrDayStart: number,
): ProjectTokenShare[] {
  const dayStart = startOfToday(nowOrDayStart)
  const projectMap = new Map(projects.map((project) => [project.id, project.name]))
  const totals = new Map<string, number>()
  for (const session of sessions) {
    if (session.lastModified < dayStart || session.totalTokens <= 0 || !session.projectId) continue
    if (!projectMap.has(session.projectId)) continue
    totals.set(session.projectId, (totals.get(session.projectId) ?? 0) + session.totalTokens)
  }
  const ranked = [...totals.entries()]
    .map(([projectId, tokens]) => ({ projectId, name: projectMap.get(projectId) ?? projectId, tokens }))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 4)
  const sum = ranked.reduce((acc, item) => acc + item.tokens, 0)
  if (sum <= 0) return []
  return ranked.map((item) => ({
    ...item,
    percent: Math.max(1, Math.round((item.tokens / sum) * 100)),
  }))
}

/** 切换单条会话的置顶状态：先读完整 metadata 再回写，避免覆盖其他字段。 */
export async function toggleWorkbenchSessionPin(sessionId: string): Promise<number | null> {
  const keyUrl = `/api/storage/sessions-metadata/key/${encodeURIComponent(sessionId)}`
  const getRes = await fetch(keyUrl, { cache: 'no-store' })
  if (!getRes.ok) throw new Error(`HTTP ${getRes.status}`)
  const payload = await getRes.json().catch(() => null)
  const metadata = payload?.value
  if (!metadata || typeof metadata !== 'object') throw new Error('Session metadata not found')
  const pinnedAtIso = isPinnedIndexEntry(metadata as { pinnedAt?: string | null }) ? null : new Date().toISOString()
  const putRes = await fetch(keyUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: { ...(metadata as Record<string, unknown>), pinnedAt: pinnedAtIso } }),
  })
  if (!putRes.ok) throw new Error(`HTTP ${putRes.status}`)
  return pinnedAtIso ? Date.parse(pinnedAtIso) : null
}

/** 在本地文件管理器打开项目目录。 */
export async function openWorkbenchProjectFolder(projectId: string): Promise<void> {
  const res = await fetch(`/api/project/${encodeURIComponent(projectId)}/open-in-explorer`, {
    method: 'POST',
  })
  if (res.ok) return
  const payload = await res.json().catch(() => null)
  throw new Error(payload?.error || `HTTP ${res.status}`)
}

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
