import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { atomicProjectConfigUpdate, dataDir, readStore, atomicUpdate } from './storage.mjs'
import { readWorkspaceMemoryFile, workspaceMemoryFileExists, writeWorkspaceMemoryFile } from './global-memory.mjs'
import {
  BOT_INBOX_ARCHIVE_FILE,
  BOT_INBOX_FILE,
  BOT_META_DIR,
  appendBotInbox,
  archiveClaimedInbox,
  claimBotInbox,
  readBotInbox,
  releaseClaimedInbox,
} from './bot-inbox.mjs'

export {
  BOT_INBOX_ARCHIVE_FILE,
  BOT_INBOX_FILE,
  BOT_META_DIR,
  appendBotInbox,
  archiveClaimedInbox,
  claimBotInbox,
  readBotInbox,
  releaseClaimedInbox,
}

export const BOT_STORE = 'bots'
export const BOT_DIR_NAME = 'bots'
export const BOT_MEMORY_FILE = 'MEMORY.md'
export const BOT_HEARTBEAT_TEMPLATE_FILE = path.join(BOT_META_DIR, 'heartbeat.md')
export const DEFAULT_HEARTBEAT_MINUTES = 15
export const MIN_HEARTBEAT_MINUTES = 5
export const MAX_IDLE_WAKE_MINUTES = 180
export const MAX_FAILURE_BACKOFF_MINUTES = 360

export const BOT_SESSION_ID_PREFIX = 'bot-'

/** 这条会话 id 是不是 bot 的持久会话（前缀约定，不读 bots store）。 */
export function isBotOwnedSessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.startsWith(BOT_SESSION_ID_PREFIX)
}

export const MASCOT_SERIES = ['cats', 'orbs', 'editorial']
export const MASCOT_SHAPES = [
  'cat_kuro', 'cat_fold', 'cat_calico', 'cat_siam', 'cat_loaf', 'cat_peek',
  'orb_aura', 'orb_astrolabe', 'orb_enso', 'ed_sora', 'ed_quill',
]
export const MASCOT_COATS = ['paper', 'cream', 'ink']
export const DEFAULT_MASCOT = { shape: 'cat_kuro', coat: 'paper', body: '#C46D4E', eye: '#1E2027', animated: true, showOnComposer: true }
const MASCOT_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const LEGACY_MASCOT_SHAPES = { mochi: 'cat_kuro', deskbot: 'orb_astrolabe', classic: 'orb_aura' }

/** 将旧版四形态（mochi/deskbot/cat/classic）平滑映射到系列化新形态。 */
export function resolveMascotShape(candidate, context = null) {
  if (typeof candidate !== 'string') return null
  if (MASCOT_SHAPES.includes(candidate)) return candidate
  if (candidate === 'cat') return context?.catAccessory === 'floppy' ? 'cat_fold' : 'cat_kuro'
  return LEGACY_MASCOT_SHAPES[candidate] ?? null
}

