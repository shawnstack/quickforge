// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 工作台 v9「调度台」：入口契约 + 待机三态 + 队列的诚实边界 + 经典屏保共存 + 报警判定。
 *
 * - 入口 / Esc 优先级 / 文案这类「源码契约」沿用读源码断言（与 form-labels.test.ts 同一套路）；
 * - 「空闲到点后显示的就是工作台」是行为主体，必须真渲染来验：待机与预览只改显示
 *   （漂移标记、退出提示、隐藏的操作），不换底色、没有材质；
 * - v9 新增的派生值各有诚实边界：进度环取不到上次唤醒就不画、时间轴只画 6 小时内的、
 *   「此刻」排除 bot / 任务自己的会话；
 * - 队列「暂停 / 完成的任务不进待运行」用真实数据验。
 *
 * harness 照抄 workbench-focus-trap.test.ts：createRoot + IS_REACT_ACT_ENVIRONMENT + offsetParent
 * 属性替身（jsdom 不布局，不打替身钩子会把所有控件判成不可见）。Portal 不 mock，验的就是它。
 */

// jsdom 环境里全局 URL 是 jsdom 自己的实现，Node 的 fs 不认 `new URL(..., import.meta.url)`，这里按路径拼。
const read = (relative: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', relative), 'utf8')
const analogSource = read('src/components/workbench/WorkbenchAnalog.tsx')
const analogCss = read('src/components/workbench/workbench-analog.css')
const i18nSource = read('src/lib/i18n.ts')
const headerSource = read('src/components/app/ConversationHeader.tsx')
const headerNavSource = read('src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx')

const dataMocks = vi.hoisted(() => ({
  fetchBots: vi.fn(),
  fetchScheduledTasks: vi.fn(async () => []),
  fetchTodayStats: vi.fn(async () => ({ sessions: 0, tokens: 0, taskRuns: 0, taskSuccess: 0 })),
  fetchTodayCompletions: vi.fn(async () => []),
  fetchOverallRunStats: vi.fn(async () => null),
  fetchRecentSessions: vi.fn(async () => []),
  fetchWorkbenchProjects: vi.fn(async () => []),
  toggleWorkbenchSessionPin: vi.fn(async () => Date.now()),
  openWorkbenchProjectFolder: vi.fn(async () => {}),
}))

const uiStub = vi.hoisted(() => ({
  state: {
    requestOpenSession: vi.fn(),
    requestWorkbenchNewChat: vi.fn(),
    requestWorkbenchNewBot: vi.fn(),
    setSettingsInitialTab: vi.fn(),
    setSettingsDialogOpen: vi.fn(),
    workbenchOpen: true,
    workbenchScreensaverMode: 'off' as 'off' | 'idle' | 'preview' | 'screensaver',
    workbenchScreensaver: { enabled: true, idleMinutes: 10, drift: true, style: 'workbench' as 'workbench' | 'screensaver' },
  },
}))

const projectStub = vi.hoisted(() => ({
  state: {
    setProjectPickerOpen: vi.fn(),
  },
}))

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/i18n')>(),
  // 带参数时把参数拼进去：待机提示里的「无操作 N 分钟触发」要能验到当前时长。
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  getDateLocale: () => 'zh-CN',
}))
vi.mock('@/stores/ui-store', () => ({ useUIStore: (selector: (state: typeof uiStub.state) => unknown) => selector(uiStub.state) }))
vi.mock('@/stores/project-store', () => ({ useProjectStore: (selector: (state: typeof projectStub.state) => unknown) => selector(projectStub.state) }))
vi.mock('@/components/bots/bots-data', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/components/bots/bots-data')>(),
  fetchBots: dataMocks.fetchBots,
}))
vi.mock('@/components/scheduled-tasks/scheduled-tasks-data', () => ({ fetchScheduledTasks: dataMocks.fetchScheduledTasks }))
vi.mock('@/lib/workbench-today-stats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/workbench-today-stats')>(),
  fetchTodayStats: dataMocks.fetchTodayStats,
}))
vi.mock('@/components/workbench/workbench-analog-data', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/components/workbench/workbench-analog-data')>(),
  fetchTodayCompletions: dataMocks.fetchTodayCompletions,
  fetchOverallRunStats: dataMocks.fetchOverallRunStats,
  fetchRecentSessions: dataMocks.fetchRecentSessions,
  fetchWorkbenchProjects: dataMocks.fetchWorkbenchProjects,
  toggleWorkbenchSessionPin: dataMocks.toggleWorkbenchSessionPin,
  openWorkbenchProjectFolder: dataMocks.openWorkbenchProjectFolder,
}))

import type { BotSummary } from '../../src/components/bots/bots-data'
import type { ScheduledTask } from '../../src/components/scheduled-tasks/scheduled-tasks-types'
import type { WorkbenchProject, WorkbenchSession } from '../../src/components/workbench/workbench-analog-data'
import { WorkbenchAnalog, WorkbenchPortal } from '../../src/components/workbench/WorkbenchAnalog'
import { DIALOG_FOCUSABLE_SELECTOR } from '../../src/hooks/useDialogFocusTrap'

const BASE = new Date(2026, 10, 23, 9, 0, 0).getTime()
const iso = (ms: number) => new Date(ms).toISOString()

function makeBot(name: string, nextRunAt: number): BotSummary {
  return {
    id: `bot-${name}`,
    name,
    workspacePath: 'D:/workspace',
    memoryFile: 'MEMORY.md',
    projectId: 'quickforge',
    sessionId: `sess-${name}`,
    thinkingLevel: 'medium',
    accessMode: 'default',
    heartbeat: {
      enabled: true,
      alwaysWake: false,
      intervalMinutes: 60,
      nextRunAt: iso(nextRunAt),
      lastWakeAt: null,
      lastSessionId: null,
      lastIdleReason: null,
      lastError: null,
    },
    mascot: { body: 'mint', eye: 'dot', animated: false, showOnComposer: false },
    createdAt: iso(BASE),
    updatedAt: iso(BASE),
  }
}

function makeTask(title: string, status: string, nextRunAt: number): ScheduledTask {
  return {
    id: `task-${title}`,
    title,
    instruction: '',
    scheduleType: 'interval',
    scheduleRule: 'every 1h',
    status,
    nextRunAt: iso(nextRunAt),
    createdAt: iso(BASE),
    runs: [],
  } as unknown as ScheduledTask
}

