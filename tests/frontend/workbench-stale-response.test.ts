import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle, deferred, flushPromises } from './helpers/hook-lifecycle'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...(await import('./helpers/hook-lifecycle')).hookRuntime,
}))

const dataMocks = vi.hoisted(() => ({
  fetchBots: vi.fn(),
  fetchScheduledTasks: vi.fn(async () => []),
  fetchTodayStats: vi.fn(async () => ({ sessions: 1, tokens: 0, taskRuns: 0, taskSuccess: 0 })),
  fetchTodayCompletions: vi.fn(async () => []),
  fetchOverallRunStats: vi.fn(async () => null),
  fetchRecentSessions: vi.fn(async () => []),
  fetchWorkbenchProjects: vi.fn(async () => []),
}))

const uiStub = vi.hoisted(() => ({
  state: {
    requestOpenSession: () => {},
    workbenchScreensaverMode: 'off',
    workbenchScreensaver: { enabled: true, idleMinutes: 10, drift: true },
  },
}))

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/i18n')>(),
  t: (key: string) => key,
}))
vi.mock('@/stores/ui-store', () => ({ useUIStore: (selector: (state: typeof uiStub.state) => unknown) => selector(uiStub.state) }))
vi.mock('@/stores/project-store', () => ({
  useProjectStore: (selector: (state: { setProjectPickerOpen: () => void }) => unknown) => selector({ setProjectPickerOpen: () => {} }),
}))
vi.mock('react-dom', () => ({ createPortal: (node: unknown) => node }))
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
}))

import type { BotSummary } from '../../src/components/bots/bots-data'
import type { WorkbenchProject, WorkbenchSession } from '../../src/components/workbench/workbench-analog-data'
import { WorkbenchAnalog } from '../../src/components/workbench/WorkbenchAnalog'
import { fmtHm } from '../../src/components/workbench/workbench-format'

type Node = ReactElement<Record<string, unknown>>

function collect(tree: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(tree)) {
    for (const item of tree) collect(item, out)
    return out
  }
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return out
  const node = tree as Node
  out.push(node)
  collect(node.props.children, out)
  return out
}

function textOf(tree: unknown): string {
  const parts: string[] = []
  const walk = (value: unknown) => {
    if (typeof value === 'string' || typeof value === 'number') { parts.push(String(value)); return }
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (!value || typeof value !== 'object' || !('props' in value)) return
    walk((value as Node).props.children)
  }
  walk(tree)
  return parts.join(' ')
}

function hasClass(node: Node, className: string): boolean {
  const value = node.props.className
  return typeof value === 'string' && value.split(/\s+/).includes(className)
}

/** 模拟工作台的刷新按钮：拿到当次渲染里的 onClick 并触发。 */
function clickRefresh(button: Node) {
  const onClick = button.props.onClick
  if (typeof onClick !== 'function') throw new Error('refresh button has no onClick')
  ;(onClick as () => void)()
}

function analogRefreshButton(tree: unknown): Node {
  const button = collect(tree).find(
    (node) => hasClass(node, 'qf-wb9__textbtn') && textOf(node).includes('wbRefresh'),
  )
  if (!button) throw new Error('analog refresh button not found')
  return button
}

function analogRefreshTitle(tree: unknown): string | undefined {
  const title = analogRefreshButton(tree).props.title
  return typeof title === 'string' ? title : undefined
}

type WindowEnv = {
  runTimeouts: () => void
  runIntervals: () => void
  setTimeout: (handler: () => void) => number
  clearTimeout: (handle: number) => void
  setInterval: (handler: () => void) => number
  clearInterval: (handle: number) => void
  addEventListener: () => void
  removeEventListener: () => void
}

