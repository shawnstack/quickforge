import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearSettledUpdateNotice,
  clearUpdateError,
  confirmAndRunRuntimeUpdate,
  isUpdateInProgress,
  resetUpdateRunnerForTest,
  runRuntimeUpdate,
} from '../../src/lib/update-runner'
import {
  INITIAL_UPDATE_ACTION_STATE,
  INITIAL_UPDATE_CHECK_RESULT,
  useUpdateCheckStore,
} from '../../src/stores/update-check-store'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('update-runner', () => {
  beforeEach(() => {
    resetUpdateRunnerForTest()
    useUpdateCheckStore.setState({
      result: {
        ...INITIAL_UPDATE_CHECK_RESULT,
        status: 'done',
        currentVersion: '2.3.1',
        latestVersion: '2.4.0',
        updateAvailable: true,
        hasNewerVersion: true,
      },
      action: INITIAL_UPDATE_ACTION_STATE,
      checkSeq: 0,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetUpdateRunnerForTest()
  })

  it('默认浏览器 fetch 在更新 POST 和重启轮询时都不能把依赖对象当作 Window', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async function (this: unknown, input: RequestInfo | URL) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
      }
      calls.push(String(input))
      return calls.length === 1
        ? jsonResponse({ updateStarted: true, bootId: 'before' }, 202)
        : jsonResponse({ ok: true, bootId: 'after' })
    })
    let clock = 0
    const reload = vi.fn()
    const ok = await confirmAndRunRuntimeUpdate({
      confirmImpl: async () => true,
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      timeoutMs: 2000,
      reload,
    })
    expect(useUpdateCheckStore.getState().action.error).toBeUndefined()
    expect(ok).toBe(true)
    expect(calls).toEqual(['/api/system/update', '/api/health?updatePoll=1000'])
    expect(reload).toHaveBeenCalledOnce()
  })

  it('用户取消确认弹窗时不发起更新请求且状态保持 idle', async () => {
    const confirmImpl = vi.fn(async () => false)
    const fetchImpl = vi.fn<typeof fetch>()

    const ok = await confirmAndRunRuntimeUpdate({ confirmImpl, fetchImpl })

    expect(ok).toBe(false)
    expect(confirmImpl).toHaveBeenCalledTimes(1)
    expect(confirmImpl.mock.calls[0][0].title).toContain('2.4.0')
    expect(confirmImpl.mock.calls[0][0].description).toContain('2.3.1')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(useUpdateCheckStore.getState().action).toEqual({ phase: 'idle' })
  })

  it('确认后依次流转 updating → restarting → completed 并在 bootId 变化后自动刷新', async () => {
    const phases: string[] = []
    const unsubscribe = useUpdateCheckStore.subscribe((state) => {
      if (phases[phases.length - 1] !== state.action.phase) phases.push(state.action.phase)
    })

    let healthCalls = 0
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/system/update') {
        expect(init?.method).toBe('POST')
        expect((init?.headers as Record<string, string>)['x-quickforge-action']).toBe('update')
        return jsonResponse({
          updateStarted: true,
          bootId: 'boot-old',
          logFile: '/tmp/quickforge-update.log',
          currentVersion: '2.3.1',
          latestVersion: '2.4.0',
        }, 202)
      }
      healthCalls += 1
      if (healthCalls === 1) throw new Error('connection refused while restarting')
      if (healthCalls === 2) return jsonResponse({ ok: true, bootId: 'boot-old' })
      return jsonResponse({ ok: true, bootId: 'boot-new' })
    })

    let clock = 0
    const sleep = vi.fn(async (ms: number) => {
      clock += ms
    })
    const reload = vi.fn()
    const confirmImpl = vi.fn(async () => true)

    const ok = await confirmAndRunRuntimeUpdate({
      confirmImpl,
      fetchImpl,
      sleep,
      now: () => clock,
      reload,
      pollIntervalMs: 100,
      reloadDelayMs: 50,
    })

    unsubscribe()

    expect(ok).toBe(true)
    expect(phases).toEqual(['updating', 'restarting', 'completed'])
    expect(useUpdateCheckStore.getState().action.logFile).toBe('/tmp/quickforge-update.log')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('确认弹窗打开期间与更新进行中均防重入，不重复弹窗也不重复发 POST', async () => {
    let resolveConfirm!: (value: boolean) => void
    const confirmImpl = vi.fn(
      () => new Promise<boolean>((resolve) => {
        resolveConfirm = resolve
      }),
    )

    let resolveUpdateFetch!: (value: Response) => void
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise<Response>((resolve) => {
        resolveUpdateFetch = resolve
      }),
    )

    const firstCall = confirmAndRunRuntimeUpdate({ confirmImpl, fetchImpl })
    const secondWhileConfirming = confirmAndRunRuntimeUpdate({ confirmImpl, fetchImpl })
    expect(await secondWhileConfirming).toBe(false)
    expect(confirmImpl).toHaveBeenCalledTimes(1)

    resolveConfirm(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(isUpdateInProgress(useUpdateCheckStore.getState().action.phase)).toBe(true)
    const thirdWhileUpdating = confirmAndRunRuntimeUpdate({ confirmImpl, fetchImpl })
    const fourthDirectRun = runRuntimeUpdate({ fetchImpl })

    expect(confirmImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    resolveUpdateFetch(jsonResponse({ updateStarted: false, updated: true, currentVersion: '2.4.0', latestVersion: '2.4.0' }))

    expect(await firstCall).toBe(true)
    expect(await thirdWhileUpdating).toBe(true)
    expect(await fourthDirectRun).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(useUpdateCheckStore.getState().result.updateAvailable).toBe(false)
    expect(useUpdateCheckStore.getState().result.hasNewerVersion).toBe(false)
  })

  it('后端鉴权失败时进入 error 并翻译错误文案，且 clearUpdateError 只清除错误态', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ code: 'system_update_requires_auth', error: 'raw error' }, 403),
    )

    const ok = await runRuntimeUpdate({ fetchImpl })
    expect(ok).toBe(false)
    expect(useUpdateCheckStore.getState().action.phase).toBe('error')
    expect(useUpdateCheckStore.getState().action.error).not.toBe('raw error')

    clearUpdateError()
    expect(useUpdateCheckStore.getState().action).toEqual({ phase: 'idle' })

    useUpdateCheckStore.getState().setAction({ phase: 'restarting', message: 'restarting' })
    clearUpdateError()
    clearSettledUpdateNotice()
    expect(useUpdateCheckStore.getState().action.phase).toBe('restarting')
  })

  it('更新请求断线时给出可读提示，不能推断安装成功或自动重复 POST', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await runRuntimeUpdate({ fetchImpl })).toBe(false)
    expect(fetchImpl).toHaveBeenCalledOnce()
    const { action, result } = useUpdateCheckStore.getState()
    expect(action.phase).toBe('error')
    expect(action.error).toMatch(/QuickForge/)
    expect(result.updateAvailable).toBe(true)
  })

  it('空响应不能被当成已经是最新版本', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(''))
    expect(await runRuntimeUpdate({ fetchImpl })).toBe(false)
    const { action, result } = useUpdateCheckStore.getState()
    expect(action.phase).toBe('error')
    expect(result.updateAvailable).toBe(true)
  })

  it('等待重启超时时进入 error 并保留 logFile 供关于页查看', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === '/api/system/update') {
        return jsonResponse({
          updateStarted: true,
          bootId: 'boot-1',
          logFile: '/var/log/qf-update.log',
        }, 202)
      }
      return jsonResponse({ ok: true, bootId: 'boot-1' })
    })

    let clock = 0
    const ok = await runRuntimeUpdate({
      fetchImpl,
      sleep: async (ms) => {
        clock += ms
      },
      now: () => clock,
      timeoutMs: 300,
      pollIntervalMs: 100,
    })

    expect(ok).toBe(false)
    expect(useUpdateCheckStore.getState().action).toMatchObject({
      phase: 'error',
      logFile: '/var/log/qf-update.log',
    })
  })

  it('旧检查先发、更新完成、旧检查后到时，晚到响应不得用旧 updateAvailable 覆盖最新结果', async () => {
    const staleCheckSeq = useUpdateCheckStore.getState().nextCheckSeq()
    useUpdateCheckStore.getState().commitCheckResult(staleCheckSeq, (prev) => ({ ...prev, status: 'checking' }))

    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        updateStarted: false,
        updated: true,
        currentVersion: '2.4.0',
        latestVersion: '2.4.0',
      }),
    )

    const ok = await runRuntimeUpdate({ fetchImpl })
    expect(ok).toBe(true)
    expect(useUpdateCheckStore.getState().result.updateAvailable).toBe(false)
    expect(useUpdateCheckStore.getState().result.currentVersion).toBe('2.4.0')

    const staleCommitted = useUpdateCheckStore.getState().commitCheckResult(staleCheckSeq, {
      status: 'done',
      currentVersion: '2.3.1',
      latestVersion: '2.4.0',
      updateAvailable: true,
      hasNewerVersion: true,
    })

    expect(staleCommitted).toBe(false)
    expect(useUpdateCheckStore.getState().result.updateAvailable).toBe(false)
    expect(useUpdateCheckStore.getState().result.hasNewerVersion).toBe(false)
    expect(useUpdateCheckStore.getState().result.currentVersion).toBe('2.4.0')
  })

  it('completed 终态调用 clearSettledUpdateNotice 时回到 idle', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        updateStarted: false,
        updated: true,
        currentVersion: '2.4.0',
        latestVersion: '2.4.0',
      }),
    )

    const ok = await runRuntimeUpdate({ fetchImpl })
    expect(ok).toBe(true)
    expect(useUpdateCheckStore.getState().action.phase).toBe('completed')

    clearSettledUpdateNotice()
    expect(useUpdateCheckStore.getState().action).toEqual({ phase: 'idle' })
  })

  it('侧栏确认弹窗携带版本 badge 与忽略/详情辅助操作，点辅助操作时不触发更新', async () => {
    const onDismiss = vi.fn()
    const onOpenDetails = vi.fn()
    const fetchImpl = vi.fn<typeof fetch>()
    const confirmImpl = vi.fn(async (opts: Parameters<NonNullable<Parameters<typeof confirmAndRunRuntimeUpdate>[0]>['confirmImpl']>[0]) => {
      expect(opts.badge).toBe('2.3.1 → 2.4.0')
      expect(opts.detailAlert).toBeUndefined()
      expect(opts.secondaryActions).toHaveLength(2)
      opts.secondaryActions?.[0].onClick()
      return false
    })

    const ok = await confirmAndRunRuntimeUpdate({
      confirmImpl,
      fetchImpl,
      onDismiss,
      onOpenDetails,
    })

    expect(ok).toBe(false)
    expect(onDismiss).toHaveBeenCalledOnce()
    expect(onOpenDetails).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('失败态点击重试弹窗展示错误详情与查看详情/关闭提示辅助操作', async () => {
    useUpdateCheckStore.setState({
      action: { phase: 'error', error: 'ETIMEDOUT' },
    })
    const onOpenDetails = vi.fn()
    const onClearError = vi.fn()
    const fetchImpl = vi.fn<typeof fetch>()
    const confirmImpl = vi.fn(async (opts: Parameters<NonNullable<Parameters<typeof confirmAndRunRuntimeUpdate>[0]>['confirmImpl']>[0]) => {
      expect(opts.badge).toBe('2.3.1 → 2.4.0')
      expect(opts.detailAlert).toBe('ETIMEDOUT')
      expect(opts.secondaryActions).toHaveLength(2)
      opts.secondaryActions?.[1].onClick()
      return false
    })

    const ok = await confirmAndRunRuntimeUpdate({
      confirmImpl,
      fetchImpl,
      onOpenDetails,
      onClearError,
    })

    expect(ok).toBe(false)
    expect(onClearError).toHaveBeenCalledOnce()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