function makeSession(over: Partial<WorkbenchSession> & { id: string; title: string }): WorkbenchSession {
  return {
    preview: `${over.title} preview`,
    projectId: null,
    lastModified: BASE - 60_000,
    pinnedAt: null,
    messageCount: 4,
    thinkingLevel: 'medium',
    inputTokens: 300,
    outputTokens: 200,
    totalTokens: 500,
    taskStatus: 'idle',
    taskFinishedAt: BASE - 60_000,
    ...over,
  }
}

function makeProject(over: Partial<WorkbenchProject> & { id: string; name: string }): WorkbenchProject {
  return {
    path: `D:/${over.id}`,
    lastOpenedAt: BASE - 10_000,
    ...over,
  }
}

const realOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')

function must<T extends Element>(el: T | null | undefined): T {
  if (!el) throw new Error('element not found')
  return el
}

/** 真等一小段：0ms 的 kickoff 与 ~16ms 的 rAF 落点都会在窗口内落地。 */
async function flush(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

let container: HTMLDivElement
let outside: HTMLButtonElement
let root: Root
let unmounted = false
let agentsResponse: unknown = { sessions: [] }

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.ownerDocument?.body ?? null
    },
  })
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })))
  agentsResponse = { sessions: [] }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(agentsResponse), { status: 200 })))
  dataMocks.fetchBots.mockReset()
  dataMocks.fetchBots.mockResolvedValue([])
  dataMocks.fetchScheduledTasks.mockReset()
  dataMocks.fetchScheduledTasks.mockResolvedValue([])
  dataMocks.fetchTodayStats.mockReset()
  dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 0, tokens: 0, taskRuns: 0, taskSuccess: 0 })
  dataMocks.fetchTodayCompletions.mockReset()
  dataMocks.fetchTodayCompletions.mockResolvedValue([])
  dataMocks.fetchOverallRunStats.mockReset()
  dataMocks.fetchOverallRunStats.mockResolvedValue(null)
  dataMocks.fetchRecentSessions.mockReset()
  dataMocks.fetchRecentSessions.mockResolvedValue([])
  dataMocks.fetchWorkbenchProjects.mockReset()
  dataMocks.fetchWorkbenchProjects.mockResolvedValue([])
  dataMocks.toggleWorkbenchSessionPin.mockReset()
  dataMocks.toggleWorkbenchSessionPin.mockResolvedValue(BASE)
  dataMocks.openWorkbenchProjectFolder.mockReset()
  dataMocks.openWorkbenchProjectFolder.mockResolvedValue(undefined)
  uiStub.state.requestOpenSession.mockReset()
  uiStub.state.requestWorkbenchNewChat.mockReset()
  uiStub.state.requestWorkbenchNewBot.mockReset()
  uiStub.state.setSettingsInitialTab.mockReset()
  uiStub.state.setSettingsDialogOpen.mockReset()
  projectStub.state.setProjectPickerOpen.mockReset()
  localStorage.clear()
  uiStub.state.workbenchScreensaverMode = 'off'
  uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 10, drift: true, style: 'workbench' }
  uiStub.state.workbenchOpen = true
  container = document.createElement('div')
  document.body.appendChild(container)
  outside = document.createElement('button')
  outside.type = 'button'
  document.body.appendChild(outside)
  root = createRoot(container)
  unmounted = false
})

afterEach(() => {
  if (!unmounted) act(() => root.unmount())
  container.remove()
  outside.remove()
  vi.unstubAllGlobals()
  if (realOffsetParent) {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', realOffsetParent)
  } else {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetParent
  }
})

/** 挂载并等首轮取数落地（kickoff 是 0ms timeout，数据 mock 全部立刻 resolve）。 */
async function mountLoaded(element: ReactElement): Promise<void> {
  act(() => {
    root.render(element)
  })
  await flush(15)
}

function unmountNow() {
  act(() => root.unmount())
  unmounted = true
}

function analogRoot(): HTMLElement {
  return must(document.querySelector('.qf-wb9'))
}

function standbyHint(): string | null {
  return document.querySelector('.qf-wb9__standby-hint')?.textContent ?? null
}

function focusablesOf(scope: ParentNode): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR))
}

/** 右栏里标题为某文案键的那张卡片（标题在用例里是 mock 的键名）。 */
function cardTitled(key: string): HTMLElement {
  const heading = Array.from(document.querySelectorAll('.qf-wb9__card__head h2')).find((h) => h.textContent === key)
  return must(heading?.closest<HTMLElement>('.qf-wb9__card'))
}

