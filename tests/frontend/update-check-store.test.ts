import { beforeEach, describe, expect, it } from 'vitest'
import {
  INITIAL_UPDATE_ACTION_STATE,
  INITIAL_UPDATE_CHECK_RESULT,
  useUpdateCheckStore,
} from '../../src/stores/update-check-store'

describe('updateCheckStore', () => {
  beforeEach(() => {
    useUpdateCheckStore.setState({
      result: INITIAL_UPDATE_CHECK_RESULT,
      action: INITIAL_UPDATE_ACTION_STATE,
      checkSeq: 0,
    })
  })

  it('初始 result 为 idle 且不提示更新', () => {
    expect(useUpdateCheckStore.getState().result).toEqual({ status: 'idle', updateAvailable: false })
    expect(useUpdateCheckStore.getState().action).toEqual({ phase: 'idle' })
  })

  it('setResult 兼容函数式更新（checking → done 流转）与直接赋值', () => {
    useUpdateCheckStore.getState().setResult((prev) => ({ ...prev, status: 'checking' }))
    expect(useUpdateCheckStore.getState().result.status).toBe('checking')

    useUpdateCheckStore.getState().setResult({
      status: 'done',
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
      updateAvailable: true,
    })
    expect(useUpdateCheckStore.getState().result).toEqual({
      status: 'done',
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
      updateAvailable: true,
    })

    useUpdateCheckStore.getState().setResult((prev) => ({ ...prev, status: 'error' }))
    expect(useUpdateCheckStore.getState().result).toMatchObject({ status: 'error', latestVersion: '1.1.0' })
  })

  it('setResult 支持 dismiss 语义：仅关闭提示，保留版本信息与 hasNewerVersion', () => {
    useUpdateCheckStore.getState().setResult({
      status: 'done',
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
      updateAvailable: true,
      hasNewerVersion: true,
    })

    useUpdateCheckStore.getState().setResult((prev) => ({ ...prev, updateAvailable: false }))

    const { result } = useUpdateCheckStore.getState()
    expect(result.updateAvailable).toBe(false)
    expect(result.hasNewerVersion).toBe(true)
    expect(result.latestVersion).toBe('1.1.0')
  })

  it('晚到的旧检查响应不得覆盖较新请求的结果', () => {
    const store = useUpdateCheckStore.getState()
    const staleSeq = store.nextCheckSeq()
    const freshSeq = store.nextCheckSeq()

    const freshCommitted = store.commitCheckResult(freshSeq, {
      status: 'done',
      currentVersion: '2.0.0',
      latestVersion: '2.2.0',
      updateAvailable: true,
      hasNewerVersion: true,
    })
    expect(freshCommitted).toBe(true)

    const staleCommitted = store.commitCheckResult(staleSeq, {
      status: 'done',
      currentVersion: '2.0.0',
      latestVersion: '2.1.0',
      updateAvailable: false,
      hasNewerVersion: false,
    })
    expect(staleCommitted).toBe(false)

    expect(useUpdateCheckStore.getState().result).toMatchObject({
      latestVersion: '2.2.0',
      updateAvailable: true,
      hasNewerVersion: true,
    })
  })

  it('setAction 与 resetAction 正确维护更新执行阶段', () => {
    const { setAction, resetAction } = useUpdateCheckStore.getState()
    setAction({ phase: 'restarting', message: 'restarting', logFile: '/tmp/update.log' })
    expect(useUpdateCheckStore.getState().action).toEqual({
      phase: 'restarting',
      message: 'restarting',
      logFile: '/tmp/update.log',
    })

    resetAction()
    expect(useUpdateCheckStore.getState().action).toEqual({ phase: 'idle' })
  })

  it('action 引用恒定，非 React 代码可经 getState() 直接调用', () => {
    const { setResult } = useUpdateCheckStore.getState()
    setResult((prev) => ({ ...prev, status: 'error' }))

    expect(useUpdateCheckStore.getState().result.status).toBe('error')
    expect(useUpdateCheckStore.getState().setResult).toBe(setResult)
  })
})
