import { t } from '@/lib/i18n'
import type {
  MascotCatAccessoryId,
  MascotDeskbotAccessoryId,
  MascotShapeId,
  MascotTopperId,
} from './mascot/mascot-geometry'

export {
  MASCOT_CAT_ACCESSORIES,
  MASCOT_DESKBOT_ACCESSORIES,
  MASCOT_SHAPES,
  MASCOT_TOPPERS,
} from './mascot/mascot-geometry'
export type {
  MascotCatAccessoryId,
  MascotDeskbotAccessoryId,
  MascotShapeId,
  MascotTopperId,
} from './mascot/mascot-geometry'

export type BotHeartbeat = {
  enabled: boolean
  alwaysWake: boolean
  intervalMinutes: number
  nextRunAt: string | null
  lastWakeAt: string | null
  lastSessionId: string | null
  lastIdleReason: string | null
  lastError: string | null
  consecutiveFailures?: number
}

export type BotMascot = {
  shape: MascotShapeId
  topper: MascotTopperId
  catAccessory?: MascotCatAccessoryId
  deskbotAccessory?: MascotDeskbotAccessoryId
  body: string
  eye: string
  animated: boolean
  showOnComposer: boolean
}

export type BotSummary = {
  id: string
  name: string
  workspacePath: string
  memoryFile: string
  projectId: string | null
  managedProjectIds?: string[]
  sessionId: string | null
  thinkingLevel: string
  accessMode: string
  heartbeat: BotHeartbeat
  mascot: BotMascot
  sortOrder?: number | null
  createdAt: string
  updatedAt: string
  busy?: boolean
  status?: string
  lastActivityAt?: string | null
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...init?.headers,
    },
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw Object.assign(new Error(payload?.error || t('requestFailed')), { status: response.status })
  return payload as T
}

export async function fetchBots(): Promise<BotSummary[]> {
  const payload = await requestJson<{ bots: BotSummary[] }>('/api/bots')
  return payload.bots ?? []
}

/** 读取单个 bot 原样详情（包含心跳关闭时仍保留的最近错误）。 */
export async function fetchBot(botId: string): Promise<BotSummary> {
  const payload = await requestJson<{ bot: BotSummary; busy?: boolean; status?: string }>(
    `/api/bots/${encodeURIComponent(botId)}`,
  )
  return {
    ...payload.bot,
    ...(payload.busy !== undefined ? { busy: payload.busy } : {}),
    ...(payload.status !== undefined ? { status: payload.status } : {}),
  }
}

export type CreateBotOptions = {
  mascot?: Partial<BotMascot>
  goal?: string
  heartbeat?: Partial<Pick<BotHeartbeat, 'enabled' | 'alwaysWake' | 'intervalMinutes'>>
}

function isCreateBotOptions(value: Partial<BotMascot> | CreateBotOptions | undefined): value is CreateBotOptions {
  if (!value || typeof value !== 'object') return false
  return 'mascot' in value || 'goal' in value || 'heartbeat' in value
}