describe('工作台入口与文案契约', () => {
  it('入口不单独占 icon：顶栏无 TowerControl，左上角 QuickForge logo 点击开工作台', () => {
    expect(headerSource).not.toContain('TowerControl')
    expect(headerSource).toContain('<WorkbenchPortal open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />')
    expect(headerSource).toContain("import { WorkbenchPortal } from '@/components/workbench/WorkbenchAnalog'")
    expect(headerNavSource).toContain('onClick={() => setWorkbenchOpen(true)}')
    expect(headerNavSource).toContain("aria-label={t('workbenchTitle')}")
  })

  it('Portal 只有一种工作台：旧看板 v8 没有被带回来', () => {
    expect(analogSource).not.toContain("from './Workbench'")
  })

  it('Esc 先清搜索、再关抽屉、最后关工作台；抽屉动作全部落真端点', () => {
    expect(analogSource).toContain("if (query) { setQuery(''); return }")
    expect(analogSource).toContain('if (drawer) setDrawer(null)')
    expect(analogSource).toContain('ensureBotSessionOpen(bot.id)')
    expect(analogSource).toContain('requestOpenSession(sessionId, { skipMetadataPrecheck: true })')
    expect(analogSource).toContain('patchBot(bot.id, { heartbeat })')
    expect(analogSource).toContain('wakeBot(botId)')
    expect(analogSource).toContain('feedBot(bot.id, text)')
    expect(analogSource).toContain('fetchBotMemory(target.id)')
  })

  it('诚实边界常量：到点未醒有宽限期，最近完成有上限，时间轴固定 6 小时', () => {
    expect(analogSource).toContain('const MISSED_GRACE_MS = 90_000')
    expect(analogSource).toContain('const ARRIVAL_CAP = 8')
    expect(analogSource).toContain('const TIMELINE_SPAN_MS = 6 * 3_600_000')
    expect(analogSource).toContain('if (!Number.isFinite(prev) || prev >= nextAt) return null')
  })

  it('没有材质：跟随全局主题，不读不写材质偏好，也没有切换按钮', () => {
    expect(analogSource).not.toContain('qf-workbench-analog-material')
    expect(analogSource).not.toContain('data-material')
    expect(analogCss).not.toContain('data-material')
    expect(i18nSource).not.toContain('wbaMaterialDay:')
    expect(i18nSource).not.toContain('wbaMaterialNight:')
  })

  it('文案不用港口/机场隐喻；工作台在用的键 en/zh 双份齐全', () => {
    for (const word of ['出港', '进港', '舰队', '塔台']) {
      expect(i18nSource).not.toContain(word)
    }
    expect(i18nSource).toContain("wbDepartures: '待运行'")
    expect(i18nSource).toContain("wbArrivals: '最近完成'")
    expect(i18nSource).toContain("wbFleet: '全部 bot'")
    for (const key of [
      'workbenchTitle', 'workbenchClose', 'workbenchNoBots', 'wbDepartures', 'wbDeparturesSub', 'wbArrivals', 'wbFleet', 'wbNow',
      'wbNotamMissed', 'wbAlwaysWake', 'wbToastFed', 'wbaRateAll', 'wbaRateAllHint', 'wbaArrivalsEmpty', 'wbSinceObserved',
      'wbKindHeartbeat', 'wbKindTask', 'wbKindSession', 'wbCountUnits', 'wbRunningCount', 'wbUntilWake', 'wbOverdueBy', 'wbNowAt',
      'wbNewChat', 'wbSelectProject', 'wbRecentWork', 'wbRecentWorkSub', 'wbViewSchedule', 'wbViewSessions',
      'wbResumeLast', 'wbInProgress', 'wbContinueChat', 'wbLastActive', 'wbReadyTitle', 'wbReadyDesc', 'wbReadyEyebrow',
      'wbTodayRhythm', 'wbTodayRhythmCount', 'wbFilterPinned', 'wbFilterToday', 'wbFilterRunning', 'wbSearchSessions',
      'wbColSession', 'wbColUsage', 'wbStatusDone', 'wbStatusInterrupted', 'wbPinnedTag', 'wbGlobalChat', 'wbMessagesCount',
      'wbSessionSummary', 'wbSessionSummaryEmpty', 'wbSessionProject', 'wbSessionThinking', 'wbSessionMessages',
      'wbSessionTokens', 'wbSessionTokenSplit', 'wbPinSession', 'wbUnpinSession', 'wbToastPinned', 'wbToastUnpinned',
      'wbActiveProjects', 'wbProjectsCount', 'wbProjectSessions', 'wbFilterProject', 'wbClearProjectFilter',
      'wbTodayActiveProjects', 'wbTodaySessionsHint', 'wbProjectNewChat', 'wbAutoNudgeTitle', 'wbAutoNudgeDesc',
      'wbAutoNudgeTasks', 'wbAutoNudgeBot', 'wbSessionErrorNotice',
    ]) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
  })

  it('样式只取主题 token：面板底是侧栏 / 卡片色，线条是同一根配方，没有写死的装饰色', () => {
    expect(analogCss).toContain('--panel:var(--sidebar);')
    expect(analogCss).toContain('--panel:var(--card);')
    expect(analogCss).toContain('--line:color-mix(in oklab,var(--border) 60%,transparent);')
    expect(analogCss).toContain('background:var(--background);color:var(--foreground);')
    expect(analogCss).toContain('linear-gradient(90deg,transparent,var(--success),transparent)')
    expect(analogCss).not.toContain('#ffb454')
    expect(analogCss).not.toContain('#ffc879')
  })

  it('待机样式：idle 隐藏指针、内容漂移不占 transform、关根滚动、减弱动效下不漂移', () => {
    expect(analogCss).toContain(".qf-wb9[data-mode='idle'],.qf-wb9[data-mode='idle'] *{cursor:none}")
    expect(analogCss).toContain(".qf-wb9[data-mode][data-drift='on'] .qf-wb9__body{")
    expect(analogCss).toContain('@keyframes qf-wb9-drift')
    expect(analogCss).toContain('.qf-wb9[data-mode]{overflow:hidden}')
    expect(analogCss).toContain('.qf-wb9[data-mode] .qf-wb9__body{animation:none;translate:none}')
    expect(analogCss).not.toMatch(/\.qf-wb9\[data-mode[^\]]*\]\{[^}]*background/)
    expect(analogCss).toContain('.qf-wb9[data-mode] .qf-wb9__top__right,.qf-wb9[data-mode] .qf-wb9__filterbar,.qf-wb9[data-mode] .qf-wb9__next__acts,.qf-wb9[data-mode] .qf-wb9__notice__acts{visibility:hidden}')
    expect(analogCss).toContain('@keyframes qf-wb9-breathe')
  })
})

describe('工作台待机三态：渲染的都是同一张调度台，只改显示', () => {
  it('手动打开：没有待机标记也没有退出提示，顶栏与筛选可操作', async () => {
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const dialog = analogRoot()
    expect(dialog.getAttribute('data-mode')).toBe(null)
    expect(dialog.getAttribute('data-drift')).toBe(null)
    expect(standbyHint()).toBe(null)
    expect(dialog.querySelector('.qf-wb9__flapclock')).not.toBeNull()
    expect(dialog.querySelector('.qf-wb9__runway')).not.toBeNull()
  })

  it('idle 待机：漂移标记、退出提示带着当前时长；操作区只是不可见而不是被卸载', async () => {
    dataMocks.fetchBots.mockResolvedValue([makeBot('STANDBY-BOT', BASE + 30 * 60_000)])
    await mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))

    const dialog = analogRoot()
    expect(dialog.getAttribute('data-mode')).toBe('idle')
    expect(dialog.getAttribute('data-drift')).toBe('on')
    expect(standbyHint()).toContain('ssExitHint')
    expect(standbyHint()).toContain('"minutes":10')
    expect(dialog.querySelector('.qf-wb9__next')).not.toBeNull()
    expect(dialog.querySelector('.qf-wb9__timeline')).not.toBeNull()
    expect(dialog.querySelectorAll('.qf-wb9__row').length).toBeGreaterThan(0)
    expect(dialog.querySelectorAll('.qf-wb9__side .qf-wb9__card').length).toBe(4)
  })

  it('预览：同样带漂移标记，提示换成预览的退出方式', async () => {
    await mountLoaded(createElement(WorkbenchAnalog, { mode: 'preview', onClose: () => {} }))

    const dialog = analogRoot()
    expect(dialog.getAttribute('data-mode')).toBe('preview')
    expect(dialog.getAttribute('data-drift')).toBe('on')
    expect(standbyHint()).toContain('ssPreviewExitHint')
    expect(standbyHint()).not.toContain('ssExitHint')
  })

  it('关掉防烧屏漂移：待机不再带漂移标记', async () => {
    uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 10, drift: false, style: 'workbench' }
    await mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))

    expect(analogRoot().getAttribute('data-mode')).toBe('idle')
    expect(analogRoot().getAttribute('data-drift')).toBe(null)
  })

  it('提示里的时长跟着设置走', async () => {
    uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 25, drift: true, style: 'workbench' }
    await mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))

    expect(standbyHint()).toContain('"minutes":25')
  })

  it('待机退出（卸载）后焦点回到进入前的元素', async () => {
    act(() => outside.focus())
    await mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))
    const first = focusablesOf(analogRoot())[0]
    act(() => first.focus())
    expect(document.activeElement).toBe(first)

    unmountNow()
    await flush(10)
    expect(document.activeElement).toBe(outside)
  })
})