// 组件用 window.setTimeout 起首跳、window.setInterval 轮询并走秒表；node 环境里没有 window。
function createWindowEnv(): WindowEnv {
  const timeouts = new Map<number, () => void>()
  const intervals = new Map<number, () => void>()
  let nextHandle = 1
  return {
    runTimeouts() {
      const pending = [...timeouts.values()]
      timeouts.clear()
      for (const handler of pending) handler()
    },
    runIntervals() {
      for (const handler of [...intervals.values()]) handler()
    },
    setTimeout(handler) {
      const handle = nextHandle
      nextHandle += 1
      timeouts.set(handle, handler)
      return handle
    },
    clearTimeout(handle) { timeouts.delete(handle) },
    setInterval(handler) {
      const handle = nextHandle
      nextHandle += 1
      intervals.set(handle, handler)
      return handle
    },
    clearInterval(handle) { intervals.delete(handle) },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
}

const BASE = new Date(2026, 10, 15, 9, 0, 0).getTime()
const NEW_LOADED_AT = BASE + 60_000
const STALE_LOADED_AT = BASE + 600_000

function bot(name: string): BotSummary {
  return {
    id: 'bot-1',
    name,
    workspacePath: 'D:/workspace',
    memoryFile: 'MEMORY.md',
    projectId: 'quickforge',
    sessionId: 'sess-1',
    thinkingLevel: 'medium',
    accessMode: 'default',
    heartbeat: {
      enabled: true,
      alwaysWake: false,
      intervalMinutes: 60,
      nextRunAt: new Date(BASE + 3_600_000).toISOString(),
      lastWakeAt: null,
      lastSessionId: null,
      lastIdleReason: null,
      lastError: null,
    },
    mascot: { body: 'mint', eye: 'dot', animated: false, showOnComposer: false },
    createdAt: new Date(BASE).toISOString(),
    updatedAt: new Date(BASE).toISOString(),
  }
}

let lifecycle = new HookLifecycle()
let env: WindowEnv
let clock = BASE
let pendingBots: Array<ReturnType<typeof deferred<BotSummary[]>>> = []

beforeEach(() => {
  lifecycle = new HookLifecycle()
  env = createWindowEnv()
  clock = BASE
  pendingBots = []
  dataMocks.fetchBots.mockReset()
  dataMocks.fetchBots.mockImplementation(() => {
    const pending = deferred<BotSummary[]>()
    pendingBots.push(pending)
    return pending.promise
  })
  dataMocks.fetchRecentSessions.mockReset()
  dataMocks.fetchRecentSessions.mockResolvedValue([])
  dataMocks.fetchWorkbenchProjects.mockReset()
  dataMocks.fetchWorkbenchProjects.mockResolvedValue([])
  vi.stubGlobal('window', env)
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {}, activeElement: null })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('HTMLElement', class HTMLElementStub {})
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  lifecycle.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderAnalog() {
  return lifecycle.render(() => WorkbenchAnalog({ onClose: () => {} }))
}

function makeSession(id: string, title: string): WorkbenchSession {
  return {
    id,
    title,
    preview: `${title} preview`,
    projectId: 'proj-1',
    lastModified: BASE,
    pinnedAt: null,
    messageCount: 3,
    thinkingLevel: 'medium',
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    taskStatus: 'idle',
    taskFinishedAt: BASE,
  }
}

function makeProject(id: string, name: string): WorkbenchProject {
  return { id, name, path: `D:/${id}`, lastOpenedAt: BASE }
}

describe('工作台模拟面板：轮询自重叠时，晚到的旧响应不许覆盖新数据', () => {
  it('轮询第 2 跳先落地后，第 1 跳（旧快照）一个 state 都不许写', async () => {
    renderAnalog()
    env.runIntervals()
    env.runIntervals()
    expect(pendingBots.length).toBe(2)

    clock = NEW_LOADED_AT
    pendingBots[1].resolve([bot('NEW-BOT')])
    await flushPromises()
    const afterNew = renderAnalog()
    expect(textOf(afterNew)).toContain('NEW-BOT')
    expect(analogRefreshTitle(afterNew)).toBe(`wbUpdatedAt ${fmtHm(NEW_LOADED_AT)}`)

    clickRefresh(analogRefreshButton(afterNew))
    const refreshingTree = renderAnalog()
    env.runTimeouts()
    expect(hasClass(analogRefreshButton(refreshingTree), 'qf-wb9__is-spin')).toBe(true)

    clock = STALE_LOADED_AT
    pendingBots[0].resolve([bot('OLD-BOT')])
    await flushPromises()
    const afterStale = renderAnalog()

    expect(textOf(afterStale)).toContain('NEW-BOT')
    expect(textOf(afterStale)).not.toContain('OLD-BOT')
    expect(analogRefreshTitle(afterStale)).toBe(`wbUpdatedAt ${fmtHm(NEW_LOADED_AT)}`)
    expect(hasClass(analogRefreshButton(afterStale), 'qf-wb9__is-spin')).toBe(true)
  })

  it('无 bot 视图下最近会话与活跃项目轮询重叠：晚到的旧响应不得覆盖新会话与新项目', async () => {
    const pendingSessions: Array<ReturnType<typeof deferred<WorkbenchSession[]>>> = []
    const pendingProjects: Array<ReturnType<typeof deferred<WorkbenchProject[]>>> = []
    dataMocks.fetchBots.mockResolvedValue([])
    dataMocks.fetchRecentSessions.mockImplementation(() => {
      const pending = deferred<WorkbenchSession[]>()
      pendingSessions.push(pending)
      return pending.promise
    })
    dataMocks.fetchWorkbenchProjects.mockImplementation(() => {
      const pending = deferred<WorkbenchProject[]>()
      pendingProjects.push(pending)
      return pending.promise
    })

    renderAnalog()
    env.runIntervals()
    env.runIntervals()
    expect(pendingSessions.length).toBe(2)
    expect(pendingProjects.length).toBe(2)

    clock = NEW_LOADED_AT
    pendingSessions[1].resolve([makeSession('sess-new', 'NEW-SESSION')])
    pendingProjects[1].resolve([makeProject('proj-1', 'NEW-PROJECT')])
    await flushPromises()
    const afterNew = renderAnalog()
    expect(textOf(afterNew)).toContain('NEW-SESSION')
    expect(textOf(afterNew)).toContain('NEW-PROJECT')

    clock = STALE_LOADED_AT
    pendingSessions[0].resolve([makeSession('sess-old', 'OLD-SESSION')])
    pendingProjects[0].resolve([makeProject('proj-1', 'OLD-PROJECT')])
    await flushPromises()
    const afterStale = renderAnalog()

    expect(textOf(afterStale)).toContain('NEW-SESSION')
    expect(textOf(afterStale)).toContain('NEW-PROJECT')
    expect(textOf(afterStale)).not.toContain('OLD-SESSION')
    expect(textOf(afterStale)).not.toContain('OLD-PROJECT')
  })
})