const INVALID_NAME_CHARS = /[\\/:*?"<>|]/
const MAX_NAME_LENGTH = 40

/** 所有 bot 的目录都落在这里：<dataDir>/bots/<目录名> */
export function botsRootDir() {
  return path.join(dataDir, BOT_DIR_NAME)
}

/**
 * 目录名：`bot-<id 前 8 位>`，**不再用显示名**。
 *
 * 早先目录名就是 bot 名字，于是目录同时承担了三件互相拉扯的事：给人看、当路径、
 * 保证唯一。中文名要切输入法才能 `cd` 进去；改过名的 bot 目录还叫旧名字，新建一个
 * 同名 bot 就会算到同一个目录里；大小写或 Unicode 归一化差异也能让两个名字映射到
 * 同一个目录（macOS 的文件系统不区分大小写）。
 *
 * 现在唯一性由 id 保证，可读性交给界面显示 `bot.name` —— 名字随便改，路径不动。
 * 老记录里已经存了 `workspacePath`，`normalizeBotRecord` 优先用它，所以这个改动
 * 不会搬动已有 bot 的目录。
 */
export function botWorkspacePath(botId) {
  const compact = String(botId ?? '').replace(/[^0-9a-zA-Z]/g, '')
  return path.join(botsRootDir(), `bot-${compact.slice(0, 8)}`)
}

/**
 * Bot 名字直接当目录名用，所以规则比项目名更严：不许路径分隔符、不许控制字符、
 * 不许前导点（避免生成隐藏目录）。
 */
export function normalizeBotName(input) {
  const raw = String(input ?? '').trim()
  if (!raw) {
    const error = new Error('Bot name is required')
    error.statusCode = 400
    error.errorCode = 'BOT_NAME_REQUIRED'
    throw error
  }
  if (raw.length > MAX_NAME_LENGTH) {
    const error = new Error(`Bot name is too long (max ${MAX_NAME_LENGTH})`)
    error.statusCode = 400
    error.errorCode = 'BOT_NAME_TOO_LONG'
    throw error
  }
  if (INVALID_NAME_CHARS.test(raw) || raw.startsWith('.')) {
    const error = new Error('Bot name contains invalid characters')
    error.statusCode = 400
    error.errorCode = 'BOT_NAME_INVALID'
    throw error
  }
  for (const char of raw) {
    if (char.charCodeAt(0) < 32) {
      const error = new Error('Bot name contains invalid characters')
      error.statusCode = 400
      error.errorCode = 'BOT_NAME_INVALID'
      throw error
    }
  }
  return raw
}

function nowIso() {
  return new Date().toISOString()
}

function memoryFilePath(workspacePath) {
  return path.join(workspacePath, BOT_MEMORY_FILE)
}

/**
 * 把绝对路径显示成 `~/…`（在家目录下时），否则原样返回。
 *
 * 早先这里直接拼 `'~/' + 'bots/' + name`，写出来是 `~/bots/<名字>`——
 * 但真实目录在 `<dataDir>/bots/<目录名>`，而 dataDir 默认是 `~/.quickforge`。
 * 照着模板去找自己家的人会找错地方（这是它自己读 MEMORY.md 时发现的）。
 */
function displayPath(absolutePath) {
  const home = os.homedir()
  if (home && absolutePath.startsWith(home + path.sep)) {
    return `~${absolutePath.slice(home.length)}`
  }
  return absolutePath
}

function defaultMemoryTemplate(name, workspacePath, goal = '') {
  const trimmedGoal = typeof goal === 'string' ? goal.trim() : ''
  const goalSection = trimmedGoal ? `\n## 职责与目标\n${trimmedGoal}\n` : ''
  return `# ${name}

常驻 bot。目录：\`${displayPath(workspacePath)}\`。这份记忆是我的，结构由我定，下面只是起点，不好用就改。
${goalSection}
## 在做的事
（下一件事从这挑：是什么 / 为什么值得 / 卡在哪）

## 等用户
（要他拍板的事，一条一件）

## 踩过的坑
（怎么踩的 / 下次怎么绕）

---
这份文件保持一屏读完；细节放目录里的文件，这里只留去找它们的线索。
`
}

/**
 * 心跳操作模板的种子。刻意保持引导式——给判断标准和纪律，不给场景化步骤，
 * 避免把某个场景的固定行动过拟合成「永远先做 X」。半径不在文件里：它每轮都在
 * 系统提示词的 <bot_identity> 里（心跳时固定头再重申一遍），这里再写一份只是
 * 多一处会漂移的副本。首尾的硬契约（[报告]、不 commit）由服务端拼接，bot 改不掉。
 */
export function defaultHeartbeatTemplate() {
  return `# 我的心跳操作模板

每次醒来我按这个干活；它和记忆一样是我的，不好用就改（改完下一跳生效）。

## 醒来先接上上次的自己
MEMORY.md 是我的记忆，不是别人的模板——结构不好用就重组，装不下就拆成目录里的文件、只在一屏能读完的记忆里留线索。怎么记我说了算，标准只有一个：下次醒来的我能快速接上。

## 做一件值得做的事
什么是值得，我自己判断——线索在记忆里、投喂里、会话与项目的变化里（git、测试、坏味道）；改动小、见效快、失败了只亏一跳的先做。做了就做透；确实没有就探索出候选，或明说这一跳不动手、为什么。

## 留痕与回滚
动手前留痕，做完记录：改自己目录先备份；动别的项目走子会话并让它留痕；做完在 .bot/worklog.md 记一行。能回滚的事，大胆做，不用请示。要用户拍板的，写进记忆等他。
`
}

/**
 * 吉祥物外观：系列款型（shape）+ 纸面质感（coat）+ 点缀色（body）+ 兼容色（eye）+ 动效/输入框开关。
 * 非法枚举或颜色退回上一次的值，再退回默认值 —— 坏数据不该把形象变成透明。
 */
export function normalizeMascot(input, previous = null) {
  const source = input && typeof input === 'object' ? input : {}
  const shape = resolveMascotShape(source.shape, source) ?? resolveMascotShape(previous?.shape, previous) ?? DEFAULT_MASCOT.shape
  const coat = typeof source.coat === 'string' && MASCOT_COATS.includes(source.coat)
    ? source.coat
    : (typeof previous?.coat === 'string' && MASCOT_COATS.includes(previous.coat) ? previous.coat : DEFAULT_MASCOT.coat)
  const pick = (key) => {
    const candidate = source[key]
    if (typeof candidate === 'string' && MASCOT_COLOR_PATTERN.test(candidate)) return candidate.toUpperCase()
    const fallback = previous?.[key]
    return typeof fallback === 'string' && MASCOT_COLOR_PATTERN.test(fallback) ? fallback.toUpperCase() : DEFAULT_MASCOT[key]
  }
  const flag = (key) => (source[key] === undefined ? (previous?.[key] ?? DEFAULT_MASCOT[key]) : source[key] === true)
  return { shape, coat, body: pick('body'), eye: pick('eye'), animated: flag('animated'), showOnComposer: flag('showOnComposer') }
}

function normalizeHeartbeat(input, previous = null) {
  const source = input && typeof input === 'object' ? input : {}
  const fallbackMinutes = previous?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES
  const rawMinutes = Number(source.intervalMinutes ?? fallbackMinutes)
  const intervalMinutes = Number.isFinite(rawMinutes)
    ? Math.max(MIN_HEARTBEAT_MINUTES, Math.round(rawMinutes))
    : fallbackMinutes
  const rawFailures = source.consecutiveFailures
  const prevFailures = Number.isInteger(previous?.consecutiveFailures) && previous.consecutiveFailures >= 0
    ? previous.consecutiveFailures
    : 0
  const consecutiveFailures = Number.isInteger(rawFailures) && rawFailures >= 0 ? rawFailures : prevFailures
  return {
    enabled: source.enabled === undefined ? (previous?.enabled ?? true) : source.enabled === true,
    alwaysWake: source.alwaysWake === undefined ? (previous?.alwaysWake ?? false) : source.alwaysWake === true,
    intervalMinutes,
    nextRunAt: source.nextRunAt === null
      ? null
      : (typeof source.nextRunAt === 'string' ? source.nextRunAt : (previous?.nextRunAt ?? null)),
    lastWakeAt: typeof source.lastWakeAt === 'string' ? source.lastWakeAt : (previous?.lastWakeAt ?? null),
    lastSessionId: typeof source.lastSessionId === 'string' ? source.lastSessionId : (previous?.lastSessionId ?? null),
    lastIdleReason: source.lastIdleReason === null
      ? null
      : (typeof source.lastIdleReason === 'string' ? source.lastIdleReason : (previous?.lastIdleReason ?? null)),
    lastError: source.lastError === null
      ? null
      : (typeof source.lastError === 'string' ? source.lastError : (previous?.lastError ?? null)),
    consecutiveFailures,
  }
}

export function normalizeReflection(input) {
  const source = input && typeof input === 'object' ? input : {}
  return {
    enabled: source.enabled === true,
    time: typeof source.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(source.time) ? source.time : '03:30',
    mode: source.mode === 'review' ? 'review' : 'safe',
    nextRunAt: typeof source.nextRunAt === 'string' ? source.nextRunAt : null,
    lastRunAt: typeof source.lastRunAt === 'string' ? source.lastRunAt : null,
    lastStatus: ['done', 'unchanged', 'failed'].includes(source.lastStatus) ? source.lastStatus : null,
    revision: Number.isSafeInteger(source.revision) && source.revision >= 0 ? source.revision : 0,
    fingerprint: typeof source.fingerprint === 'string' ? source.fingerprint : null,
    lastDeepAt: typeof source.lastDeepAt === 'string' ? source.lastDeepAt : null,
  }
}

function withReflection(bot) {
  return bot ? { ...bot, reflection: normalizeReflection(bot.reflection) } : null
}

function normalizeManagedProjectIds(source, previous) {
  return [...new Set((Array.isArray(source.managedProjectIds) ? source.managedProjectIds : (previous?.managedProjectIds ?? [])).filter((projectId) => typeof projectId === 'string' && projectId))]
}
export function normalizeBotRecord(input, previous = null) {
  const source = input && typeof input === 'object' ? input : {}
  const name = source.name !== undefined || !previous
    ? normalizeBotName(source.name ?? previous?.name)
    : previous.name
  const createdAt = previous?.createdAt ?? (typeof source.createdAt === 'string' ? source.createdAt : nowIso())
  const id = previous?.id ?? (typeof source.id === 'string' && source.id ? source.id : randomUUID())
  const workspacePath = previous?.workspacePath ?? (source.workspacePath || botWorkspacePath(id))
  const heartbeat = normalizeHeartbeat(source.heartbeat, previous?.heartbeat ?? null)
  const sortOrder = previous?.sortOrder !== undefined
    ? previous.sortOrder
    : (Number.isInteger(source.sortOrder) ? source.sortOrder : null)
  return {
    id,
    name,
    workspacePath,
    memoryFile: memoryFilePath(workspacePath),
    projectId: previous?.projectId ?? (typeof source.projectId === 'string' ? source.projectId : null),
    managedProjectIds: normalizeManagedProjectIds(source, previous),
    sessionId: previous?.sessionId ?? (typeof source.sessionId === 'string' ? source.sessionId : null),
    model: source.model ?? previous?.model ?? null,
    modelRef: source.modelRef ?? previous?.modelRef ?? null,
    thinkingLevel: typeof source.thinkingLevel === 'string'
      ? source.thinkingLevel
      : (previous?.thinkingLevel ?? 'xhigh'),
    accessMode: typeof source.accessMode === 'string' ? source.accessMode : (previous?.accessMode ?? 'full-access'),
    sortOrder,
    createdAt,
    updatedAt: nowIso(),
    heartbeat,
    reflection: normalizeReflection({ ...previous?.reflection, ...source.reflection }),
    mascot: normalizeMascot(source.mascot, previous?.mascot ?? null),
  }
}

export async function listBotRecords() {
  const store = await readStore(BOT_STORE)
  return Object.values(store)
    .filter((bot) => bot && typeof bot === 'object' && typeof bot.id === 'string')
    .map(withReflection)
    // 手动排序优先；没有 sortOrder 的老记录排后面，并按创建时间保持相对顺序。
    .sort((a, b) => {
      const orderA = Number.isInteger(a.sortOrder) ? a.sortOrder : Number.POSITIVE_INFINITY
      const orderB = Number.isInteger(b.sortOrder) ? b.sortOrder : Number.POSITIVE_INFINITY
      if (orderA !== orderB) return orderA - orderB
      return String(a.createdAt).localeCompare(String(b.createdAt))
    })
}

export async function getBotRecord(botId) {
  if (!botId) return null
  const store = await readStore(BOT_STORE)
  return withReflection(store[botId])
}

/**
 * 按会话 id 反查 bot（拿不到就是 null）。
 *
 * 会话侧不存 bot 字段，所以只能扫一遍记录：`sessionId` 是「一个 bot 一条会话」的正主，
 * `heartbeat.lastSessionId` 也认——会话被重建过时，那一条才更有可能是正在用的会话。
 * 调用点：/clear 要在清空后把标题还给 bot 名（见 clearSession）。
 */
export async function findBotBySessionId(sessionId) {
  if (!isBotOwnedSessionId(sessionId)) return null
  const store = await readStore(BOT_STORE)
  const records = Object.values(store).filter((bot) => bot && typeof bot === 'object')
  return withReflection(records.find((bot) => bot.sessionId === sessionId)
    ?? records.find((bot) => bot.heartbeat?.lastSessionId === sessionId))
}

export async function requireBotRecord(botId) {
  const bot = await getBotRecord(botId)
  if (!bot) {
    const error = new Error('Bot not found')
    error.statusCode = 404
    error.errorCode = 'BOT_NOT_FOUND'
    throw error
  }
  return bot
}

export async function saveBotRecord(bot) {
  const record = normalizeBotRecord(bot, bot)
  await atomicUpdate(BOT_STORE, (store) => ({ ...store, [record.id]: record }))
  return record
}

/** 原子化局部更新单条 bot 记录，避免并发读写互相覆盖嵌套字段。 */
export async function patchBotRecord(botId, patchOrUpdater) {
  let updated = null
  let found = false
  await atomicUpdate(BOT_STORE, (store) => {
    const existing = withReflection(store[botId])
    if (!existing) return store
    found = true
    const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(existing) : (patchOrUpdater || {})
    const merged = {
      ...existing,
      ...patch,
      ...(patch?.heartbeat && typeof patch.heartbeat === 'object'
        ? { heartbeat: { ...(existing.heartbeat || {}), ...patch.heartbeat } }
        : {}),
      ...(patch?.mascot && typeof patch.mascot === 'object'
        ? { mascot: { ...(existing.mascot || {}), ...patch.mascot } }
        : {}),
    }
    updated = normalizeBotRecord(merged, existing)
    return { ...store, [botId]: updated }
  })
  if (!found) {
    const error = new Error('Bot not found')
    error.statusCode = 404
    error.errorCode = 'BOT_NOT_FOUND'
    throw error
  }
  return updated
}

export async function recordBotManagedProject(sessionId, projectId) {
  let updated = null
  await atomicUpdate(BOT_STORE, (store) => {
    const entry = Object.entries(store).find(([, value]) => value?.sessionId === sessionId || value?.heartbeat?.lastSessionId === sessionId); if (!entry) return store
    const [botId, rawBot] = entry
    const existing = withReflection(rawBot)
    const managedProjectIds = [...new Set([...(existing.managedProjectIds ?? []), projectId])]
    updated = normalizeBotRecord({ ...existing, managedProjectIds }, existing)
    return { ...store, [botId]: updated }
  })
  return updated
}

export async function removeBotRecord(botId) {
  const existing = await getBotRecord(botId)
  if (!existing) return null
  await atomicUpdate(BOT_STORE, (store) => {
    const next = { ...store }
    delete next[botId]
    return next
  })
  return existing
}

/**
 * 整组重排：orderedIds 里的按给出顺序重编 sortOrder（0,1,2…），没提到的排在后面、
 * 保持原相对顺序。与项目列表的 PUT /api/project/reorder 同一套约定（漏掉的兜底追加）。
 * 入参不合法返回 null（路由层转 400）；不认识的 id 直接忽略。
 */
export async function reorderBotRecords(orderedIds) {
  if (!Array.isArray(orderedIds) || orderedIds.some((id) => typeof id !== 'string' || !id)) return null
  await atomicUpdate(BOT_STORE, (store) => {
    const next = { ...store }
    const seen = new Set()
    let index = 0
    const place = (botId) => {
      const bot = next[botId]
      if (!bot || typeof bot !== 'object' || seen.has(botId)) return
      if (bot.sortOrder !== index) next[botId] = { ...bot, sortOrder: index }
      seen.add(botId)
      index += 1
    }
    for (const botId of orderedIds) place(botId)
    for (const botId of Object.keys(next)) place(botId)
    return next
  })
  return listBotRecords()
}

// ---------------------------------------------------------------------------
// 工作空间（目录 + 记忆文件）
// ---------------------------------------------------------------------------

export async function ensureBotWorkspace(bot, options = {}) {
  const memoryFile = bot.memoryFile || memoryFilePath(bot.workspacePath)
  if (!await workspaceMemoryFileExists(memoryFile)) {
    const template = defaultMemoryTemplate(bot.name, bot.workspacePath, options.goal)
    await writeBotMemory(bot, template, { expectedRevision: null }).catch((error) => {
      if (error?.errorCode !== 'BOT_MEMORY_CONFLICT') throw error
    })
  }
  await fs.mkdir(path.join(bot.workspacePath, BOT_META_DIR), { recursive: true })
  const heartbeatTemplateFile = path.join(bot.workspacePath, BOT_HEARTBEAT_TEMPLATE_FILE)
  try {
    await fs.access(heartbeatTemplateFile)
  } catch {
    await fs.writeFile(heartbeatTemplateFile, defaultHeartbeatTemplate(), 'utf8')
  }
  return memoryFile
}

export async function readBotMemoryVersion(bot) {
  return readWorkspaceMemoryFile(bot.memoryFile || memoryFilePath(bot.workspacePath))
}

export async function readBotMemory(bot) {
  try {
    return (await readBotMemoryVersion(bot)).content
  } catch {
    return ''
  }
}

export async function writeBotMemory(bot, content, options = {}) {
  const file = bot.memoryFile || memoryFilePath(bot.workspacePath)
  return writeWorkspaceMemoryFile(file, String(content ?? ''), options)
}

/** 读取 bot 的心跳操作模板；缺失或空文件时回退默认模板。 */
export async function readBotHeartbeatTemplate(bot) {
  const file = path.join(bot.workspacePath, BOT_HEARTBEAT_TEMPLATE_FILE)
  const fallback = defaultHeartbeatTemplate()
  try {
    const raw = await fs.readFile(file, 'utf8')
    const content = raw.trim() ? raw : fallback
    return { content, file, isDefault: content.trim() === fallback.trim() }
  } catch {
    return { content: fallback, file, isDefault: true }
  }
}

/** 写入 bot 的心跳操作模板。 */
export async function writeBotHeartbeatTemplate(bot, content) {
  const file = path.join(bot.workspacePath, BOT_HEARTBEAT_TEMPLATE_FILE)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const text = String(content ?? '')
  await fs.writeFile(file, text, 'utf8')
  return { file, content: text, isDefault: text.trim() === defaultHeartbeatTemplate().trim() }
}

/** 将 bot 的心跳操作模板重置为默认种子。 */
export async function resetBotHeartbeatTemplate(bot) {
  return writeBotHeartbeatTemplate(bot, defaultHeartbeatTemplate())
}

/**
 * 把 bot 目录注册成一个真实项目。
 *
 * 为什么要注册：createAgent 只认 projectId，项目上下文决定了文件工具的
 * workspaceRoot 和系统提示词里的 workspace 块。注册成项目就能全部复用，
 * 不用给 createAgent 加一条并行的 workspaceRoot 通道（那条路要在 restore 时
 * 也保持一致，容易漏）。
 *
 * 用 kind: 'bot' 标记，前端项目列表据此过滤，避免 bot 目录混进项目切换器。
 * 不改 activeProjectId —— 建一个 bot 不应该把用户当前项目切走。
 */
export async function ensureBotProject({ name, workspacePath }) {
  const resolved = path.resolve(workspacePath)
  const now = nowIso()
  let project = null
  let created = false

  await atomicProjectConfigUpdate((config) => {
    const existing = config.projects.find((item) => item.kind === 'bot'
      && item.path && path.resolve(item.path) === resolved)
    if (existing) {
      project = existing
      existing.name = name
      existing.path = resolved
      return config
    }
    project = {
      id: randomUUID(),
      name,
      path: resolved,
      lastOpenedAt: now,
      sortOrder: config.projects.length,
      skills: [],
      commandDir: '',
      kind: 'bot',
    }
    config.projects.push(project)
    created = true
    return config
  })

  return { project, created }
}

// ---------------------------------------------------------------------------
// 心跳：什么时候值得叫醒它
// ---------------------------------------------------------------------------

export function nextHeartbeatAt(bot, from = Date.now()) {
  const minutes = bot?.heartbeat?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES
  return new Date(from + minutes * 60_000).toISOString()
}

/** 连续失败 3 次起启用指数退避，避免持续报错时机械刷屏。 */
export function nextHeartbeatAfterFailure(bot, consecutiveFailures, from = Date.now()) {
  const base = bot?.heartbeat?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES
  const failures = Number.isInteger(consecutiveFailures) && consecutiveFailures > 0 ? consecutiveFailures : 1
  const multiplier = failures >= 3 ? 2 ** Math.min(failures - 2, 6) : 1
  const minutes = Math.min(MAX_FAILURE_BACKOFF_MINUTES, Math.max(base, base * multiplier))
  return new Date(from + minutes * 60_000).toISOString()
}

const SIGNAL_IGNORED = new Set([BOT_MEMORY_FILE, BOT_META_DIR, '.git'])

async function newestWorkspaceEntry(workspacePath, sinceMs) {
  let newest = 0
  let inspected = 0
  async function walk(dir, depth) {
    if (depth > 2 || inspected > 200) return
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (inspected > 200) return
      inspected += 1
      if (SIGNAL_IGNORED.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
        continue
      }
      try {
        const stat = await fs.stat(full)
        if (stat.mtimeMs > sinceMs && stat.mtimeMs > newest) newest = stat.mtimeMs
      } catch {
        // ignore unreadable entries
      }
    }
  }
  await walk(workspacePath, 0)
  return newest
}