describe('工作台 Portal：把 store 里的形态透传给工作台', () => {
  it.each([
    ['idle', 'idle'],
    ['preview', 'preview'],
    ['off', null],
  ] as const)('形态 %s → data-mode=%s', async (mode, expected) => {
    uiStub.state.workbenchScreensaverMode = mode
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const dialog = must(document.body.querySelector('.qf-wb9'))
    expect(dialog.getAttribute('data-mode')).toBe(expected)
    expect(standbyHint() === null).toBe(expected === null)
  })

  it('没打开时不渲染任何东西', async () => {
    await mountLoaded(createElement(WorkbenchPortal, { open: false, onClose: () => {} }))
    expect(document.querySelector('.qf-wb9')).toBe(null)
  })
})

/**
 * 到点显示哪种画面由「待机画面」设置决定，两种画面共存（2026-11-26 改回了 11-23「工作台替代屏保」的取舍）。
 * 这是行为主体，必须真渲染来验：把 Portal 的分叉换回「永远渲染工作台」时，下面四条必须变红。
 */
/** 完整的屏保设置：卡片开关缺一个，屏保画面就会整块不渲染——stub 别手写半截对象。 */
function screensaverSettings(patch: Partial<{ accent: string; showSchedule: boolean; showRunning: boolean; showToday: boolean }> = {}) {
  return {
    enabled: true, idleMinutes: 10, drift: true, style: 'screensaver' as const,
    accent: '#3aa981', motion: 55, glow: 62, density: 55, clockScale: 100,
    showSchedule: true, showRunning: true, showToday: true,
    ...patch,
  }
}

describe('Portal 按待机画面分叉：工作台待机与经典屏保共存', () => {
  const screensaverRoot = (): HTMLElement | null => document.querySelector('.qf-ss.qf-ss--full')

  it('选了屏保：到点接管的是屏保画面，不是工作台', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = must(screensaverRoot())
    expect(rootEl.className).toContain('qf-ss--full')
    expect(rootEl.className).not.toContain('qf-ss--preview')
    expect(document.querySelector('.qf-wb9')).toBe(null)
  })

  it('选了屏保：全屏预览预览的也是屏保画面', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'preview'
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = must(screensaverRoot())
    expect(rootEl.className).toContain('qf-ss--preview')
    expect(document.querySelector('.qf-wb9')).toBe(null)
  })

  it('选了工作台（默认）：到点与预览都还是工作台，屏保画面不出现', async () => {
    uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 10, drift: true, style: 'workbench' }
    uiStub.state.workbenchScreensaverMode = 'idle'
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))
    expect(document.querySelector('.qf-wb9')).not.toBeNull()
    expect(screensaverRoot()).toBe(null)

    unmountNow()
    root = createRoot(container)
    unmounted = false
    uiStub.state.workbenchScreensaverMode = 'preview'
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))
    expect(must(document.querySelector('.qf-wb9')).getAttribute('data-mode')).toBe('preview')
    expect(screensaverRoot()).toBe(null)
  })

  it('屏保画面吃的是真实数据：bot 心跳与定时任务进「下一步」，在跑的进「在跑」卡', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    const runningBot = makeBot('RUNNING-BOT', BASE + 2 * 3_600_000)
    runningBot.busy = true
    dataMocks.fetchBots.mockResolvedValue([makeBot('NEXT-BOT', BASE + 30 * 60_000), runningBot])
    dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('ACTIVE-TASK', 'enabled', BASE + 3_600_000)])
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const cards = Array.from(document.querySelectorAll('.qf-ss__card'))
    const nextCard = must(cards.find((card) => card.getAttribute('aria-label') === 'ssNextUp'))
    expect(nextCard.textContent).toContain('NEXT-BOT')
    const runningCard = must(cards.find((card) => card.getAttribute('aria-label') === 'wbNow'))
    expect(runningCard.textContent).toContain('RUNNING-BOT')
  })

  it('屏保画面的外观跟设置走：主色写进 CSS 变量、关掉的卡片不渲染', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings({
      accent: '#e8a020', showSchedule: false, showRunning: true, showToday: false,
    })
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    await mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = must(screensaverRoot())
    expect(rootEl.style.getPropertyValue('--qf-ss-accent')).toBe('#e8a020')
    const labels = Array.from(document.querySelectorAll('.qf-ss__card')).map((card) => card.getAttribute('aria-label'))
    expect(labels).toEqual(['wbNow'])
  })
})

describe('待运行队列：只列真实 nextRunAt，暂停 / 完成的任务不进', () => {
  it('bot 心跳与定时任务合并按时间排序；暂停与已完成的任务被挡在外面', async () => {
    dataMocks.fetchBots.mockResolvedValue([makeBot('LATE-BOT', BASE + 2 * 3_600_000)])
    dataMocks.fetchScheduledTasks.mockResolvedValue([
      makeTask('PAUSED-TASK', 'paused', BASE + 30 * 60_000),
      makeTask('DONE-TASK', 'completed', BASE + 5 * 60_000),
      makeTask('ACTIVE-TASK', 'enabled', BASE + 3_600_000),
      makeTask('RUNNING-TASK', 'running', BASE + 40 * 60_000),
    ])
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const rows = Array.from(document.querySelectorAll('button.qf-wb9__row')).map((row) => row.textContent ?? '')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('RUNNING-TASK')
    expect(rows[1]).toContain('ACTIVE-TASK')
    expect(rows[2]).toContain('LATE-BOT')

    const next = must(document.querySelector('button.qf-wb9__row.qf-wb9__row--next'))
    expect(next.textContent).toContain('RUNNING-TASK')
    expect(document.body.textContent).not.toContain('PAUSED-TASK')
    expect(document.body.textContent).not.toContain('DONE-TASK')
  })
})