export async function createBot(
  name: string,
  mascotOrOptions?: Partial<BotMascot> | CreateBotOptions,
): Promise<BotSummary> {
  const body = isCreateBotOptions(mascotOrOptions)
    ? {
        name,
        ...(mascotOrOptions.mascot ? { mascot: mascotOrOptions.mascot } : {}),
        ...(mascotOrOptions.goal?.trim() ? { goal: mascotOrOptions.goal.trim() } : {}),
        ...(mascotOrOptions.heartbeat ? { heartbeat: mascotOrOptions.heartbeat } : {}),
      }
    : (mascotOrOptions ? { name, mascot: mascotOrOptions } : { name })
  const payload = await requestJson<{ bot: BotSummary }>('/api/bots', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return payload.bot
}

export type BotPatch = {
  name?: string
  thinkingLevel?: string
  accessMode?: string
  heartbeat?: Partial<BotHeartbeat>
  mascot?: Partial<BotMascot>
}

export async function patchBot(botId: string, patch: BotPatch): Promise<BotSummary> {
  const payload = await requestJson<{ bot: BotSummary }>(`/api/bots/${encodeURIComponent(botId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
  return payload.bot
}

/** 整组重排：服务端重编 sortOrder 并按新顺序返回全部 bot。 */
export async function reorderBots(orderedIds: string[]): Promise<BotSummary[]> {
  const payload = await requestJson<{ bots: BotSummary[] }>('/api/bots/reorder', {
    method: 'PUT',
    body: JSON.stringify({ orderedIds }),
  })
  return payload.bots ?? []
}

export async function deleteBot(botId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/bots/${encodeURIComponent(botId)}`, { method: 'DELETE' })
}

export function isBotConflict(error: unknown) {
  return error instanceof Error && 'status' in error && error.status === 409
}

export type BotMemory = { content: string; file: string; revision?: string | null }

export async function fetchBotMemory(botId: string) {
  return requestJson<BotMemory>(`/api/bots/${encodeURIComponent(botId)}/memory`)
}

export async function saveBotMemory(botId: string, content: string, expectedRevision?: string | null) {
  return requestJson<{ ok: boolean; revision?: string | null }>(`/api/bots/${encodeURIComponent(botId)}/memory`, {
    method: 'PUT',
    body: JSON.stringify({ content, expectedRevision }),
  })
}

export type BotReflectionFileChange = {
  path: string
  action: 'created' | 'modified' | 'deleted'
  addedLines: number
  removedLines: number
  beforeBytes?: number
  afterBytes?: number
}

export type BotReflectionReport = {
  id: string
  createdAt: string
  depth: 'light' | 'deep'
  trigger: 'manual' | 'scheduled'
  summary: string
  findings: Record<'memory' | 'heartbeat' | 'scripts' | 'tasks' | 'lessons', string>
  scripts: { path: string; duplicateOf?: string }[]
  limited: string[]
  suggestedNote?: string | null
  toolCalls?: number
  workspaceChanges?: BotReflectionFileChange[]
  snapshot?: null | {
    status: 'applied' | 'restored' | 'conflict'
    fileCount: number
  }
  proposal: null | {
    before: string
    after: string
    status: 'pending' | 'applied' | 'dismissed' | 'restored' | 'conflict'
  }
}

export type BotReflectionState = {
  settings: {
    enabled: boolean
    time: string
    mode: 'review' | 'safe'
    nextRunAt: string | null
    lastRunAt: string | null
    lastStatus: 'done' | 'unchanged' | 'failed' | null
    revision: number
  }
  running: boolean
  reports: BotReflectionReport[]
  nextCursor: string | null
}

export type BotReflectionRequest =
  | { cursor?: string }
  | ({ revision: number } & Partial<Pick<BotReflectionState['settings'], 'enabled' | 'time' | 'mode'>>)
  | { action: 'run' }
  | { action: 'restore'; reportId: string }

export function requestBotReflection(botId: string, request: BotReflectionRequest = {}) {
  const url = `/api/bots/${encodeURIComponent(botId)}/reflection`
  if ('revision' in request || 'action' in request) {
    return requestJson<BotReflectionState>(url, {
      method: 'revision' in request ? 'PATCH' : 'POST',
      body: JSON.stringify(request),
    })
  }
  return requestJson<BotReflectionState>(request.cursor ? `${url}?cursor=${encodeURIComponent(request.cursor)}` : url)
}

export type BotHeartbeatTemplatePayload = {
  content: string
  file: string
  isDefault: boolean
}

export async function fetchBotHeartbeatTemplate(botId: string): Promise<BotHeartbeatTemplatePayload> {
  return requestJson<BotHeartbeatTemplatePayload>(`/api/bots/${encodeURIComponent(botId)}/heartbeat-template`)
}

export async function saveBotHeartbeatTemplate(
  botId: string,
  content: string,
): Promise<BotHeartbeatTemplatePayload> {
  return requestJson<BotHeartbeatTemplatePayload>(`/api/bots/${encodeURIComponent(botId)}/heartbeat-template`, {
    method: 'PUT',
    body: JSON.stringify({ content }),
  })
}

export async function resetBotHeartbeatTemplate(botId: string): Promise<BotHeartbeatTemplatePayload> {
  return requestJson<BotHeartbeatTemplatePayload>(`/api/bots/${encodeURIComponent(botId)}/heartbeat-template`, {
    method: 'DELETE',
  })
}

/** 打开 bot 前先确保它那条会话在场；返回真正可用的 sessionId。 */
export async function ensureBotSessionOpen(botId: string): Promise<string> {
  const payload = await requestJson<{ sessionId: string }>(
    `/api/bots/${encodeURIComponent(botId)}/session`,
    { method: 'POST', body: JSON.stringify({}) },
  )
  return payload.sessionId
}

export async function wakeBot(botId: string): Promise<{ woke: boolean; reason: string }> {
  return requestJson<{ woke: boolean; reason: string }>(`/api/bots/${encodeURIComponent(botId)}/wake`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export const DEFAULT_HEARTBEAT_MINUTES = 15
export const MIN_HEARTBEAT_MINUTES = 5

export type HeartbeatIntervalUnit = 'minutes' | 'hours' | 'days'

const UNIT_MINUTES: Record<HeartbeatIntervalUnit, number> = { minutes: 1, hours: 60, days: 1440 }

/**
 * 分钟数 → 「数值 + 单位」：优先用能整除的最大单位回显。
 * 120 显示成「2 小时」、90 保持「90 分钟」——不把用户设的 90 分钟假装成 1.5 小时。
 */
export function splitHeartbeatInterval(minutes: number): { amount: string; unit: HeartbeatIntervalUnit } {
  const value = Math.max(MIN_HEARTBEAT_MINUTES, Math.round(Number(minutes) || MIN_HEARTBEAT_MINUTES))
  if (value % 1440 === 0) return { amount: String(value / 1440), unit: 'days' }
  if (value % 60 === 0) return { amount: String(value / 60), unit: 'hours' }
  return { amount: String(value), unit: 'minutes' }
}

/**
 * 「数值 + 单位」→ 分钟数。
 * 返回 null 表示这次输入不能提交（空、0、负数、非数字）——调用方据此保留原值，不要猜。
 */
export function heartbeatIntervalMinutes(
  amountInput: string | number,
  unit: HeartbeatIntervalUnit,
): number | null {
  const raw = typeof amountInput === 'number' ? amountInput : Number(String(amountInput).trim())
  if (!Number.isFinite(raw) || raw <= 0) return null
  const minutes = Math.round(raw * (UNIT_MINUTES[unit] ?? 1))
  return Math.max(MIN_HEARTBEAT_MINUTES, minutes)
}

/** 在系统文件管理器里打开这个 bot 的目录。服务端只放行本机调用，远端会拿到 403。 */
export async function openBotWorkspace(botId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/bots/${encodeURIComponent(botId)}/open-in-explorer`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export type FeedBotResult = {
  ok: boolean
  file: string
  willWakeSoon?: boolean
  wakeResult?: { woke: boolean; reason: string }
}

/** 投喂：写进 .bot/inbox.md。心跳开启时 30 秒内自动唤醒；传 wakeNow 可立刻触发一跳。 */
export async function feedBot(
  botId: string,
  text: string,
  options?: { wakeNow?: boolean },
): Promise<FeedBotResult> {
  return requestJson<FeedBotResult>(`/api/bots/${encodeURIComponent(botId)}/inbox`, {
    method: 'POST',
    body: JSON.stringify(options?.wakeNow ? { text, wakeNow: true } : { text }),
  })
}

/** 将服务端判活枚举转为可读文案。 */
export function formatBotIdleReason(reason: string | null | undefined): string {
  if (!reason) return '—'
  if (reason === 'idle') return t('botIdleReasonIdle')
  if (reason === 'busy') return t('botIdleReasonBusy')
  if (reason === 'generating') return t('botIdleReasonGenerating')
  return reason
}

export type BotStatusTone = 'busy' | 'error' | 'asleep' | 'idle'

export type BotStatusSummary = {
  text: string
  tone: BotStatusTone
}

/** 相对时间：分钟以内算「刚刚」，再往上给分钟 / 小时 / 天。 */
export function formatBotAwakeAgo(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 60_000) return t('botStatusJustNow')
  const minutes = Math.round(elapsedMs / 60_000)
  if (minutes < 60) return t('botStatusMinutesAgo', { n: minutes })
  const hours = Math.round(minutes / 60)
  if (hours < 24) return t('botStatusHoursAgo', { n: hours })
  return t('botStatusDaysAgo', { n: Math.round(hours / 24) })
}

/**
 * 侧栏每行的状态小字：它现在在干什么，或者上一次是什么时候醒的。
 *
 * 优先级从上到下 —— 越靠上越是「需要人知道」：出错压过在忙，在忙压过睡着，
 * 睡着压过「多久没醒」。心跳时间只在没事发生时才显示，不让时间把异常盖掉。
 *
 * 但「出错」只算现状：lastError 是上一次心跳失败的记录，靠下一次成功唤醒清掉；
 * 心跳关着时这条清除路径不存在了，它就是历史而非现状，不参与状态判定
 * （原文仍在设置抽屉的「最近错误」里可见）。enabled 字段缺失的旧记录仍按出错处理。
 *
 * 为什么不靠吉祥物动画表达：侧栏那只是 18px，眼睛的动作在这个尺寸上看不出来。
 * 运行状态按设计规范该保留文字（DESIGN_LANGUAGE「状态说明应保留文字」）。
 */
export function botStatusSummary(bot: BotSummary, now = Date.now()): BotStatusSummary {
  if (bot.heartbeat?.lastError && bot.heartbeat?.enabled !== false) {
    return { text: t('botStatusError'), tone: 'error' }
  }
  if (bot.busy || bot.status === 'running') return { text: t('botStatusBusy'), tone: 'busy' }
  if (bot.heartbeat?.enabled === false) return { text: t('botStatusAsleep'), tone: 'asleep' }
  const activity = bot.lastActivityAt ? Date.parse(bot.lastActivityAt) : Number.NaN
  const lastWake = bot.heartbeat?.lastWakeAt ? Date.parse(bot.heartbeat.lastWakeAt) : Number.NaN
  const latest = Number.isFinite(activity) ? activity : lastWake
  if (!Number.isFinite(latest)) return { text: t('botStatusNever'), tone: 'idle' }
  return { text: formatBotAwakeAgo(now - latest), tone: 'idle' }
}

export type BotSidebarProps = {
  mode: boolean
  bots: BotSummary[]
  activeBotId?: string
  loading?: boolean
  error?: string | null
  onSelect: (bot: BotSummary) => void
  onOpenSettings: (bot: BotSummary) => void
  onWake: (bot: BotSummary) => void
  onReorder?: (orderedIds: string[]) => void
  onToggleMode: () => void
  onStartNew: () => void
}
