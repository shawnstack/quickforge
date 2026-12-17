import { getAppStorage } from '@/storage'

export const WORKBENCH_SCREENSAVER_KEY = 'workbenchScreensaver'

export const SCREENSAVER_IDLE_RANGE = { min: 1, max: 120 } as const
export const SCREENSAVER_PERCENT_RANGE = { min: 0, max: 100 } as const
export const SCREENSAVER_CLOCK_RANGE = { min: 70, max: 150 } as const
export const SCREENSAVER_IDLE_PRESETS = [5, 10, 15, 30, 60] as const

export const SCREENSAVER_ACCENTS = ['#3aa981', '#6cb6ff', '#e8a020', '#e879b9', '#7ee787', '#ff6b57'] as const

export const SCREENSAVER_STYLES = ['workbench', 'screensaver'] as const
export type ScreensaverStyle = (typeof SCREENSAVER_STYLES)[number]

export type WorkbenchScreensaverSettings = {
  enabled: boolean
  idleMinutes: number
  style: ScreensaverStyle
  drift: boolean
  accent: string
  motion: number
  glow: number
  density: number
  clockScale: number
  showSchedule: boolean
  showRunning: boolean
  showToday: boolean
}

export const DEFAULT_WORKBENCH_SCREENSAVER: WorkbenchScreensaverSettings = {
  enabled: true,
  idleMinutes: 10,
  style: 'workbench',
  drift: true,
  accent: SCREENSAVER_ACCENTS[0],
  motion: 55,
  glow: 62,
  density: 55,
  clockScale: 100,
  showSchedule: true,
  showRunning: true,
  showToday: true,
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function pickAccent(value: unknown): string {
  return typeof value === 'string' && SCREENSAVER_ACCENTS.some((accent) => accent.toLowerCase() === value.toLowerCase())
    ? value.toLowerCase()
    : DEFAULT_WORKBENCH_SCREENSAVER.accent
}

function pickStyle(value: unknown): ScreensaverStyle {
  return SCREENSAVER_STYLES.find((style) => style === value) ?? DEFAULT_WORKBENCH_SCREENSAVER.style
}

export function normalizeWorkbenchScreensaver(value: unknown): WorkbenchScreensaverSettings {
  const defaults = DEFAULT_WORKBENCH_SCREENSAVER
  if (typeof value === 'boolean') return { ...defaults, enabled: value }
  if (!value || typeof value !== 'object') return { ...defaults }
  const raw = value as Partial<Record<keyof WorkbenchScreensaverSettings, unknown>>
  return {
    enabled: pickBoolean(raw.enabled, defaults.enabled),
    idleMinutes: clampNumber(raw.idleMinutes, defaults.idleMinutes, SCREENSAVER_IDLE_RANGE.min, SCREENSAVER_IDLE_RANGE.max),
    style: pickStyle(raw.style),
    drift: pickBoolean(raw.drift, defaults.drift),
    accent: pickAccent(raw.accent),
    motion: clampNumber(raw.motion, defaults.motion, SCREENSAVER_PERCENT_RANGE.min, SCREENSAVER_PERCENT_RANGE.max),
    glow: clampNumber(raw.glow, defaults.glow, SCREENSAVER_PERCENT_RANGE.min, SCREENSAVER_PERCENT_RANGE.max),
    density: clampNumber(raw.density, defaults.density, SCREENSAVER_PERCENT_RANGE.min, SCREENSAVER_PERCENT_RANGE.max),
    clockScale: clampNumber(raw.clockScale, defaults.clockScale, SCREENSAVER_CLOCK_RANGE.min, SCREENSAVER_CLOCK_RANGE.max),
    showSchedule: pickBoolean(raw.showSchedule, defaults.showSchedule),
    showRunning: pickBoolean(raw.showRunning, defaults.showRunning),
    showToday: pickBoolean(raw.showToday, defaults.showToday),
  }
}

export function screensaverIdleMs(idleMinutes: number): number {
  return clampNumber(idleMinutes, DEFAULT_WORKBENCH_SCREENSAVER.idleMinutes, SCREENSAVER_IDLE_RANGE.min, SCREENSAVER_IDLE_RANGE.max) * 60_000
}

/** 纯判定：启用、工作台未开、且 idle 达到配置阈值时才触发接管。 */
export function screensaverDue(
  lastActivity: number,
  now: number,
  enabled: boolean,
  workbenchOpen: boolean,
  idleMinutes: number,
): boolean {
  return enabled && !workbenchOpen && now - lastActivity >= screensaverIdleMs(idleMinutes)
}

let cachedWorkbenchScreensaver: WorkbenchScreensaverSettings = { ...DEFAULT_WORKBENCH_SCREENSAVER }
let latestWriteSeq = 0
let latestLoadSeq = 0
let cacheVersion = 0

function writeCache(settings: WorkbenchScreensaverSettings): WorkbenchScreensaverSettings {
  cacheVersion += 1
  cachedWorkbenchScreensaver = settings
  return settings
}

export function getCachedWorkbenchScreensaverSettings(): WorkbenchScreensaverSettings {
  return cachedWorkbenchScreensaver
}

export function getWorkbenchScreensaverWriteSeq(): number {
  return latestWriteSeq
}

/** 立即记录本地编辑并推进写代次，避免防抖窗口内晚到的 load 覆写正在编辑的新值。 */
export function applyWorkbenchScreensaverSettings(value: unknown): WorkbenchScreensaverSettings {
  latestWriteSeq += 1
  return writeCache(normalizeWorkbenchScreensaver(value))
}

export async function loadWorkbenchScreensaverSettings(): Promise<WorkbenchScreensaverSettings> {
  const loadSeq = ++latestLoadSeq
  const writeSeqAtStart = latestWriteSeq
  const versionAtStart = cacheVersion
  const normalized = normalizeWorkbenchScreensaver(
    await getAppStorage().settings.get<unknown>(WORKBENCH_SCREENSAVER_KEY),
  )
  if (loadSeq !== latestLoadSeq || writeSeqAtStart !== latestWriteSeq || versionAtStart !== cacheVersion) {
    return cachedWorkbenchScreensaver
  }
  return writeCache(normalized)
}

export async function saveWorkbenchScreensaverSettings(
  settings: WorkbenchScreensaverSettings,
): Promise<WorkbenchScreensaverSettings> {
  const writeSeq = ++latestWriteSeq
  const normalized = normalizeWorkbenchScreensaver(settings)
  writeCache(normalized)
  await getAppStorage().settings.set(WORKBENCH_SCREENSAVER_KEY, normalized)
  if (writeSeq !== latestWriteSeq) {
    return cachedWorkbenchScreensaver
  }
  return normalized
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1))
}

/** 随机只动屏保的外观，不碰开关、等待时长与选的是哪种画面——用户刚设好的等待时间不该被骰子改掉。 */
export function randomizeScreensaverAppearance(settings: WorkbenchScreensaverSettings): WorkbenchScreensaverSettings {
  const others = SCREENSAVER_ACCENTS.filter((accent) => accent !== settings.accent)
  return normalizeWorkbenchScreensaver({
    ...settings,
    accent: others[randomInt(0, others.length - 1)],
    motion: randomInt(25, 90),
    glow: randomInt(30, 95),
    density: randomInt(20, 90),
    clockScale: randomInt(SCREENSAVER_CLOCK_RANGE.min, SCREENSAVER_CLOCK_RANGE.max),
    drift: Math.random() < 0.75,
  })
}