describe('v9 派生值的诚实边界', () => {
  it('「下一件」是队列里最早的一件，倒计时与它是同一件', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('LATE-BOT', BASE + 2 * 3_600_000)])
      dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('SOON-TASK', 'enabled', BASE + 18 * 60_000 + 42_000)])
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.textContent).toContain('SOON-TASK')
      expect(next.textContent).toContain('00:18:42')
      expect(next.textContent).toContain('wbUntilWake')
    } finally {
      vi.useRealTimers()
    }
  })

  it('有 bot 但没有排期时默认进最近工作，手动切回调度队列后「下一件」是空态：名字占位、倒计时占位、没有进度环，操作不可点', async () => {
    const idleBot = makeBot('IDLE-BOT', BASE + 3_600_000)
    idleBot.heartbeat!.enabled = false
    idleBot.heartbeat!.nextRunAt = null
    dataMocks.fetchBots.mockResolvedValue([idleBot])
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    const scheduleBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.qf-wb9__mode-switch button'))
      .find((b) => b.textContent?.includes('wbViewSchedule'))
    act(() => { must(scheduleBtn).click() })

    const next = must(document.querySelector('.qf-wb9__next'))
    expect(next.textContent).toContain('wbNoFlights')
    expect(next.textContent).toContain('--:--:--')
    expect(next.querySelector('svg')).toBe(null)
    expect(next.textContent).toContain('—')
    const buttons = Array.from(next.querySelectorAll<HTMLButtonElement>('button'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0].disabled).toBe(true)
  })

  it('进度环：上次唤醒缺失就不画；有上次唤醒时按周期比例画', async () => {
    const noHistory = makeBot('NOHISTORY-BOT', BASE + 3_600_000)
    dataMocks.fetchBots.mockResolvedValue([noHistory])
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(must(document.querySelector('.qf-wb9__next')).querySelector('svg')).toBe(null)
    unmountNow()

    root = createRoot(container)
    unmounted = false
    vi.useFakeTimers({ toFake: ['Date'], now: BASE + 30 * 60_000 })
    try {
      const withHistory = makeBot('HISTORY-BOT', BASE + 2 * 3_600_000)
      withHistory.heartbeat!.lastWakeAt = iso(BASE)
      dataMocks.fetchBots.mockResolvedValue([withHistory])
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.textContent).toContain('25%')
      const arc = must(next.querySelector<SVGCircleElement>('.qf-wb9__ring-arc'))
      const offset = Number(arc.getAttribute('stroke-dashoffset'))
      const circumference = Number(arc.getAttribute('stroke-dasharray'))
      expect(circumference).toBeGreaterThan(200)
      expect(offset / circumference).toBeCloseTo(0.75, 2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('进度环兜底：上次唤醒不早于下次唤醒（周期不成立）时同样不画', async () => {
    const odd = makeBot('ODD-BOT', BASE + 3_600_000)
    odd.heartbeat!.lastWakeAt = iso(BASE + 3_600_000)
    dataMocks.fetchBots.mockResolvedValue([odd])
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(must(document.querySelector('.qf-wb9__next')).querySelector('svg')).toBe(null)
  })

  it('到点未唤醒：「下一件」标成已到点，倒计时带 + 号', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE + 5 * 60_000 })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('LATE-BOT', BASE)])
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.className).toContain('qf-wb9__next--overdue')
      expect(next.textContent).toContain('+00:05:00')
      expect(next.textContent).toContain('wbOverdueBy')
      expect(next.textContent).not.toContain('wbUntilWake')
    } finally {
      vi.useRealTimers()
    }
  })

  it('时间轴只画 6 小时内的：7 小时后的那件在列表里但不在轴上；整点刻度按真实时刻', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('SOON-BOT', BASE + 30 * 60_000), makeBot('FAR-BOT', BASE + 7 * 3_600_000)])
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const dots = Array.from(document.querySelectorAll('.qf-wb9__timeline__dot'))
      expect(dots).toHaveLength(1)
      expect(parseFloat(dots[0].style.left)).toBeCloseTo((30 / 360) * 100, 6)
      expect(document.querySelectorAll('button.qf-wb9__row')).toHaveLength(2)

      const tickLabels = Array.from(document.querySelectorAll('.qf-wb9__timeline__tick span')).map((el) => el.textContent)
      expect(tickLabels).toEqual(['10:00', '11:00', '12:00', '13:00', '14:00', '15:00'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('时间轴上的点标出下一件与运行中', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      const running = makeBot('RUNNING-BOT', BASE + 20 * 60_000)
      running.busy = true
      dataMocks.fetchBots.mockResolvedValue([makeBot('NEXT-BOT', BASE + 10 * 60_000), running])
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const dots = Array.from(document.querySelectorAll('.qf-wb9__timeline__dot'))
      expect(dots.map((d) => d.className)).toEqual([
        'qf-wb9__timeline__dot qf-wb9__timeline__dot--next',
        'qf-wb9__timeline__dot qf-wb9__timeline__dot--running',
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('「此刻」：在跑的 bot、运行中的任务、运行中的普通会话都列出来，bot / 任务自己的会话不重复列', async () => {
    const runningBot = makeBot('RUNNING-BOT', BASE + 3_600_000)
    runningBot.busy = true
    dataMocks.fetchBots.mockResolvedValue([runningBot])
    dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('RUNNING-TASK', 'running', BASE + 3_600_000)])
    agentsResponse = {
      sessions: [
        { sessionId: 'sess-RUNNING-BOT', status: 'running', title: 'bot 自己的会话' },
        { sessionId: 'sess-user-1', status: 'running', title: '修登录态' },
        { sessionId: 'sess-user-2', status: 'idle', title: '已结束的会话' },
      ],
    }
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const now = cardTitled('wbNow')
    const rows = Array.from(now.querySelectorAll('.qf-wb9__itemrow')).map((row) => row.textContent ?? '')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('RUNNING-BOT')
    expect(rows[1]).toContain('RUNNING-TASK')
    expect(rows[2]).toContain('修登录态')
    expect(now.textContent).toContain('wbRunningCount {"count":3}')
    expect(now.textContent).not.toContain('bot 自己的会话')
    expect(now.textContent).not.toContain('已结束的会话')
  })

  it('没有在跑的：「此刻」是空态文案', async () => {
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const now = cardTitled('wbNow')
    expect(now.textContent).toContain('wbNowEmpty')
    expect(now.textContent).toContain('wbRunningCount {"count":0}')
  })

  it('运行中的行：状态是流光文字，时间列不显示唤醒时刻，右侧是已跑时长', async () => {
    const running = makeBot('RUNNING-BOT', BASE + 3_600_000)
    running.busy = true
    running.heartbeat!.lastWakeAt = iso(BASE - 3 * 60_000)
    dataMocks.fetchBots.mockResolvedValue([running])
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const row = must(document.querySelector('button.qf-wb9__row'))
      expect(row.querySelector('.qf-wb9__row__time')?.textContent).toBe('—')
      expect(row.querySelector('.qf-wb9__running')?.textContent).toBe('wbRunning')
      expect(row.querySelector('.qf-wb9__row__eta')?.textContent).toBe('3m')
    } finally {
      vi.useRealTimers()
    }
  })

  it('「今天」：成功率今日没运行时退到累计口径并标明，有运行时用今日', async () => {
    dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 4, tokens: 1_284_000, taskRuns: 0, taskSuccess: 0 })
    dataMocks.fetchOverallRunStats.mockResolvedValue({ runs: 10, success: 9 })
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
    const all = cardTitled('wbToday')
    expect(all.textContent).toContain('1.3M')
    expect(all.textContent).toContain('90%')
    expect(all.textContent).toContain('wbaRateAll')
    expect(all.textContent).toContain('wbTodayTasks 9 / 10')
    unmountNow()

    root = createRoot(container)
    unmounted = false
    dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 4, tokens: 100, taskRuns: 4, taskSuccess: 3 })
    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
    const today = cardTitled('wbToday')
    expect(today.textContent).toContain('75%')
    expect(today.textContent).toContain('wbTodayTasksHint')
    expect(today.textContent).not.toContain('wbaRateAll')
  })

  it('筛选与搜索：只影响队列，不影响「下一件」、时间轴与「全部 bot」名单', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('BOT-ONE', BASE + 10 * 60_000)])
      dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('TASK-ONE', 'enabled', BASE + 5 * 60_000)])
      await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
      const queue = (): HTMLElement[] => Array.from(document.querySelectorAll('button.qf-wb9__row'))
      expect(queue()).toHaveLength(2)

      const segButton = (key: string) => must(
        Array.from(document.querySelectorAll<HTMLButtonElement>('.qf-wb9__seg button')).find((button) => button.textContent?.startsWith(key)),
      )
      const taskFilter = segButton('wbFilterTasks')
      act(() => taskFilter.click())
      expect(taskFilter.getAttribute('aria-pressed')).toBe('true')
      expect(queue()).toHaveLength(1)
      expect(queue()[0].textContent).toContain('TASK-ONE')
      expect(must(document.querySelector('.qf-wb9__next')).textContent).toContain('TASK-ONE')
      expect(document.querySelectorAll('.qf-wb9__timeline__dot')).toHaveLength(2)
      expect(cardTitled('wbFleet').textContent).toContain('BOT-ONE')

      const search = must(document.querySelector<HTMLInputElement>('.qf-wb9__search input'))
      act(() => {
        search.focus()
        fireEventInput(search, 'no-such-thing')
      })
      expect(document.querySelector('.qf-wb9__queue .qf-wb9__empty')?.textContent).toBe('wbNoFlights')

      const clear = must(document.querySelector<HTMLButtonElement>('.qf-wb9__search__clear'))
      act(() => clear.click())
      expect(queue()).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