/**
 * 「这一班值不值得叫醒它」。
 *
 * 判据全部是文件事实，不花 token，也不问模型「你觉得有事吗」——
 * 那正是把它变成打卡机的做法。四种情况值得醒：
 *   1. 从没醒过（第一次得认识一下环境）
 *   2. .bot/inbox.md 里有内容（有人/有流程给它留了话）
 *   3. 工作空间里出现了上次醒来之后的新文件
 *   4. 距上次唤醒已达到或超过 180 分钟兜底间隔（stale）
 */
export async function inspectBotWork(bot) {
  const lastWakeMs = bot?.heartbeat?.lastWakeAt ? Date.parse(bot.heartbeat.lastWakeAt) : 0
  if (!lastWakeMs) {
    return { hasWork: true, reason: 'first-wake' }
  }
  try {
    const inbox = await fs.readFile(path.join(bot.workspacePath, BOT_INBOX_FILE), 'utf8')
    if (inbox.trim()) return { hasWork: true, reason: 'inbox' }
  } catch {
    // no inbox file — not a signal
  }
  const newest = await newestWorkspaceEntry(bot.workspacePath, lastWakeMs)
  if (newest > lastWakeMs) return { hasWork: true, reason: 'workspace-changed' }
  if (Date.now() - lastWakeMs >= MAX_IDLE_WAKE_MINUTES * 60_000) {
    return { hasWork: true, reason: 'stale' }
  }
  return { hasWork: false, reason: 'idle' }
}
