import { getAppStorage } from '@/storage'

/**
 * 空闲接管屏幕的配置。两种画面共存，由 style 决定无操作到点后接管全屏的是哪一种：
 * - workbench：工作台以夜间待机形态接管（默认）；
 * - screensaver：经典的翻页钟屏保画面。
 *
 * 存储键沿用最初的屏保开关：最早的旧值是 boolean，normalize 会把它读成 enabled。
 * 外观参数（主色 / 动效 / 光晕 / 星尘 / 时钟尺寸 / 信息卡开关）只对屏保画面有意义，
 * 但无论选了哪种画面都保留——切过去就要能用，不该因为当前选的是工作台而被清掉。
 */
export const WORKBENCH_SCREENSAVER_KEY = 'workbenchScreensaver'

export const SCREENSAVER_IDLE_RANGE = { min: 1, max: 120 } as const
export const SCREENSAVER_PERCENT_RANGE = { min: 0, max: 100 } as const
export const SCREENSAVER_CLOCK_RANGE = { min: 70, max: 150 } as const
export const SCREENSAVER_IDLE_PRESETS = [5, 10, 15, 30, 60] as const

/** 屏保主色候选：默认沿用工作台的苔绿。 */
export const SCREENSAVER_ACCENTS = ['#3aa981', '#6cb6ff', '#e8a020', '#e879b9', '#7ee787', '#ff6b57'] as const

/** 到点后接管全屏的画面。 */
export const SCREENSAVER_STYLES = ['workbench', 'screensaver'] as const
export type ScreensaverStyle = (typeof SCREENSAVER_STYLES)[number]

export type WorkbenchScreensaverSettings = {
  enabled: boolean
  idleMinutes: number
  /** 到点后显示哪种画面。 */
  style: ScreensaverStyle
  /** 防烧屏漂移：待机时机身（屏保则是整个舞台）缓慢游走，避免同一像素长时间显示同一画面。 */
  drift: boolean
  /** 以下仅屏保画面使用。 */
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

export async function loadWorkbenchScreensaverSettings(): Promise<WorkbenchScreensaverSettings> {
  return normalizeWorkbenchScreensaver(await getAppStorage().settings.get<unknown>(WORKBENCH_SCREENSAVER_KEY))
}

export async function saveWorkbenchScreensaverSettings(settings: WorkbenchScreensaverSettings): Promise<void> {
  await getAppStorage().settings.set(WORKBENCH_SCREENSAVER_KEY, normalizeWorkbenchScreensaver(settings))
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