/** jsdom 的 input 受 React 受控：要走原生 value setter 再派发 input 事件。 */
function fireEventInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('NOTAM 报警条：心跳关着的 bot 不把旧错误当报警', () => {
  const errorNotams = () => Array.from(document.querySelectorAll<HTMLElement>('.qf-wb9__notice:not(.qf-wb9__notice--warn)'))
  /** v9 没有 POWER 灯：承担「界面亮红灯」这个语义的是报警条里的红点。 */
  const errorDots = () => errorNotams().map((notice) => must(notice.querySelector(':scope > i')))

  /** 「最近完成」卡片里的行。`.qf-wb9__itemrow` 在四张卡片里都有，必须限定在那张卡片内。 */
  const arrivalRows = (): HTMLElement[] => {
    return Array.from(cardTitled('wbArrivals').querySelectorAll<HTMLElement>('.qf-wb9__itemrow'))
  }

  const pollMs = Number(/const POLL_MS = ([\d_]+)/.exec(analogSource)?.[1]?.replaceAll('_', ''))
  if (!Number.isFinite(pollMs) || pollMs <= 0) throw new Error('POLL_MS not found in WorkbenchAnalog.tsx')

  /** 本组用假定时器：挂载并推进过首轮取数（kickoff 是 0ms timeout，数据 mock 立刻 resolve）。 */
  async function mountTick(element: ReactElement): Promise<void> {
    await act(async () => {
      root.render(element)
    })
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25)
      })
    }
  }

  /** 让一次轮询落地：推进到下一次轮询到点。 */
  async function nextPoll(): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(pollMs)
    })
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25)
      })
    }
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('心跳开着：报警条出现、带红点', async () => {
    const bot = makeBot('LOUD-BOT', BASE + 3_600_000)
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(errorNotams()).toHaveLength(1)
    expect(errorNotams()[0].textContent).toContain('Selected model is not configured')
    expect(errorDots()).toHaveLength(1)
  })

  it('心跳关着且带着旧错误：没有报警条', async () => {
    const bot = makeBot('QUIET-BOT', BASE + 3_600_000)
    bot.heartbeat!.enabled = false
    bot.heartbeat!.nextRunAt = null
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(errorNotams()).toHaveLength(0)
    expect(errorDots()).toHaveLength(0)
    expect(document.body.textContent).not.toContain('Selected model is not configured')
  })

  it('enabled 字段缺失的旧记录仍按出错处理（与侧栏一致）', async () => {
    const bot = makeBot('LEGACY-BOT', BASE + 3_600_000)
    delete (bot.heartbeat as Partial<BotSummary['heartbeat']>).enabled
    bot.heartbeat!.lastError = 'boom'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(errorNotams()).toHaveLength(1)
  })

  it('同一个 bot 心跳关掉后，已经亮着的报警随下一次轮询消失', async () => {
    const bot = makeBot('FLIP-BOT', BASE + 3_600_000)
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(errorNotams()).toHaveLength(1)

    dataMocks.fetchBots.mockResolvedValue([{ ...bot, heartbeat: { ...bot.heartbeat!, enabled: false, nextRunAt: null } }])
    await nextPoll()

    expect(errorNotams()).toHaveLength(0)
    expect(errorDots()).toHaveLength(0)
  })

  it('两个 bot 同时出错只消掉其中一个：另一个的报警不被吞', async () => {
    const a = makeBot('STAY-BOT', BASE + 3_600_000)
    a.heartbeat!.lastError = 'error-stay'
    const b = makeBot('GONE-BOT', BASE + 3_600_000)
    b.heartbeat!.lastError = 'error-gone'
    dataMocks.fetchBots.mockResolvedValue([a, b])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(errorNotams()).toHaveLength(2)

    dataMocks.fetchBots.mockResolvedValue([
      a,
      { ...b, heartbeat: { ...b.heartbeat!, enabled: false, nextRunAt: null } },
    ])
    await nextPoll()

    expect(errorNotams()).toHaveLength(1)
    expect(errorNotams()[0].textContent).toContain('STAY-BOT')
    expect(errorNotams()[0].textContent).toContain('error-stay')
    expect(errorDots()).toHaveLength(1)
  })

  it('心跳关着的 bot 从在忙回到空闲：不进「最近完成」的失败标记', async () => {
    const bot = makeBot('DONE-BOT', BASE + 3_600_000)
    bot.heartbeat!.enabled = false
    bot.heartbeat!.nextRunAt = null
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: true, status: 'running' }])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(arrivalRows()).toHaveLength(0)

    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: false, status: 'idle' }])
    await nextPoll()

    expect(arrivalRows()).toHaveLength(1)
    expect(arrivalRows()[0].textContent).toContain('DONE-BOT')
    expect(arrivalRows()[0].querySelector('.qf-wb9__dot--err')).toBe(null)
  })

  it('心跳开着的 bot 完成一轮：旧错误仍记成失败', async () => {
    const bot = makeBot('FAIL-BOT', BASE + 3_600_000)
    bot.heartbeat!.lastError = 'still failing'
    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: true, status: 'running' }])
    await mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: false, status: 'idle' }])
    await nextPoll()

    expect(arrivalRows()).toHaveLength(1)
    expect(arrivalRows()[0].querySelector('.qf-wb9__dot--err')).not.toBe(null)
  })
})

