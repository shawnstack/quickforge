import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildProjectTokenMix,
  computeTodayRhythm,
  countTodayActiveProjects,
  fetchOverallRunStats,
  fetchRecentSessions,
  fetchTodayCompletions,
  projectMark,
  toCompletions,
  toRecentSessions,
  toVisibleProjects,
  toggleWorkbenchSessionPin,
} from '../../src/components/workbench/workbench-analog-data'

const NOW = new Date(2026, 10, 15, 15, 30, 0).getTime()
const DAY_START = new Date(2026, 10, 15).getTime()
const iso = (ms: number) => new Date(ms).toISOString()

const meta = (over: Record<string, unknown> = {}) => ({
  id: 'session-1',
  title: '主助手',
  lastModified: iso(DAY_START + 3_600_000),
  taskFinishedAt: iso(DAY_START + 3_600_000),
  taskStatus: 'idle',
  ...over,
})

afterEach(() => vi.unstubAllGlobals())

describe('QF-08 今日完成记录回填', () => {
  it('只收当天完成且带会话 id 的快照，按完成时间倒序', () => {
    const list = toCompletions([
      meta({ id: 'a', title: 'A', taskFinishedAt: iso(DAY_START + 60_000) }),
      meta({ id: 'b', title: 'B', taskFinishedAt: iso(DAY_START + 7_200_000) }),
      meta({ id: 'c', taskFinishedAt: iso(DAY_START - 60_000) }),
      meta({ id: 'd', taskFinishedAt: null }),
      meta({ id: '' }),
    ], DAY_START)
    expect(list.map((x) => x.sessionId)).toEqual(['b', 'a'])
  })

  it('idle 视为正常结束，error / aborted 视为未成功', () => {
    const list = toCompletions([
      meta({ id: 'a', taskStatus: 'idle' }),
      meta({ id: 'b', taskStatus: 'error' }),
      meta({ id: 'c', taskStatus: 'aborted' }),
    ], DAY_START)
    expect(list.map((x) => x.ok)).toEqual([true, false, false])
  })

  it('翻页到昨日即停，端点失败时降级为空列表', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      return new Response(JSON.stringify({
        values: [
          meta({ id: 'a', title: 'A', taskFinishedAt: iso(DAY_START + 60_000), lastModified: iso(DAY_START + 60_000) }),
          meta({ id: 'b', taskFinishedAt: iso(DAY_START - 60_000), lastModified: iso(DAY_START - 60_000) }),
        ],
      }), { status: 200 })
    }))
    const list = await fetchTodayCompletions(NOW)
    expect(list.map((x) => x.sessionId)).toEqual(['a'])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('offset=0')

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    expect(await fetchTodayCompletions(NOW)).toEqual([])
  })

  it('长标题截断，缺省标题回退到 preview 或 id', () => {
    const list = toCompletions([
      meta({ id: 'a', title: '标题'.repeat(100) }),
      meta({ id: 'b', title: '', preview: '第一行\n第二行' }),
      meta({ id: 'c', title: '', preview: '' }),
    ], DAY_START)
    expect(list[0].name).toHaveLength(48)
    expect(list[1].name).toBe('第一行')
    expect(list[2].name).toBe('c')
  })
})

  it('置顶会话排首行且修改时间早于今日：不当作翻到昨日，后一页的今日完成仍要收', async () => {
    const calls: string[] = []
    const filler = Array.from({ length: 199 }, (_, i) => meta({
      id: `filler-${i}`,
      lastModified: iso(DAY_START + 60_000 + i),
      taskFinishedAt: null,
    }))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      if (url.includes('offset=0')) {
        return new Response(JSON.stringify({
          values: [
            meta({
              id: 'pinned-old',
              lastModified: iso(DAY_START - 172_800_000),
              taskFinishedAt: iso(DAY_START - 172_800_000),
              pinnedAt: iso(DAY_START - 3_600_000),
            }),
            ...filler,
          ],
        }), { status: 200 })
      }
      if (url.includes('offset=200')) {
        return new Response(JSON.stringify({
          values: [meta({ id: 'later-today', taskFinishedAt: iso(DAY_START + 10_800_000), lastModified: iso(DAY_START + 10_800_000) })],
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    }))
    const list = await fetchTodayCompletions(NOW)
    expect(calls.some((url) => url.includes('offset=200'))).toBe(true)
    expect(list.map((x) => x.sessionId)).toEqual(['later-today'])
  })
describe('QF-08 累计成功率回退', () => {
  it('汇总全部 success / failed 计数，不带时间窗参数', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      return new Response(JSON.stringify({ total: url.includes('status=success') ? 3 : 1 }), { status: 200 })
    }))
    expect(await fetchOverallRunStats()).toEqual({ runs: 4, success: 3 })
    expect(calls.every((url) => !url.includes('startedFrom'))).toBe(true)
    expect(calls.every((url) => url.includes('pageSize=1'))).toBe(true)
  })

  it('单源失败降级为 null，界面保持空态而不是画 0%', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('status=failed')) return new Response('{}', { status: 500 })
      return new Response(JSON.stringify({ total: 2 }), { status: 200 })
    }))
    expect(await fetchOverallRunStats()).toEqual({ runs: null, success: 2 })
  })
})

