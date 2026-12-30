// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotSettingsDialog } from '@/components/bots/BotDialogs'
import { BotReflectionSection } from '@/components/bots/BotReflectionSection'
import { BotMemorySection } from '@/components/bots/BotSettingsSections'
import type { BotReflectionReport, BotReflectionState, BotSummary } from '@/components/bots/bots-data'
import { t } from '@/lib/i18n'

const state: BotReflectionState = {
  settings: { enabled: false, time: '03:00', mode: 'review', nextRunAt: null, lastRunAt: null, lastStatus: null, revision: 4 },
  running: false,
  reports: [],
  nextCursor: null,
}
const report: BotReflectionReport = {
  id: 'r1', createdAt: '2026-01-01T01:00:00Z', depth: 'deep', trigger: 'manual', summary: 'Reflection A',
  findings: { memory: 'record', heartbeat: 'pulse', scripts: 'automation', tasks: 'todo', lessons: 'lesson' },
  scripts: [{ path: 'a.mjs', duplicateOf: 'b.mjs' }],
  limited: ['memory', 'scripts', 'heartbeat', 'worklog', 'messages', 'unknown'],
  proposal: { before: 'raw', after: 'merged', status: 'pending' },
}

function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => { resolve = done })
  return { promise, resolve }
}

function input(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Bot 自省与记忆草稿', () => {
  let root: Root
  let host: HTMLElement
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
  const onMemoryChange = vi.fn()
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find((el) => el.textContent === label)!
  const mergeSwitch = () => host.querySelector<HTMLButtonElement>(`[role=switch][aria-label="${t('botReflectionSafe')}"]`)!
  const showReflection = () => act(async () => root.render(createElement(BotReflectionSection, { botId: 'a/b', onMemoryChange })))
  const showDialog = (id: string) => act(async () => root.render(createElement(BotSettingsDialog, {
    bot: { id, name: id, heartbeat: {}, workspacePath: 'test' } as BotSummary,
    onClose: vi.fn(), onChanged: vi.fn(), onDeleted: vi.fn(),
  })))
  const showMemory = (refresh: number) => act(async () => root.render(createElement(BotMemorySection, { botId: 'bot', refresh, onError: vi.fn() })))
  const memory = () => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${t('botMemory')}"]`)!
  const jsonBody = (index: number) => JSON.parse(String(request.mock.calls[index][1].body))

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('fetch', request)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
    vi.resetAllMocks()
    vi.useRealTimers()
  })

  it('旧 GET 晚于 PATCH 返回时不回盖；只发送变更字段与 revision，409 重读最新设置', async () => {
    const stale = deferred()
    const enabled = { ...state, settings: { ...state.settings, revision: 5, enabled: true } }
    request.mockResolvedValueOnce(Response.json(state))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(Response.json(enabled))
      .mockResolvedValueOnce(Response.json({ error: 'conflict' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ...state, settings: { ...state.settings, revision: 6, time: '04:00' } }))
      .mockResolvedValueOnce(Response.json(state))
    await showReflection()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe('/api/bots/a%2Fb/reflection')
    expect(request.mock.calls[0][1].method).toBeUndefined()
    const toggle = host.querySelector<HTMLButtonElement>('[role=switch]')!
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t('refresh')}"]`)!.click())
    await act(async () => toggle.click())
    expect(request.mock.calls[2][1].method).toBe('PATCH')
    expect(jsonBody(2)).toEqual({ enabled: true, revision: 4 })
    await act(async () => stale.resolve(Response.json(state)))
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(onMemoryChange).not.toHaveBeenCalled()
    expect(mergeSwitch().getAttribute('aria-checked')).toBe('false')
    await act(async () => mergeSwitch().click())
    expect(jsonBody(3)).toEqual({ revision: 5, mode: 'safe' })
    expect(request.mock.calls[4][1].method).toBeUndefined()
    expect(mergeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(host.textContent).toContain(t('botReflectionChanged'))
    const time = host.querySelector('input')!
    expect(time.value).toBe('04:00')
    await act(async () => input(time, ''))
    expect(time.value).toBe('')
    expect(button(t('save')).disabled).toBe(true)
    await act(async () => input(time, '06:12'))
    await act(async () => button(t('save')).click())
    expect(jsonBody(5)).toEqual({ revision: 6, time: '06:12' })
  })

  it('自动合并与定时独立；切换模式不丢时间草稿，也不回放旧建议', async () => {
    const legacy = { ...state, reports: [report] }
    const safe = { ...legacy, settings: { ...state.settings, mode: 'safe', revision: 5 } }
    request.mockResolvedValueOnce(Response.json(legacy))
      .mockResolvedValueOnce(Response.json(safe))
      .mockResolvedValueOnce(Response.json({ ...legacy, settings: { ...state.settings, revision: 6 } }))
    await showReflection()
    expect(mergeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(host.querySelector('select')).toBeNull()
    const time = host.querySelector('input')!
    await act(async () => input(time, '06:12'))
    await act(async () => mergeSwitch().click())
    expect(mergeSwitch().getAttribute('aria-checked')).toBe('true')
    expect(host.textContent).toContain(t('botReflectionArchived'))
    expect(host.querySelector('details button')).toBeNull()
    await act(async () => mergeSwitch().click())
    expect(mergeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(time.value).toBe('06:12')
    expect(request.mock.calls.map(([, init]) => init.method)).toEqual([undefined, 'PATCH', 'PATCH'])
    expect(jsonBody(1)).toEqual({ revision: 4, mode: 'safe' })
    expect(jsonBody(2)).toEqual({ revision: 5, mode: 'review' })
    expect(onMemoryChange).not.toHaveBeenCalled()
  })

  it('手动调用一次，长任务期间禁用重复触发；历史页去重、保留当前报告、标出不完整来源和脚本重复项', async () => {
    const run = deferred()
    const latest = { ...report, id: 'r2', summary: 'Latest', suggestedNote: 'New suggestion', proposal: null }
    const older = { ...report, id: 'r0', summary: 'Older', proposal: { ...report.proposal, status: 'dismissed' } }
    request.mockResolvedValueOnce(Response.json(state)).mockReturnValueOnce(run.promise)
      .mockResolvedValueOnce(Response.json({ ...state, reports: [report, older] }))
    await showReflection()
    expect(host.textContent).toContain(t('botReflectionRunHint'))
    await act(async () => button(t('botReflectionRun')).click())
    expect(button(t('running')).disabled).toBe(true)
    expect(mergeSwitch().disabled).toBe(true)
    expect(host.textContent).toContain(t('botReflectionChat'))
    expect(request.mock.calls[1][1].method).toBe('POST')
    expect(jsonBody(1)).toEqual({ action: 'run' })
    await act(async () => run.resolve(Response.json({ ...state, reports: [latest, report], nextCursor: 'c/1' })))
    expect(onMemoryChange).toHaveBeenCalledTimes(1)
    await act(async () => button(t('botReflectionMore')).click())
    expect(request.mock.calls[2][0]).toBe('/api/bots/a%2Fb/reflection?cursor=c%2F1')
    expect(host.querySelectorAll('details')).toHaveLength(3)
    expect(Array.from(host.querySelectorAll('summary > span:first-of-type'), (el) => el.textContent)).toEqual(['Latest', 'Reflection A', 'Older'])
    expect(host.textContent).toContain(t('botReflectionSuggestedNote'))
    expect(host.textContent).toContain('New suggestion')
    for (const text of [t('botReflectionMemory'), t('botReflectionScripts'), t('botReflectionHeartbeat'), t('botReflectionWorklog'), t('botReflectionMessages'), 'unknown']) {
      expect(host.querySelector('summary')!.textContent).toContain(text)
    }
    expect(host.textContent).toContain(t('botReflectionDuplicate', { path: 'b.mjs' }))
    const history = host.querySelectorAll('details')
    expect(Array.from(history[1].querySelectorAll('pre'), (element) => element.textContent)).toEqual(['raw', 'merged'])
    expect(history[1].textContent).toContain(t('botReflectionArchived'))
    expect(history[2].textContent).toContain(t('botReflectionDismissed'))
    expect(host.querySelector('details button')).toBeNull()
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('已在运行时只轮询 GET，不再启动模型，结束后更新记忆', async () => {
    vi.useFakeTimers()
    request.mockResolvedValueOnce(Response.json({ ...state, running: true })).mockResolvedValueOnce(Response.json(state))
    await showReflection()
    expect(button(t('running')).disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(request.mock.calls.map(([, init]) => init.method)).toEqual([undefined, undefined])
    expect(onMemoryChange).toHaveBeenCalledOnce()
    expect(button(t('botReflectionRun')).disabled).toBe(false)
  })

  it('切换 Bot 隔离旧响应；自动合并后刷新干净记忆，恢复时保留新输入，不拿旧草稿覆盖新版本', async () => {
    const old = deferred()
    const writes: unknown[] = []
    const safe = { ...state, settings: { ...state.settings, mode: 'safe' } }
    let content = 'raw'
    request.mockImplementation(async (url, init) => {
      if (url.endsWith('/a/reflection')) return old.promise
      if (url.endsWith('/b/reflection')) {
        if (init.method !== 'POST') return Response.json(safe)
        const body = JSON.parse(String(init.body))
        writes.push(body)
        content = body.action === 'run' ? 'merged' : 'raw'
        return Response.json({ ...safe, reports: [{ ...report, proposal: { ...report.proposal, status: content === 'merged' ? 'applied' : 'restored' } }] })
      }
      if (url.endsWith('/memory')) return Response.json({ content, revision: content })
      if (url.endsWith('/heartbeat-template')) return Response.json({ content: '' })
      return Response.json({ bot: { id: url.split('/').pop() } })
    })
    await showDialog('a')
    await showDialog('b')
    await act(async () => old.resolve(Response.json(state)))
    expect(mergeSwitch().getAttribute('aria-checked')).toBe('true')
    expect(memory().value).toBe('raw')
    await act(async () => button(t('botReflectionRun')).click())
    expect(memory().value).toBe('merged')
    expect(host.textContent).toContain(t('botReflectionApplied'))
    await act(async () => input(memory(), 'editing...'))
    await act(async () => button(t('botReflectionRestore')).click())
    expect(writes).toEqual([{ action: 'run' }, { action: 'restore', reportId: 'r1' }])
    expect(host.textContent).toContain(t('botReflectionRestored'))
    expect(button(t('botReflectionRestore'))).toBeUndefined()
    expect(memory().value).toBe('editing...')
    expect(host.textContent).toContain(t('botMemoryConflict'))
    await act(async () => button(t('botMemoryReload')).click())
    expect(memory().value).toBe('raw')
  })

  it('刷新中的新输入和旧 GET 均不能抹去草稿；409 保留原稿，null 版本也显式提交', async () => {
    const old = deferred()
    const latest = deferred()
    const initial = { content: 'initial', revision: null }
    request.mockResolvedValueOnce(Response.json(initial)).mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
      .mockResolvedValueOnce(Response.json({ error: 'memory conflict' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ content: 'external', revision: 'new' }))
    await showMemory(0)
    await showMemory(1)
    await showMemory(2)
    await act(async () => input(memory(), 'unfinished'))
    await act(async () => latest.resolve(Response.json(initial)))
    await act(async () => old.resolve(Response.json({ content: 'stale', revision: 'old' })))
    expect(memory().value).toBe('unfinished')
    await act(async () => button(t('save')).click())
    expect(request.mock.calls[3][1].method).toBe('PUT')
    expect(jsonBody(3)).toEqual({ content: 'unfinished', expectedRevision: null })
    expect(memory().value).toBe('unfinished')
    expect(host.textContent).toContain(t('botMemoryConflict'))
    expect(button(t('save')).disabled).toBe(true)
  })

  it('保存过程中继续输入，旧保存完成不误标已保存，下一次使用新 revision', async () => {
    const saving = deferred()
    request.mockResolvedValueOnce(Response.json({ content: 'base', revision: 'v1' }))
      .mockReturnValueOnce(saving.promise)
      .mockResolvedValueOnce(Response.json({ content: 'first', revision: 'v2' }))
      .mockResolvedValueOnce(Response.json({ ok: true, revision: 'v3' }))
      .mockResolvedValueOnce(Response.json({ content: 'second', revision: 'v3' }))
    await showMemory(0)
    await act(async () => input(memory(), 'first'))
    await act(async () => button(t('save')).click())
    await act(async () => input(memory(), 'second'))
    await act(async () => saving.resolve(Response.json({ ok: true })))
    expect(memory().value).toBe('second')
    expect(host.textContent).not.toContain(t('saved'))
    await act(async () => button(t('save')).click())
    expect(jsonBody(1)).toEqual({ content: 'first', expectedRevision: 'v1' })
    expect(jsonBody(3)).toEqual({ content: 'second', expectedRevision: 'v2' })
    expect(host.textContent).toContain(t('saved'))
  })

  it('展示工作区多文件改动清单与工具调用次数，并支持无 MEMORY.md 变更时的整包快照恢复', async () => {
    const workspaceReport: BotReflectionReport = {
      ...report,
      id: 'r-snap',
      proposal: null,
      toolCalls: 5,
      snapshot: { status: 'applied', fileCount: 2 },
      workspaceChanges: [
        { path: '.bot/heartbeat.md', action: 'modified', addedLines: 3, removedLines: 1 },
        { path: 'scripts/old.py', action: 'deleted', addedLines: 0, removedLines: 10 },
      ],
    }
    const restoredReport: BotReflectionReport = {
      ...workspaceReport,
      snapshot: { status: 'restored', fileCount: 2 },
    }
    request
      .mockResolvedValueOnce(Response.json({ ...state, reports: [workspaceReport] }))
      .mockResolvedValueOnce(Response.json({ ...state, reports: [restoredReport] }))

    await showReflection()
    expect(host.textContent).toContain(t('botReflectionToolCalls', { count: '5' }))
    expect(host.textContent).toContain('.bot/heartbeat.md')
    expect(host.textContent).toContain('+3 -1')
    expect(host.textContent).toContain('scripts/old.py')
    const restoreBtn = button(t('botReflectionRestore'))
    expect(restoreBtn).toBeDefined()
    await act(async () => restoreBtn.click())
    expect(jsonBody(1)).toEqual({ action: 'restore', reportId: 'r-snap' })
    expect(host.textContent).toContain(t('botReflectionRestored'))
    expect(button(t('botReflectionRestore'))).toBeUndefined()
  })
})
