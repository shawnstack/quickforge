import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, vi } from 'vitest'
import type { BotSummary } from '../../../src/components/bots/bots-data'
import type { ScheduledTask } from '../../../src/components/scheduled-tasks/scheduled-tasks-types'
import type { WorkbenchProject, WorkbenchSession } from '../../../src/components/workbench/workbench-analog-data'
import { DIALOG_FOCUSABLE_SELECTOR } from '../../../src/hooks/useDialogFocusTrap'

export type WorkbenchScreensaverStub = {
  enabled: boolean
  idleMinutes: number
  drift: boolean
  style: 'workbench' | 'screensaver'
  accent?: string
  motion?: number
  glow?: number
  density?: number
  clockScale?: number
  showSchedule?: boolean
  showRunning?: boolean
  showToday?: boolean
}

export const BASE = new Date(2026, 10, 23, 9, 0, 0).getTime()

export const iso = (ms: number) => new Date(ms).toISOString()

/** Read a workspace file by repo-relative path without relying on jsdom URL behavior. */
export function readWorkbenchFile(relative: string): string {
  return readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', relative), 'utf8')
}

export const dataMocks = {
  fetchBots: vi.fn(),
  fetchScheduledTasks: vi.fn(async () => []),
  fetchTodayStats: vi.fn(async () => ({ sessions: 0, tokens: 0, taskRuns: 0, taskSuccess: 0 })),
  fetchTodayCompletions: vi.fn(async () => []),
  fetchOverallRunStats: vi.fn(async () => null),
  fetchRecentSessions: vi.fn(async () => []),
  fetchWorkbenchProjects: vi.fn(async () => []),
  toggleWorkbenchSessionPin: vi.fn(async () => Date.now()),
  openWorkbenchProjectFolder: vi.fn(async () => {}),
}

export const uiStub = {
  state: {
    requestOpenSession: vi.fn(),
    requestWorkbenchNewChat: vi.fn(),
    requestWorkbenchNewBot: vi.fn(),
    setSettingsInitialTab: vi.fn(),
    setSettingsDialogOpen: vi.fn(),
    workbenchOpen: true,
    workbenchScreensaverMode: 'off' as 'off' | 'idle' | 'preview' | 'screensaver',
    workbenchScreensaver: {
      enabled: true,
      idleMinutes: 10,
      drift: true,
      style: 'workbench',
    } as WorkbenchScreensaverStub,
  },
}

export const projectStub = {
  state: {
    setProjectPickerOpen: vi.fn(),
  },
}

/** Register shared module mocks before dynamically loading WorkbenchAnalog components. */
export function registerWorkbenchMocks(): void {
  vi.doMock('@/lib/i18n', async () => ({
    ...await vi.importActual<typeof import('../../../src/lib/i18n')>('../../../src/lib/i18n'),
    t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
    getDateLocale: () => 'zh-CN',
  }))
  vi.doMock('@/stores/ui-store', () => ({
    useUIStore: (selector: (state: typeof uiStub.state) => unknown) => selector(uiStub.state),
  }))
  vi.doMock('@/stores/project-store', () => ({
    useProjectStore: (selector: (state: typeof projectStub.state) => unknown) => selector(projectStub.state),
  }))
  vi.doMock('@/components/bots/bots-data', async () => ({
    ...await vi.importActual<typeof import('../../../src/components/bots/bots-data')>('../../../src/components/bots/bots-data'),
    fetchBots: dataMocks.fetchBots,
  }))
  vi.doMock('@/components/scheduled-tasks/scheduled-tasks-data', () => ({
    fetchScheduledTasks: dataMocks.fetchScheduledTasks,
  }))
  vi.doMock('@/lib/workbench-today-stats', async () => ({
    ...await vi.importActual<typeof import('../../../src/lib/workbench-today-stats')>('../../../src/lib/workbench-today-stats'),
    fetchTodayStats: dataMocks.fetchTodayStats,
  }))
  vi.doMock('@/components/workbench/workbench-analog-data', async () => ({
    ...await vi.importActual<typeof import('../../../src/components/workbench/workbench-analog-data')>('../../../src/components/workbench/workbench-analog-data'),
    fetchTodayCompletions: dataMocks.fetchTodayCompletions,
    fetchOverallRunStats: dataMocks.fetchOverallRunStats,
    fetchRecentSessions: dataMocks.fetchRecentSessions,
    fetchWorkbenchProjects: dataMocks.fetchWorkbenchProjects,
    toggleWorkbenchSessionPin: dataMocks.toggleWorkbenchSessionPin,
    openWorkbenchProjectFolder: dataMocks.openWorkbenchProjectFolder,
  }))
}

