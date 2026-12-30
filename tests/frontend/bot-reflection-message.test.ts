// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotReflectionMessage } from '../../src/components/chat/surface/BotReflectionMessage'
import type { ReflectionEvent } from '../../src/components/chat/surface/bot-reflection-events'
import { applyAppLanguageFromSnapshot, getAppLanguage } from '../../src/lib/i18n'
import { appCss } from '../helpers/app-css'

const run: ReflectionEvent = {
  id: 'run-1', botId: 'bot', sessionId: 'session', startedAt: '2026-12-21T10:00:00Z', endedAt: null,
  depth: 'deep', trigger: 'manual', stage: 'collect', status: 'running', revision: 1,
}
const done: ReflectionEvent = {
  ...run, stage: 'save', status: 'done', endedAt: '2026-12-21T10:00:16Z', revision: 6,
  messageCount: 18, scriptCount: 6, duplicateCount: 1, mergedCount: 2,
}
const language = getAppLanguage()
let host: HTMLElement
let root: Root
const toggle = () => host.querySelector('button')!
const detail = () => host.querySelector<HTMLElement>('[role="group"]')!
const result = () => host.querySelector('[role="status"]')!.textContent

function render(event: ReflectionEvent) {
  act(() => root.render(createElement(BotReflectionMessage, { event })))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  applyAppLanguageFromSnapshot('zh')
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  applyAppLanguageFromSnapshot(language)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('BotReflectionMessage', () => {
  it('只跟随真实阶段原地推进，计时不触发阶段变化，完成自动收起并停止计时', () => {
    vi.useFakeTimers({ now: Date.parse(run.startedAt) })
    render(run)
    const body = detail()
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(toggle().getAttribute('aria-controls')).toBe(body.id)
    expect(host.querySelector('time')?.dateTime).toBe(run.startedAt)
    expect(host.querySelector('.qf-user-message, .qf-assistant-message, [data-message-index]')).toBeNull()
    expect(body.querySelectorAll('li')).toHaveLength(5)
    act(() => vi.advanceTimersByTime(12000))
    expect(host.textContent).toContain('00:12')
    expect(body.querySelector('[aria-current="step"]')?.textContent).toContain('收集资料')
    expect(body.textContent).not.toContain('0 个脚本')
    render({ ...run, stage: 'analyze', messageCount: 18, revision: 3 })
    expect(detail()).toBe(body)
    expect(body.textContent).toContain('18 条对话节选')
    expect(body.querySelector('[aria-current="step"]')?.textContent).toContain('复盘心跳和脚本')
    expect(result()).toContain('正在排查')
    render(done)
    expect(vi.getTimerCount()).toBe(0)
    expect(host.textContent).toContain('00:16')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(detail()).toBeNull()
    expect(result()).toContain('合并了 2 条重复记忆')
    expect(result()).toContain('重复脚本：1')
    expect(result()).toContain('一键恢复')
  })

  it('手动收起后阶段更新不再打开；重新展开后保留阅读状态，只对本次自省生效', () => {
    render(run)
    act(() => toggle().click())
    render({ ...run, stage: 'organize', revision: 4 })
    expect(detail()).toBeNull()
    expect(result()).toContain('正在整理')
    act(() => toggle().click())
    const body = detail()
    render(done)
    expect(detail()).toBe(body)
    expect(body.textContent).toContain('6 个脚本')
    render({ ...done, id: 'another' })
    expect(detail()).toBeNull()
  })

  it.each(['focus', 'scroll', 'wheel', 'touchstart'])('%s 阅读时不跳动，不强制收起', (action) => {
    render(run)
    const body = detail()
    expect(body.tabIndex).toBe(0)
    act(() => {
      body.scrollTop = 20
      if (action === 'focus') body.focus()
      else body.dispatchEvent(new Event(action, { bubbles: true }))
    })
    render({ ...run, stage: 'save', revision: 5 })
    render(done)
    expect(detail()).toBe(body)
    expect(body.scrollTop).toBe(20)
    if (action === 'focus') expect(document.activeElement).toBe(body)
    act(() => toggle().click())
    expect(detail()).toBeNull()
  })

  it('内部跟随当前阶段的滚动不误判成手动阅读', () => {
    render(run)
    const body = detail()
    const last = body.querySelector('li:last-child')!
    vi.spyOn(last, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 12, 100, 20))
    render({ ...run, stage: 'save', revision: 5 })
    expect(body.scrollTop).toBe(32)
    act(() => { body.dispatchEvent(new Event('scroll')) })
    render(done)
    expect(detail()).toBeNull()
  })

  it('历史详情仅显示结构化事实和报告范围，详情补齐不打断阅读或展示模型原文', () => {
    render({ ...done, mergedCount: 0 })
    expect(detail()).toBeNull()
    expect(result()).toContain('未改动记忆')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    act(() => toggle().click())
    const body = detail()
    const history = {
      ...done, restored: true, summary: '私有原文', limited: ['不可信字段'],
      findings: { memory: '建议重写记忆', heartbeat: '思考过程', scripts: '建议删脚本', tasks: '私有任务', lessons: '私有记录' },
    }
    render(history)
    expect(detail()).toBe(body)
    expect(result()).toContain('已恢复自省前的快照')
    expect(body.textContent).toContain('查看整理明细')
    expect(body.textContent).toContain('部分资料不完整')
    expect(host.innerHTML).not.toMatch(/建议|思考过程|私有原文|私有任务|私有记录|不可信字段/)
    applyAppLanguageFromSnapshot('en')
    render(history)
    expect(host.textContent).toContain('Reflection complete')
    expect(result()).toContain('restored')
    expect(body.textContent).toContain('View cleanup details')
    expect(body.textContent).toContain('Manual · Deep')
  })

  it.each([
    ['unchanged', '没有新资料'], ['conflict', '已跳过改动'], ['failed', '自省失败'], ['interrupted', '优先处理对话'],
  ] as const)('终态 %s 明确说明结果，不将未执行步骤标成完成', (status, text) => {
    render({ ...done, status, stage: 'compare' })
    expect(result()).toContain(text)
    expect(result()).not.toContain('合并了')
    act(() => toggle().click())
    expect(detail().querySelector('li:last-child')?.textContent).toContain('未执行')
    expect(detail().textContent).not.toContain('自省记录与快照已保存')
  })

  it('仅主动展开明细才拉取改动文件、重复文件和行号，不展示原始记忆', async () => {
    const request = vi.fn(async () => Response.json({
      removedLines: [3],
      duplicates: [{ path: 'b.py', duplicateOf: 'a.py' }],
      changedFiles: [{ path: '.bot/heartbeat.md', action: 'modified', addedLines: 4, removedLines: 2 }],
    }))
    vi.stubGlobal('fetch', request)
    render({ ...done, changedFileCount: 1, toolCallCount: 4 })
    expect(result()).toContain('整理并修改了 1 个文件')
    act(() => toggle().click())
    expect(detail().textContent).toContain('4 次工具调用')
    expect(request).not.toHaveBeenCalled()
    await act(async () => {
      const evidence = host.querySelector('details')!
      evidence.open = true
      evidence.dispatchEvent(new Event('toggle'))
    })
    expect(request).toHaveBeenCalledOnce()
    expect(detail().textContent).toContain('.bot/heartbeat.md')
    expect(detail().textContent).toContain('+4 -2')
    expect(detail().textContent).toContain('b.py')
    expect(detail().textContent).toContain('a.py')
    expect(detail().textContent).toContain('重复行：3')
  })

  it('限制详情高度并在内部滚动，标题和折叠按钮留在外面', () => {
    render(run)
    expect(detail().contains(toggle())).toBe(false)
    const css = appCss.split('.quickforge-bot-reflection-body {')[1]?.split('}')[0]
    expect(css).toMatch(/max-height: min\(17rem, 36dvh\)/)
    expect(css).toContain('overflow: auto')
    expect(css).toContain('overscroll-behavior-x: contain')
  })
})
