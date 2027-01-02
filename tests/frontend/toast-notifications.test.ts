// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  resolveToastDurationMs,
  resolveToastTone,
  ToastContainer,
  type ToastItem,
} from '@/components/ui/toast'

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) => (
    params ? `${key}:${JSON.stringify(params)}` : key
  ),
}))

describe('Toast notification P0-P2 behaviors', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
  })

  it('P0: maps all 5 tones cleanly and only falls back to task status copy when fallbackStatusMessage is true', () => {
    expect(resolveToastTone({ status: 'idle' })).toBe('success')
    expect(resolveToastTone({ status: 'error' })).toBe('error')
    expect(resolveToastTone({ status: 'aborted' })).toBe('warning')
    expect(resolveToastTone({ status: 'running' })).toBe('running')
    expect(resolveToastTone({ tone: 'info', status: 'idle' })).toBe('info')

    const toasts: ToastItem[] = [
      { id: 'op', title: '已切回主工作区', status: 'idle', createdAt: 1 },
      { id: 'task', sessionId: 's1', title: '后台会话', status: 'idle', fallbackStatusMessage: true, source: '后台任务', createdAt: 2 },
      { id: 'abort', title: '定时任务', status: 'aborted', fallbackStatusMessage: true, createdAt: 3 },
      { id: 'run', title: '压缩中', status: 'running', createdAt: 4 },
    ]

    act(() => {
      root.render(createElement(ToastContainer, { toasts, onClick: vi.fn(), onDismiss: vi.fn() }))
    })

    const opEl = container.querySelector('[data-variant="compact"][data-tone="success"]') as HTMLElement
    expect(opEl).not.toBeNull()
    expect(opEl.textContent).toContain('已切回主工作区')
    // 普通操作未传 message 不得误显「对话任务完成」
    expect(opEl.textContent).not.toContain('taskCompleted')

    const taskEl = container.querySelector('[data-variant="rich"][data-tone="success"]') as HTMLElement
    expect(taskEl).not.toBeNull()
    expect(taskEl.textContent).toContain('taskCompleted')
    expect(taskEl.textContent).toContain('后台任务')

    const abortEl = container.querySelector('[data-tone="warning"]') as HTMLElement
    expect(abortEl).not.toBeNull()
    expect(abortEl.textContent).toContain('processAborted')

    const runEl = container.querySelector('[data-tone="running"]') as HTMLElement
    expect(runEl).not.toBeNull()
    expect(runEl.querySelector('.animate-spin')).not.toBeNull()
  })

  it('P1: separates non-navigable static toasts from navigable session toasts and dismisses after navigation', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    const onDismiss = vi.fn()
    const toasts: ToastItem[] = [
      { id: 'static-empty', sessionId: '', title: '无会话提示', status: 'idle', createdAt: 1 },
      { id: 'static-current', sessionId: 'curr', title: '当前会话提示', status: 'idle', createdAt: 2 },
      { id: 'navigable', sessionId: 'other', title: '其他会话完成', status: 'idle', fallbackStatusMessage: true, createdAt: 3 },
    ]

    act(() => {
      root.render(createElement(ToastContainer, {
        toasts,
        activeSessionId: 'curr',
        onClick,
        onDismiss,
      }))
    })

    const items = Array.from(container.querySelectorAll<HTMLElement>('.quickforge-toast'))
    // 顺序倒序展示：navigable 在索引 0
    const navButtons = items[0].querySelectorAll('button')
    expect(navButtons).toHaveLength(2) // 主体可点按钮 + 关闭按钮

    // 当前会话与空 sessionId 均只有关闭按钮，避免虚假可点击态
    expect(items[1].querySelectorAll('button')).toHaveLength(1)
    expect(items[2].querySelectorAll('button')).toHaveLength(1)

    act(() => { (navButtons[0] as HTMLButtonElement).click() })
    expect(onClick).toHaveBeenCalledWith('other')
    act(() => { vi.advanceTimersByTime(150) })
    expect(onDismiss).toHaveBeenCalledWith('navigable')
  })

  it('P1: renders unified action slot (e.g. Skills Undo) and dismisses toast on click', () => {
    vi.useFakeTimers()
    const onUndo = vi.fn()
    const onDismiss = vi.fn()
    const toasts: ToastItem[] = [
      {
        id: 'skills-1',
        title: '已停用 3 项技能',
        tone: 'neutral',
        action: { label: '撤销', onClick: onUndo },
        createdAt: 1,
      },
    ]

    act(() => {
      root.render(createElement(ToastContainer, { toasts, onClick: vi.fn(), onDismiss }))
    })

    const actionBtn = container.querySelector('.quickforge-toast-action') as HTMLButtonElement
    expect(actionBtn).not.toBeNull()
    expect(actionBtn.textContent).toBe('撤销')

    act(() => { actionBtn.click() })
    expect(onUndo).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(150) })
    expect(onDismiss).toHaveBeenCalledWith('skills-1')
  })

  it('P1: differentiates durations, pauses timer on hover, resumes on leave, and cleans up timers on unmount', () => {
    vi.useFakeTimers()
    expect(resolveToastDurationMs({ tone: 'running' }, true)).toBe(0)
    expect(resolveToastDurationMs({ tone: 'error' }, true)).toBe(8000)
    expect(resolveToastDurationMs({ tone: 'success' }, true)).toBe(3200)
    expect(resolveToastDurationMs({ tone: 'success', message: 'detail' }, false)).toBe(5000)

    const onDismiss = vi.fn()
    const toasts: ToastItem[] = [
      { id: 'c1', title: '已切换分支', tone: 'success', createdAt: 1 },
      { id: 'r1', title: '正在执行', tone: 'running', createdAt: 2 },
    ]

    act(() => {
      root.render(createElement(ToastContainer, { toasts, onClick: vi.fn(), onDismiss }))
    })

    const stack = container.querySelector('.quickforge-toast-stack') as HTMLElement

    // 经过 2000ms 后鼠标移入，应暂停剩余 1200ms 倒计时
    act(() => { vi.advanceTimersByTime(2000) })
    act(() => { stack.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(container.firstElementChild?.getAttribute('data-paused')).toBe('true')

    act(() => { vi.advanceTimersByTime(10000) })
    expect(onDismiss).not.toHaveBeenCalled()

    // 鼠标移出后恢复剩余倒计时
    act(() => { stack.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    expect(container.firstElementChild?.getAttribute('data-paused')).toBe('false')

    act(() => { vi.advanceTimersByTime(1100) })
    expect(onDismiss).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(300) })
    expect(onDismiss).toHaveBeenCalledWith('c1')
    // running 通知不会自动消失
    expect(onDismiss).not.toHaveBeenCalledWith('r1')

    // 卸载后不得遗留定时器
    act(() => { root.unmount() })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('P1: collapses overflow toasts beyond 3 and expands with Clear all control', () => {
    const onClearAll = vi.fn()
    const toasts: ToastItem[] = Array.from({ length: 5 }, (_, i) => ({
      id: `t${i + 1}`,
      title: `通知 ${i + 1}`,
      tone: 'success' as const,
      createdAt: i + 1,
    }))

    act(() => {
      root.render(createElement(ToastContainer, {
        toasts,
        onClick: vi.fn(),
        onDismiss: vi.fn(),
        onClearAll,
      }))
    })

    const overflowPill = container.querySelector('.quickforge-toast-overflow-pill') as HTMLButtonElement
    expect(overflowPill).not.toBeNull()
    expect(overflowPill.textContent).toContain('toastMoreCount:{"count":2}')
    expect(container.querySelectorAll('.quickforge-toast--stacked-1')).toHaveLength(1)
    expect(container.querySelectorAll('.quickforge-toast--stacked-2')).toHaveLength(1)

    // 点击溢出胶囊展开全部并展示全部清空
    act(() => { overflowPill.click() })
    expect(container.querySelector('.quickforge-toast-overflow-pill')).toBeNull()
    const clearBtn = container.querySelector('.quickforge-toast-clear-btn') as HTMLButtonElement
    expect(clearBtn).not.toBeNull()
    act(() => { clearBtn.click() })
    expect(onClearAll).toHaveBeenCalledTimes(1)
  })
})