/** Load WorkbenchAnalog and WorkbenchPortal with shared mocks active. */
export async function loadWorkbenchComponents() {
  registerWorkbenchMocks()
  return import('../../../src/components/workbench/WorkbenchAnalog')
}

export function makeBot(name: string, nextRunAt: number): BotSummary {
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

export function makeTask(title: string, status: string, nextRunAt: number): ScheduledTask {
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

export function makeSession(over: Partial<WorkbenchSession> & { id: string; title: string }): WorkbenchSession {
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

export function makeProject(over: Partial<WorkbenchProject> & { id: string; name: string }): WorkbenchProject {
  return {
    path: `D:/${over.id}`,
    lastOpenedAt: BASE - 10_000,
    ...over,
  }
}

/** Complete screensaver settings so all cards render unless explicitly turned off. */
export function screensaverSettings(
  patch: Partial<{ accent: string; showSchedule: boolean; showRunning: boolean; showToday: boolean }> = {},
): WorkbenchScreensaverStub {
  return {
    enabled: true,
    idleMinutes: 10,
    drift: true,
    style: 'screensaver',
    accent: '#3aa981',
    motion: 55,
    glow: 62,
    density: 55,
    clockScale: 100,
    showSchedule: true,
    showRunning: true,
    showToday: true,
    ...patch,
  }
}

export function must<T extends Element>(el: T | null | undefined): T {
  if (!el) throw new Error('element not found')
  return el
}

/** Wait briefly so 0ms kickoff timers and ~16ms rAF ticks settle. */
export async function flush(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

export function analogRoot(): HTMLElement {
  return must(document.querySelector('.qf-wb9'))
}

export function standbyHint(): string | null {
  return document.querySelector('.qf-wb9__standby-hint')?.textContent ?? null
}

export function focusablesOf(scope: ParentNode): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR))
}

/** Locate a right-column card by its mocked i18n heading key. */
export function cardTitled(key: string): HTMLElement {
  const heading = Array.from(document.querySelectorAll('.qf-wb9__card__head h2')).find((h) => h.textContent === key)
  return must(heading?.closest<HTMLElement>('.qf-wb9__card'))
}

/** Update a React-controlled input in jsdom via the native value setter and an input event. */
export function fireEventInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

export type WorkbenchDomHarness = {
  getOutside: () => HTMLButtonElement
  setAgentsResponse: (value: unknown) => void
  mountLoaded: (element: ReactElement) => Promise<void>
  mountTick: (element: ReactElement) => Promise<void>
  nextPoll: (pollMs: number) => Promise<void>
  unmountNow: () => void
  remountRoot: () => void
}

/** Install jsdom globals, reset all workbench stubs, and expose React root lifecycle helpers. */
export function setupWorkbenchDomLifecycle(): WorkbenchDomHarness {
  const realOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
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

  return {
    getOutside: () => outside,
    setAgentsResponse: (value: unknown) => {
      agentsResponse = value
    },
    mountLoaded: async (element: ReactElement) => {
      act(() => {
        root.render(element)
      })
      await flush(15)
    },
    mountTick: async (element: ReactElement) => {
      await act(async () => {
        root.render(element)
      })
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(25)
        })
      }
    },
    nextPoll: async (pollMs: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(pollMs)
      })
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(25)
        })
      }
    },
    unmountNow: () => {
      act(() => root.unmount())
      unmounted = true
    },
    remountRoot: () => {
      root = createRoot(container)
      unmounted = false
    },
  }
}
