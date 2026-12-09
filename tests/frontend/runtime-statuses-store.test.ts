import { beforeEach, describe, expect, it } from 'vitest'
import { useRuntimeStatusesStore } from '../../src/stores/runtime-statuses-store'

describe('runtimeStatusesStore', () => {
  beforeEach(() => {
    useRuntimeStatusesStore.setState({ statuses: {}, completedSessionIds: new Set() })
  })

  it('setStatuses 兼容直接赋值与函数式更新', () => {
    useRuntimeStatusesStore.getState().setStatuses({ 'session-1': 'running' })
    expect(useRuntimeStatusesStore.getState().statuses).toEqual({ 'session-1': 'running' })

    useRuntimeStatusesStore.getState().setStatuses((current) => ({ ...current, 'session-2': 'idle' }))
    expect(useRuntimeStatusesStore.getState().statuses).toEqual({
      'session-1': 'running',
      'session-2': 'idle',
    })

    useRuntimeStatusesStore.getState().setStatuses({})
    expect(useRuntimeStatusesStore.getState().statuses).toEqual({})
  })

  it('setCompletedSessionIds 兼容直接赋值与函数式更新（markSessionRead / agent_end 语义）', () => {
    useRuntimeStatusesStore.getState().setCompletedSessionIds(new Set(['session-1', 'session-2']))
    const current = useRuntimeStatusesStore.getState().completedSessionIds
    expect(current.has('session-1')).toBe(true)
    expect(current.has('session-2')).toBe(true)

    useRuntimeStatusesStore.getState().setCompletedSessionIds((prev) => {
      if (!prev.has('session-1')) return prev
      const next = new Set(prev)
      next.delete('session-1')
      return next
    })
    expect(useRuntimeStatusesStore.getState().completedSessionIds.has('session-1')).toBe(false)
    expect(useRuntimeStatusesStore.getState().completedSessionIds.has('session-2')).toBe(true)

    const before = useRuntimeStatusesStore.getState().completedSessionIds
    useRuntimeStatusesStore.getState().setCompletedSessionIds((prev) => prev)
    expect(useRuntimeStatusesStore.getState().completedSessionIds).toBe(before)
  })

  it('action 引用恒定，非 React 代码可经 getState() 直接调用', () => {
    const { setStatuses, setCompletedSessionIds } = useRuntimeStatusesStore.getState()
    setStatuses({ 'session-1': 'error' })
    setCompletedSessionIds(new Set(['session-1']))

    const next = useRuntimeStatusesStore.getState()
    expect(next.statuses).toEqual({ 'session-1': 'error' })
    expect(next.setStatuses).toBe(setStatuses)
    expect(next.setCompletedSessionIds).toBe(setCompletedSessionIds)
  })
})
