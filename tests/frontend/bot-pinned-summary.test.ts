// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import { useBotReflectionTimeline } from '../../src/components/chat/surface/useBotReflectionTimeline'
import { botActivityState, botReplies, type BotSummaryInput } from '../../src/components/bots/bot-pinned-summary'
import { usePinnedSummaryModel } from '../../src/hooks/usePinnedSummaryModel'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { GitToolsPinnedSummary } from '../../src/components/git/GitToolsPinnedSummary'
import { renderToStaticMarkup } from 'react-dom/server'

function renderPinnedSummary(overrides: { botSummary?: BotSummaryInput; mobileShell?: boolean } = {}) {
  return renderToStaticMarkup(createElement(GitToolsPinnedSummary, { ...props, ...overrides }))
}

const bus = vi.hoisted(() => ({ emit: (() => {}) as (frame: unknown) => void, close: vi.fn() }))
vi.mock('@/lib/global-agent-sse-client', () => ({
  subscribeToAgentEvents: (notify: typeof bus.emit) => { bus.emit = notify; return bus.close },
  subscribeSseConnectionState: () => () => {},
}))
const sessionId = 'bot-one-live'
function fixture(): BotSummaryInput {
  return {
    bot: { id: 'one', name: '小墨', sessionId, heartbeat: { enabled: true, intervalMinutes: 30, nextRunAt: null } } as BotSummaryInput['bot'],
    snapshot: { messages: [], revision: 0 }, state: {}, openSettings: vi.fn(), showChat: vi.fn(),
  }
}
const user = (content: string) => ({ role: 'user', content, timestamp: 1 })
const reply = (text: string, timestamp: number) => ({ role: 'assistant', timestamp, stopReason: 'stop', content: [{ type: 'text', text }] })
const reflection = { botId: 'one', sessionId, id: 'r', status: 'running', stage: 'compare', revision: 1, startedAt: new Date(150).toISOString(), endedAt: null, trigger: 'manual', depth: 'light' } as const
const props = {
  todos: [], runningSubagentRuns: [], finishedSubagentRuns: [], expanded: true, mobileShell: true,
  onExpandedChange: vi.fn(), onOpenSubagentRun: vi.fn(), onOpenChanges: vi.fn(), onOpenCommitPush: vi.fn(),
  onCheckout: async () => {}, onCreated: vi.fn(), onOpenGraph: vi.fn(), initialAnchorRef: { current: null },
}
let root: Root
let host: HTMLDivElement
const request = vi.fn<typeof fetch>()
beforeEach(() => {
  applyAppLanguageFromSnapshot('zh')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', request.mockReset().mockResolvedValue(Response.json({ events: [] })))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  bus.close.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('Bot pinned summary', () => {
  it('keeps the idle bot entry without Git or tasks, without changing ordinary empty chats', () => {
    expect(renderPinnedSummary()).toBe('')
    const html = renderPinnedSummary({ botSummary: fixture(), mobileShell: true })
    expect(html).toContain('小墨')
    expect(html).toContain('待机')
    expect(html).toContain('下次心跳')
    expect(html).not.toContain('你离开后')
    expect(request).not.toHaveBeenCalled()
  })

  it('shows projects recorded from bot spawn in the pinned summary', () => {
    const input = fixture()
    input.managedProjects = [{ id: 'project-a', name: 'quickforge', path: 'C:/work/quickforge' }]
    const html = renderPinnedSummary({ botSummary: input, mobileShell: true })
    expect(html).toContain('管理中的项目')
    expect(html).toContain('quickforge')
  })

  it('minimizes into a live Bot capsule and restores without opening a second timeline', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const input = fixture()
    function Desktop() {
      const [expanded, setExpanded] = useState(false)
      return createElement(GitToolsPinnedSummary, { ...props, mobileShell: false, botSummary: input, expanded, onExpandedChange: setExpanded })
    }
    const render = () => root.render(createElement(Desktop))
    act(render)
    expect(request).not.toHaveBeenCalled()
    await act(async () => host.querySelector('button')!.click())
    const widget = host.querySelector<HTMLElement>('.quickforge-pinned-summary-widget')!
    expect(widget.dataset.mode).toBe('panel')
    act(() => widget.querySelector<HTMLButtonElement>('.quickforge-pinned-summary-panel button')!.click())
    expect(widget.dataset.mode).toBe('capsule')
    const capsule = widget.querySelector<HTMLButtonElement>('.quickforge-pinned-summary-capsule-main')!
    expect(capsule.textContent).toContain('待机')
    input.state.pendingAsk = { askId: 'a', questions: [{ question: '待回答' }] }
    act(render)
    expect(capsule.textContent).toContain('等你回复')
    act(() => capsule.click())
    expect(widget.dataset.mode).toBe('panel')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('opens the current execution in the right-side process inspector while the Bot is running', async () => {
    const input = fixture()
    input.state.isStreaming = true
    input.openProcess = vi.fn()
    await act(async () => root.render(createElement(GitToolsPinnedSummary, { ...props, botSummary: input })))

    const action = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('查看执行详情'))
    expect(action).toBeTruthy()
    act(() => action?.click())
    expect(input.openProcess).toHaveBeenCalledTimes(1)
  })

  it('prioritizes pending input, ignores foreign approvals and keeps the capsule aligned with the live state', () => {
    const input = fixture()
    const project = () => botActivityState(input, [], [], null, 0)
    Object.assign(input.bot.heartbeat, { lastError: 'timeout', consecutiveFailures: 3 })
    expect(project().capsule).toContain('连续失败 3 次')
    input.bot.heartbeat.enabled = false
    expect(project().capsule).toBe('待机 · 心跳已关闭')
    input.state.isStreaming = true
    input.state.pendingToolApproval = { sessionId: 'foreign', toolName: 'secret', args: {}, toolCallId: 'x' }
    expect(botActivityState(input, [], [{ status: 'in_progress', content: '生成反馈周报' }], null, 0).capsule).toBe('执行中')
    expect(botActivityState(input, [reflection], [], null, 0).capsule).toContain('自省中 · 核对工作记录')
    input.state.pendingToolApproval.sessionId = sessionId
    expect(project().hero.toolCallId).toBe('x')
    input.state.pendingAsk = { askId: 'a', questions: [{ question: '需要引用原话吗？' }] }
    expect(botActivityState(input, [reflection], [], null, 0).hero.text).toBe('需要引用原话吗？')
  })

  it('never exposes silent heartbeat content, tool arguments or a streaming turn, and preserves original artifact indexes', () => {
    const messages = [user('[心跳] auto'), reply('silent', 10), user('[心跳] auto'), reply('**[报告]** 已完成检查', 20),
      user('生成周报'), { role: 'toolResult', toolName: 'present_files', details: { files: ['tmp/week.pdf'] } },
      reply('工具调用前', 21), reply('**生成成功**', 22), user('more'), reply('partial', 23)] as unknown as AgentMessage[]
    expect(botReplies(messages, true)).toEqual([
      { time: 20, text: '已完成检查', files: [], target: { index: 3, timestamp: 20 } },
      { time: 22, text: '生成成功', files: ['week.pdf'], target: { index: 7, timestamp: 22 } },
    ])
  })

  it('shows every away result on demand, and never includes a new post-return reply in that section', async () => {
    const input = fixture()
    input.visit = { since: 100, returnedAt: 500 }
    input.snapshot.messages = [100, 200, 300, 400, 500, 600].flatMap(n => [user('prompt'), reply(`result-${n}`, n)]) as unknown as AgentMessage[]
    await act(async () => root.render(createElement(GitToolsPinnedSummary, { ...props, botSummary: input })))
    const away = Array.from(host.querySelectorAll('section')).find(node => node.textContent.includes('你离开后'))!
    expect(away.textContent).not.toContain('result-600')
    expect(host.textContent).toContain('result-600')
    expect(away.textContent).toContain('result-500')
    expect(away.textContent).not.toContain('result-200')
    act(() => Array.from(away.querySelectorAll('button')).find(el => el.textContent.includes('再显示'))!.click())
    for (const n of [200, 300, 400, 500]) expect(away.textContent).toContain(`result-${n}`)
    expect(away.textContent).not.toContain('result-100')
  })

  it('allows collapsing recent activity after partial or full expansion and repeating expand-collapse cycles', async () => {
    const input = fixture()
    input.snapshot.messages = Array.from({ length: 16 }, (_, idx) => idx + 1)
      .flatMap(n => [user(`prompt-${n}`), reply(`recent-${String(n).padStart(2, '0')}`, n * 100)]) as unknown as AgentMessage[]
    await act(async () => root.render(createElement(GitToolsPinnedSummary, { ...props, botSummary: input })))
    const section = () => Array.from(host.querySelectorAll('section')).find(node => node.textContent.includes('最近动态'))!
    const findButton = (text: string) => Array.from(section().querySelectorAll('button')).find(el => el.textContent.trim() === text)
    const activityButtons = () => Array.from(section().querySelectorAll('button')).filter(el => el.textContent.includes('recent-'))

    expect(activityButtons()).toHaveLength(3)
    expect(section().textContent).toContain('recent-16')
    expect(section().textContent).toContain('recent-14')
    expect(section().textContent).not.toContain('recent-13')
    expect(findButton('再显示 10 条')).toBeTruthy()
    expect(findButton('收起')).toBeUndefined()

    act(() => findButton('再显示 10 条')!.click())
    expect(activityButtons()).toHaveLength(13)
    expect(section().textContent).toContain('recent-04')
    expect(section().textContent).not.toContain('recent-03')
    expect(findButton('再显示 3 条')).toBeTruthy()
    expect(findButton('收起')).toBeTruthy()

    act(() => findButton('收起')!.click())
    expect(activityButtons()).toHaveLength(3)
    expect(section().textContent).toContain('recent-16')
    expect(section().textContent).not.toContain('recent-13')
    expect(section().textContent).not.toContain('recent-04')
    expect(findButton('再显示 10 条')).toBeTruthy()
    expect(findButton('收起')).toBeUndefined()

    act(() => findButton('再显示 10 条')!.click())
    act(() => findButton('再显示 3 条')!.click())
    expect(activityButtons()).toHaveLength(16)
    expect(section().textContent).toContain('recent-01')
    expect(findButton('再显示 3 条')).toBeUndefined()
    expect(findButton('收起')).toBeTruthy()

    act(() => findButton('收起')!.click())
    expect(activityButtons()).toHaveLength(3)
    expect(section().textContent).not.toContain('recent-01')
    expect(section().textContent).not.toContain('recent-13')
    expect(findButton('再显示 10 条')).toBeTruthy()
  })

  it('keeps collapse available when new items arrive after full expansion and isolates away-section collapse', async () => {
    const input = fixture()
    input.visit = { since: 100, returnedAt: 1600 }
    input.snapshot.messages = [
      ...Array.from({ length: 15 }, (_, idx) => (idx + 2) * 100).flatMap(t => [user('away'), reply(`away-${t}`, t)]),
      ...[1700, 1800, 1900, 2000, 2100].flatMap(t => [user('recent'), reply(`post-${t}`, t)]),
    ] as unknown as AgentMessage[]
    await act(async () => root.render(createElement(GitToolsPinnedSummary, { ...props, botSummary: input })))
    const sectionByTitle = (title: string) => Array.from(host.querySelectorAll('section')).find(node => node.querySelector('h3')?.textContent === title)!
    const findButton = (title: string, text: string) => Array.from(sectionByTitle(title).querySelectorAll('button')).find(el => el.textContent.trim() === text)

    act(() => findButton('最近动态', '再显示 2 条')!.click())
    expect(sectionByTitle('最近动态').textContent).toContain('post-1700')
    expect(findButton('最近动态', '收起')).toBeTruthy()

    input.snapshot = {
      revision: 1,
      messages: [
        ...input.snapshot.messages,
        ...[2200, 2300].flatMap(t => [user('recent'), reply(`post-${t}`, t)]),
      ] as unknown as AgentMessage[],
    }
    await act(async () => root.render(createElement(GitToolsPinnedSummary, { ...props, botSummary: { ...input } })))
    expect(findButton('最近动态', '再显示 2 条')).toBeTruthy()
    expect(findButton('最近动态', '收起')).toBeTruthy()
    expect(sectionByTitle('最近动态').textContent).not.toContain('post-1700')

    act(() => findButton('你离开后', '再显示 10 条')!.click())
    expect(sectionByTitle('你离开后').textContent).toContain('away-400')
    expect(findButton('你离开后', '再显示 2 条')).toBeTruthy()
    expect(findButton('你离开后', '收起')).toBeTruthy()

    act(() => findButton('你离开后', '收起')!.click())
    expect(sectionByTitle('你离开后').textContent).not.toContain('away-400')
    expect(sectionByTitle('最近动态').textContent).toContain('post-1900')
    expect(findButton('最近动态', '收起')).toBeTruthy()

    act(() => findButton('最近动态', '收起')!.click())
    expect(sectionByTitle('最近动态').textContent).not.toContain('post-1900')
    expect(findButton('最近动态', '再显示 4 条')).toBeTruthy()
  })

  it('shares the timeline with chat, ignores a stale GET after the live completion and keeps it alive when the summary closes', async () => {
    const old = Promise.withResolvers<Response>()
    request.mockReturnValueOnce(old.promise)
    function Chat() { return useBotReflectionTimeline('one', sessionId)[0]?.status ?? '' }
    const render = (show: boolean) => root.render(createElement('main', null, createElement(Chat), show && createElement(GitToolsPinnedSummary, { ...props, botSummary: fixture() })))
    await act(async () => render(true))
    const send = (event: object) => bus.emit({ type: 'bot_reflection_progress', botId: 'one', sessionId, reflection: event })
    act(() => send(reflection))
    expect(host.textContent).toContain('自省中')
    act(() => send({ ...reflection, status: 'done', revision: 4, mergedCount: 2, endedAt: new Date(210).toISOString() }))
    await act(async () => old.resolve(Response.json({ events: [reflection] })))
    expect(host.textContent).toContain('合并了 2 条重复记忆')
    expect(host.textContent).not.toContain('自省中')
    act(() => render(false))
    expect(host.textContent).toBe('done')
    expect(bus.close).not.toHaveBeenCalled()
    act(() => render(true))
    expect(request).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('合并了 2 条重复记忆')
  })

  it('rerenders on bot questions, turns and in-place message replacements but not token deltas', async () => {
    const input = fixture()
    let emit: (e: { type: string }) => void = () => {}
    const agent = { sessionId, state: { ...input.state, messages: [] as AgentMessage[], pendingToolCalls: new Set<string>() }, subscribe: (fn: typeof emit) => { emit = fn; return () => {} } }
    function Probe() {
      const model = usePinnedSummaryModel({ agent })
      return createElement(GitToolsPinnedSummary, { ...props, botSummary: { ...input, state: agent.state, snapshot: model.botMessages } })
    }
    await act(async () => root.render(createElement(Probe)))
    agent.state.pendingAsk = { askId: 'q', questions: [{ question: '问题内容' }] }
    act(() => emit({ type: 'message_update' }))
    expect(host.textContent).not.toContain('问题内容')
    act(() => emit({ type: 'ask_user_required' }))
    expect(host.textContent).toContain('问题内容')
    agent.state.pendingAsk = null
    act(() => emit({ type: 'ask_user_answered' }))
    expect(host.textContent).not.toContain('问题内容')
    agent.state.messages.push(reply('第一版', 200) as unknown as AgentMessage)
    act(() => emit({ type: 'agent_end' }))
    expect(host.textContent).toContain('第一版')
    agent.state.messages[0] = reply('第二版', 200) as unknown as AgentMessage
    act(() => emit({ type: 'messages_replaced' }))
    expect(host.textContent).toContain('第二版')
    expect(host.textContent).not.toContain('第一版')
  })
})