describe('v10 自适应工作台：无 bot 场景与双视图切换', () => {
  it('0 bot、0 任务、0 会话：切到最近工作就绪引导，隐藏空 bot 卡，显示自动化轻入口并可触发动作', async () => {
    const onClose = vi.fn()
    await mountLoaded(createElement(WorkbenchAnalog, { onClose }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    expect(document.querySelector('.qf-wb9__mode-switch')).toBe(null)
    const next = must(document.querySelector('.qf-wb9__next'))
    expect(next.className).toContain('qf-wb9__next--ready')
    expect(next.textContent).toContain('wbReadyTitle')

    const headings = Array.from(document.querySelectorAll('.qf-wb9__card__head h2')).map((h) => h.textContent)
    expect(headings).not.toContain('wbFleet')

    const todayCard = cardTitled('wbToday')
    expect(todayCard.textContent).toContain('wbTodayActiveProjects')

    const newChatBtn = Array.from(next.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes('wbNewChat'))
    act(() => { must(newChatBtn).click() })
    expect(uiStub.state.requestWorkbenchNewChat).toHaveBeenCalledWith(undefined)
    expect(onClose).toHaveBeenCalledTimes(1)

    const selectProjBtn = Array.from(next.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes('wbSelectProject'))
    act(() => { must(selectProjBtn).click() })
    expect(projectStub.state.setProjectPickerOpen).toHaveBeenCalledWith(true)
    expect(onClose).toHaveBeenCalledTimes(2)

    const nudge = must(document.querySelector('.qf-wb9__nudge'))
    expect(nudge.textContent).toContain('wbAutoNudgeTitle')
    const nudgeBtns = Array.from(nudge.querySelectorAll<HTMLButtonElement>('button'))
    act(() => { nudgeBtns[0].click() })
    expect(uiStub.state.setSettingsInitialTab).toHaveBeenCalledWith('scheduledTasks')
    expect(uiStub.state.setSettingsDialogOpen).toHaveBeenCalledWith(true)
    act(() => { nudgeBtns[1].click() })
    expect(uiStub.state.requestWorkbenchNewBot).toHaveBeenCalledTimes(1)
  })

  it('0 bot 有最近会话与项目：默认展示继续上次、今日节奏轴、活跃项目筛选、项目占比条、中断提示与会话抽屉', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE + 3 * 3_600_000 })
    try {
      const onClose = vi.fn()
      const nowMs = BASE + 3 * 3_600_000
      const projA = makeProject({ id: 'proj-a', name: 'quick-forge', path: 'D:/quickforge', lastOpenedAt: nowMs - 1_000 })
      const projB = makeProject({ id: 'proj-b', name: 'docs-site', path: 'D:/docs', lastOpenedAt: nowMs - 2_000 })
      const s1 = makeSession({
        id: 'sess-1',
        title: '重构工作台视图',
        projectId: 'proj-a',
        lastModified: nowMs - 10 * 60_000,
        pinnedAt: nowMs - 20 * 60_000,
        totalTokens: 800,
        inputTokens: 500,
        outputTokens: 300,
      })
      const s2 = makeSession({
        id: 'sess-2',
        title: '同步文档索引',
        projectId: 'proj-b',
        lastModified: nowMs - 90 * 60_000,
        taskStatus: 'error',
        totalTokens: 200,
        inputTokens: 120,
        outputTokens: 80,
      })
      dataMocks.fetchWorkbenchProjects.mockResolvedValue([projA, projB])
      dataMocks.fetchRecentSessions.mockResolvedValue([s1, s2])
      dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 2, tokens: 1000, taskRuns: 0, taskSuccess: 0 })

      await mountLoaded(createElement(WorkbenchAnalog, { onClose }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.textContent).toContain('wbResumeLast')
      expect(next.textContent).toContain('重构工作台视图')

      const dots = document.querySelectorAll('.qf-wb9__timeline__dot--btn')
      expect(dots).toHaveLength(2)

      const notices = document.querySelectorAll('.qf-wb9__notice')
      expect(notices).toHaveLength(1)
      expect(notices[0].textContent).toContain('同步文档索引')

      const todayCard = cardTitled('wbToday')
      expect(todayCard.querySelector('.qf-wb9__mix')).not.toBe(null)
      expect(todayCard.textContent).toContain('quick-forge 80%')

      const projCard = cardTitled('wbActiveProjects')
      const projRows = Array.from(projCard.querySelectorAll<HTMLElement>('.qf-wb9__projrow'))
      expect(projRows).toHaveLength(2)

      const projNewBtn = must(projRows[0].querySelector<HTMLButtonElement>('.qf-wb9__minibtn'))
      act(() => { projNewBtn.click() })
      expect(uiStub.state.requestWorkbenchNewChat).toHaveBeenCalledWith('proj-a')

      act(() => { must(projRows[1].querySelector<HTMLButtonElement>('.qf-wb9__projrow__main')).click() })
      expect(document.querySelector('.qf-wb9__chip')?.textContent).toContain('docs-site')
      const filteredRows = Array.from(document.querySelectorAll('button.qf-wb9__row'))
      expect(filteredRows).toHaveLength(1)
      expect(filteredRows[0].textContent).toContain('同步文档索引')

      act(() => { must(document.querySelector<HTMLButtonElement>('.qf-wb9__chip button')).click() })
      expect(document.querySelector('.qf-wb9__chip')).toBe(null)
      expect(document.querySelectorAll('button.qf-wb9__row')).toHaveLength(2)

      const firstRow = must(document.querySelector<HTMLButtonElement>('button.qf-wb9__row'))
      act(() => { firstRow.click() })
      const drawer = must(document.querySelector('.qf-wb9__drawer.qf-wb9__is-on'))
      expect(drawer.textContent).toContain('重构工作台视图')
      expect(drawer.textContent).toContain('quick-forge')

      const pinBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'wbUnpinSession')
      await act(async () => {
        must(pinBtn).click()
        await Promise.resolve()
      })
      expect(dataMocks.toggleWorkbenchSessionPin).toHaveBeenCalledWith('sess-1')

      const folderBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'wbOpenFolder')
      await act(async () => {
        must(folderBtn).click()
        await Promise.resolve()
      })
      expect(dataMocks.openWorkbenchProjectFolder).toHaveBeenCalledWith('proj-a')

      const openBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'wbOpenChat')
      act(() => { must(openBtn).click() })
      expect(uiStub.state.requestOpenSession).toHaveBeenCalledWith('sess-1', { skipMetadataPrecheck: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('0 bot 且有运行中的普通会话：焦点卡升级为正在进行并带脉冲环', async () => {
    const sRun = makeSession({ id: 'sess-live', title: '正在生成脚本', lastModified: BASE })
    const sIdle = makeSession({ id: 'sess-idle', title: '较晚的空闲会话', lastModified: BASE + 60_000 })
    dataMocks.fetchRecentSessions.mockResolvedValue([sIdle, sRun])
    agentsResponse = { sessions: [{ sessionId: 'sess-live', title: '正在生成脚本', status: 'running' }] }

    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const next = must(document.querySelector('.qf-wb9__next'))
    expect(next.textContent).toContain('wbInProgress')
    expect(next.textContent).toContain('正在生成脚本')
    expect(next.querySelector('.qf-wb9__ring-pulse')).not.toBe(null)
  })

  it('有 bot 时默认保持调度视图并提供双视图切换；切到最近对话排除 bot 内部会话，点活跃项目自动切过去并筛选', async () => {
    const bot = makeBot('OPS-BOT', BASE + 3_600_000)
    const proj = makeProject({ id: 'proj-main', name: 'MainRepo', path: 'D:/main' })
    const botInternal = makeSession({ id: bot.sessionId, title: 'BOT内部会话', projectId: 'proj-main', lastModified: BASE + 10_000 })
    const userChat = makeSession({ id: 'user-chat-1', title: '用户排查对话', projectId: 'proj-main', lastModified: BASE })
    dataMocks.fetchBots.mockResolvedValue([bot])
    dataMocks.fetchWorkbenchProjects.mockResolvedValue([proj])
    dataMocks.fetchRecentSessions.mockResolvedValue([botInternal, userChat])

    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbDepartures')
    const modeSwitch = must(document.querySelector('.qf-wb9__mode-switch'))
    expect(modeSwitch.textContent).toContain('wbViewSchedule')
    expect(modeSwitch.textContent).toContain('wbViewSessions')
    expect(document.querySelector('.qf-wb9__nudge')).toBe(null)
    expect(cardTitled('wbFleet').textContent).toContain('OPS-BOT')

    const projBtn = must(cardTitled('wbActiveProjects').querySelector<HTMLButtonElement>('.qf-wb9__projrow__main'))
    act(() => { projBtn.click() })

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    expect(document.querySelector('.qf-wb9__chip')?.textContent).toContain('MainRepo')
    const rows = Array.from(document.querySelectorAll('button.qf-wb9__row')).map((r) => r.textContent ?? '')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('用户排查对话')
    expect(rows[0]).not.toContain('BOT内部会话')
  })

  it('有 bot 但心跳关闭且无待运行任务时默认进入最近工作视图，仍保留双视图切换与全部 bot 卡', async () => {
    const idleBot = makeBot('SLEEP-BOT', BASE + 3_600_000)
    idleBot.heartbeat!.enabled = false
    idleBot.heartbeat!.nextRunAt = null
    const pausedTask = makeTask('PAUSED-JOB', 'paused', BASE + 1_800_000)
    const userChat = makeSession({ id: 'chat-only', title: '日常需求排查', lastModified: BASE })
    dataMocks.fetchBots.mockResolvedValue([idleBot])
    dataMocks.fetchScheduledTasks.mockResolvedValue([pausedTask])
    dataMocks.fetchRecentSessions.mockResolvedValue([userChat])

    await mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    expect(must(document.querySelector('.qf-wb9__next')).textContent).toContain('日常需求排查')
    expect(cardTitled('wbFleet').textContent).toContain('SLEEP-BOT')
    expect(cardTitled('wbToday').textContent).toContain('wbTodayActiveProjects')
    expect(document.querySelector('.qf-wb9__nudge')).toBe(null)

    const modeSwitch = must(document.querySelector('.qf-wb9__mode-switch'))
    const scheduleBtn = Array.from(modeSwitch.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent?.includes('wbViewSchedule'))
    const sessionsBtn = Array.from(modeSwitch.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent?.includes('wbViewSessions'))
    expect(must(sessionsBtn).getAttribute('aria-pressed')).toBe('true')

    act(() => { must(scheduleBtn).click() })
    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbDepartures')
    expect(must(scheduleBtn).getAttribute('aria-pressed')).toBe('true')
  })
})
