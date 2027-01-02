import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_STORED_TOASTS, useTaskToastsStore } from '../../src/stores/task-toasts-store'

describe('taskToastsStore', () => {
  beforeEach(() => {
    useTaskToastsStore.setState({ toasts: [] })
  })

  it('addToast 追加带 id/createdAt 的新 toast 并返回 id', () => {
    const before = Date.now()
    const id = useTaskToastsStore.getState().addToast({ sessionId: 's1', title: '任务完成', status: 'idle' })

    const { toasts } = useTaskToastsStore.getState()
    expect(toasts).toHaveLength(1)
    expect(toasts[0].id).toBe(id)
    expect(toasts[0].sessionId).toBe('s1')
    expect(toasts[0].title).toBe('任务完成')
    expect(toasts[0].createdAt).toBeGreaterThanOrEqual(before)
  })

  it('handleTaskComplete 附带后台任务来源、默认副文案标记与去重键', () => {
    useTaskToastsStore.getState().handleTaskComplete('s2', '后台任务失败', 'error')

    const { toasts } = useTaskToastsStore.getState()
    expect(toasts).toHaveLength(1)
    expect(toasts[0]).toMatchObject({
      sessionId: 's2',
      title: '后台任务失败',
      status: 'error',
      fallbackStatusMessage: true,
      dedupeKey: 'task:s2',
    })
    expect(toasts[0].source).toBeTruthy()
  })

  it('dedupeKey 命中时原地更新并保持同一 id、移至最新位', () => {
    const firstId = useTaskToastsStore.getState().addToast({
      title: '正在压缩上下文',
      tone: 'running',
      dedupeKey: 'compact:s1',
    })
    useTaskToastsStore.getState().addToast({ title: '普通提示', tone: 'success' })
    const secondId = useTaskToastsStore.getState().addToast({
      title: '上下文已压缩',
      tone: 'success',
      dedupeKey: 'compact:s1',
    })

    const { toasts } = useTaskToastsStore.getState()
    expect(secondId).toBe(firstId)
    expect(toasts).toHaveLength(2)
    expect(toasts[1]).toMatchObject({ id: firstId, title: '上下文已压缩', tone: 'success' })
  })

  it('超出容量上限时优先淘汰最旧的普通通知并保留错误通知', () => {
    useTaskToastsStore.getState().addToast({ title: '关键错误', tone: 'error' })
    for (let i = 0; i < MAX_STORED_TOASTS + 3; i += 1) {
      useTaskToastsStore.getState().addToast({ title: `普通-${i}`, tone: 'success' })
    }

    const { toasts } = useTaskToastsStore.getState()
    expect(toasts).toHaveLength(MAX_STORED_TOASTS)
    expect(toasts.some((item) => item.title === '关键错误')).toBe(true)
    expect(toasts.some((item) => item.title === '普通-0')).toBe(false)
    expect(toasts[toasts.length - 1].title).toBe(`普通-${MAX_STORED_TOASTS + 2}`)
  })

  it('dismissToast 按 id 移除目标且不影响其他 toast，clearToasts 清空全部', () => {
    useTaskToastsStore.getState().addToast({ sessionId: 'a', title: 'A', status: 'idle' })
    useTaskToastsStore.getState().addToast({ sessionId: 'b', title: 'B', status: 'error' })
    const firstId = useTaskToastsStore.getState().toasts[0].id

    useTaskToastsStore.getState().dismissToast(firstId)

    let { toasts } = useTaskToastsStore.getState()
    expect(toasts).toHaveLength(1)
    expect(toasts[0].sessionId).toBe('b')

    useTaskToastsStore.getState().clearToasts()
    toasts = useTaskToastsStore.getState().toasts
    expect(toasts).toHaveLength(0)
  })

  it('action 引用恒定，可直接经 getState() 在非 React 代码中调用', () => {
    const { addToast, dismissToast, handleTaskComplete, clearToasts } = useTaskToastsStore.getState()
    addToast({ sessionId: 'c', title: 'C', status: 'idle' })

    const next = useTaskToastsStore.getState()
    expect(next.addToast).toBe(addToast)
    expect(next.dismissToast).toBe(dismissToast)
    expect(next.handleTaskComplete).toBe(handleTaskComplete)
    expect(next.clearToasts).toBe(clearToasts)
  })
})