describe('v10 自适应工作台：最近会话、项目与活动节奏', () => {
  it('toRecentSessions 排除归档与非法项，按最后活跃倒序并保留 token / 置顶信息', () => {
    const list = toRecentSessions([
      meta({
        id: 'old-pinned',
        title: '旧置顶',
        lastModified: iso(DAY_START - 86_400_000),
        pinnedAt: iso(DAY_START - 1_000),
        usage: { input: 100, output: 50, totalTokens: 150 },
      }),
      meta({
        id: 'archived-one',
        title: '已归档',
        lastModified: iso(NOW),
        archivedAt: iso(NOW),
      }),
      meta({
        id: 'recent-one',
        title: '今日对话',
        projectId: 'proj-a',
        lastModified: iso(DAY_START + 7_200_000),
        messageCount: 12,
        thinkingLevel: 'high',
        preview: '继续改工作台',
        usage: { input: 400, output: 600, totalTokens: 1000 },
      }),
      meta({
        id: 'recent-one',
        title: '今日对话（旧副本）',
        lastModified: iso(DAY_START + 1_000),
      }),
    ])

    expect(list.map((x) => x.id)).toEqual(['recent-one', 'old-pinned'])
    expect(list[0].projectId).toBe('proj-a')
    expect(list[0].totalTokens).toBe(1000)
    expect(list[0].messageCount).toBe(12)
    expect(list[0].thinkingLevel).toBe('high')
    expect(list[0].pinnedAt).toBeNull()
    expect(list[1].pinnedAt).not.toBeNull()
  })

  it('首屏被 60 条旧置顶占满时，补拉非置顶段并合并，确保今日活跃会话不被挤丢', async () => {
    const calls: string[] = []
    const oldPinned = Array.from({ length: 60 }, (_, i) => meta({
      id: `pinned-${i}`,
      title: `旧置顶 ${i}`,
      lastModified: iso(DAY_START - (i + 2) * 86_400_000),
      pinnedAt: iso(DAY_START - (i + 1) * 3_600_000),
    }))
    const todayFresh = meta({
      id: 'today-fresh',
      title: '今天刚改的会话',
      lastModified: iso(NOW - 60_000),
    })

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      if (url.includes('pinned=exclude')) {
        return new Response(JSON.stringify({ values: [todayFresh] }), { status: 200 })
      }
      return new Response(JSON.stringify({ values: oldPinned }), { status: 200 })
    }))

    const list = await fetchRecentSessions()
    expect(calls.some((u) => u.includes('pinned=exclude'))).toBe(true)
    expect(list[0]?.id).toBe('today-fresh')
  })

  it('toVisibleProjects 过滤 bot 专属目录并按最近打开倒序；projectMark 生成紧凑缩略标', () => {
    const list = toVisibleProjects([
      { id: 'bot-dir', name: 'Bot Dir', path: 'D:/bots/a', kind: 'bot', lastOpenedAt: iso(NOW) },
      { id: 'old-proj', name: 'legacy', path: 'D:/legacy', lastOpenedAt: iso(DAY_START - 3_600_000) },
      { id: 'main-proj', name: 'quick-forge', path: 'D:/quickforge', lastOpenedAt: iso(NOW - 1_000) },
    ])
    expect(list.map((p) => p.id)).toEqual(['main-proj', 'old-proj'])
    expect(projectMark('quick-forge')).toBe('QF')
    expect(projectMark('quickforge')).toBe('QU')
    expect(projectMark('   ')).toBe('QF')
  })

  it('computeTodayRhythm 今日无活跃返回空；有活跃时按真实时间比例铺点并区分状态色', () => {
    const yesterday = toRecentSessions([meta({ id: 'y', lastModified: iso(DAY_START - 60_000) })])
    expect(computeTodayRhythm(yesterday, new Set(), null, NOW, () => '09:00', '现在')).toEqual({ ticks: [], dots: [] })

    const todaySessions = toRecentSessions([
      meta({ id: 's-run', title: '运行中', lastModified: iso(NOW - 5 * 60_000) }),
      meta({ id: 's-err', title: '中断', lastModified: iso(NOW - 60 * 60_000), taskStatus: 'error' }),
      meta({ id: 's-focus', title: '焦点', lastModified: iso(NOW - 120 * 60_000) }),
      meta({ id: 's-idle', title: '普通', lastModified: iso(NOW - 180 * 60_000) }),
    ])
    const rhythm = computeTodayRhythm(
      todaySessions,
      new Set(['s-run']),
      's-focus',
      NOW,
      (ts) => `${new Date(ts).getHours()}:00`,
      '现在',
    )
    expect(rhythm.ticks.at(-1)).toEqual({ pct: 100, label: '现在' })
    expect(rhythm.dots).toHaveLength(4)
    const tones = Object.fromEntries(rhythm.dots.map((d) => [d.sessionId, d.tone]))
    expect(tones).toEqual({ 's-run': 'running', 's-err': 'error', 's-focus': 'focus', 's-idle': 'idle' })
    const pctById = Object.fromEntries(rhythm.dots.map((d) => [d.sessionId, d.pct]))
    expect(pctById['s-idle']).toBeLessThan(pctById['s-focus'])
    expect(pctById['s-focus']).toBeLessThan(pctById['s-err'])
    expect(pctById['s-err']).toBeLessThan(pctById['s-run'])
  })

  it('countTodayActiveProjects 与 buildProjectTokenMix 只汇总今日可见项目，排除 bot 与昨日数据', () => {
    const projects = toVisibleProjects([
      { id: 'p1', name: 'QuickForge', path: 'D:/qf', lastOpenedAt: iso(NOW) },
      { id: 'p2', name: 'Docs', path: 'D:/docs', lastOpenedAt: iso(NOW - 10_000) },
    ])
    const sessions = toRecentSessions([
      meta({ id: 'a', projectId: 'p1', lastModified: iso(NOW - 1_000), usage: { totalTokens: 750 } }),
      meta({ id: 'b', projectId: 'p2', lastModified: iso(NOW - 2_000), usage: { totalTokens: 250 } }),
      meta({ id: 'c', projectId: 'bot-hidden', lastModified: iso(NOW - 3_000), usage: { totalTokens: 5000 } }),
      meta({ id: 'd', projectId: 'p2', lastModified: iso(DAY_START - 1_000), usage: { totalTokens: 9000 } }),
    ])

    expect(countTodayActiveProjects(sessions, projects, DAY_START)).toBe(2)
    expect(buildProjectTokenMix(sessions, projects, DAY_START)).toEqual([
      { projectId: 'p1', name: 'QuickForge', tokens: 750, percent: 75 },
      { projectId: 'p2', name: 'Docs', tokens: 250, percent: 25 },
    ])
  })

  it('toggleWorkbenchSessionPin 回写单条 metadata 时保留其余字段不被覆盖', async () => {
    let writtenBody: Record<string, unknown> | null = null
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        writtenBody = JSON.parse(String(init.body)) as Record<string, unknown>
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response(JSON.stringify({
        value: { id: 'sess-1', title: '保留标题', projectId: 'p1', customFlag: 42, pinnedAt: null },
      }), { status: 200 })
    }))

    const pinnedAt = await toggleWorkbenchSessionPin('sess-1')
    expect(typeof pinnedAt).toBe('number')
    const written = (writtenBody as { value?: Record<string, unknown> } | null)?.value
    expect(written?.title).toBe('保留标题')
    expect(written?.projectId).toBe('p1')
    expect(written?.customFlag).toBe(42)
    expect(typeof written?.pinnedAt).toBe('string')
  })
})
