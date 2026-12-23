import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle } from './helpers/hook-lifecycle'

const mocks = vi.hoisted(() => ({
  confirmAndRunRuntimeUpdate: vi.fn(async () => true),
  desktop: false,
}))

vi.mock('react', async (importOriginal) => {
  const original = await importOriginal<typeof import('react')>()
  const { reactMockWithRuntime } = await import('./helpers/hook-lifecycle')
  return reactMockWithRuntime(original)
})
vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string>) => params ? [key, ...Object.values(params)].join(' ') : key,
  getDateLocale: () => 'en-US',
}))
vi.mock('@/lib/desktop-app', () => ({ isDesktopApp: () => mocks.desktop }))
vi.mock('@/hooks/useDesktopAutostart', () => ({
  useDesktopAutostart: () => ({
    loading: false,
    saving: false,
    failed: false,
    state: { supported: false, openAtLogin: false },
    setEnabled: vi.fn(),
  }),
}))
vi.mock('@/storage', () => ({
  getAppStorage: () => ({
    settings: {
      get: async () => null,
      set: async () => {},
    },
  }),
}))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showConfirm: vi.fn(async () => true) }))
vi.mock('@/lib/update-runner', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/update-runner')>()
  return {
    ...original,
    confirmAndRunRuntimeUpdate: mocks.confirmAndRunRuntimeUpdate,
  }
})

import { checkRuntimeUpdates, useUpdateCheck } from '../../src/hooks/useUpdateCheck'
import { getAppStorage } from '../../src/storage'
import { AboutSettingsTab } from '../../src/components/settings/tabs/AboutSettingsTab'
import {
  INITIAL_UPDATE_ACTION_STATE,
  INITIAL_UPDATE_CHECK_RESULT,
  useUpdateCheckStore,
} from '../../src/stores/update-check-store'

type TestNode = ReactElement<Record<string, unknown> & { children?: unknown }>

function collectNodes(tree: unknown): TestNode[] {
  if (Array.isArray(tree)) return tree.flatMap(collectNodes)
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  const node = tree as TestNode
  return [node, ...collectNodes(node.props.children)]
}

function textOf(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  return tree && typeof tree === 'object' && 'props' in tree
    ? textOf((tree as TestNode).props.children)
    : ''
}

let lifecycle = new HookLifecycle()

beforeEach(() => {
  mocks.confirmAndRunRuntimeUpdate.mockClear()
  mocks.desktop = false
  useUpdateCheckStore.setState({
    result: INITIAL_UPDATE_CHECK_RESULT,
    action: INITIAL_UPDATE_ACTION_STATE,
    checkSeq: 0,
  })
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (String(input).startsWith('/api/system/about')) {
      return new Response(JSON.stringify({
        name: 'quickforge',
        version: '2.3.1',
        repositoryUrl: 'https://github.com/shawnstack/quickforge',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({
      ok: true,
      bootId: 'boot-1',
      restartSupported: true,
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
})

afterEach(() => {
  lifecycle.unmount()
  lifecycle = new HookLifecycle()
  vi.unstubAllGlobals()
})

async function flushAsync() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('AboutSettingsTab shared update state', () => {
  it('侧栏重试和关于页使用同一确认动作与版本信息，不直接发送安装请求', async () => {
    useUpdateCheckStore.setState({
      result: { status: 'done', currentVersion: '2.3.1', latestVersion: '2.4.0', updateAvailable: true },
      action: { phase: 'error', error: 'offline' },
    })
    const sidebar = lifecycle.render(() => useUpdateCheck({ current: getAppStorage() }, false))
    await sidebar.startUpdate()
    expect(mocks.confirmAndRunRuntimeUpdate).toHaveBeenCalledWith({ currentVersion: '2.3.1', latestVersion: '2.4.0' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('桌面版通过下载页更新，不触发 npm 检查或安装', async () => {
    mocks.desktop = true
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    lifecycle.render(() => AboutSettingsTab({ active: true }))
    await flushAsync()
    const rendered = lifecycle.render(() => collectNodes(AboutSettingsTab({ active: true })))
    const download = rendered.find((node) => node.type === 'button' && textOf(node) === 'openDesktopReleases')
    ;(download?.props.onClick as () => void)()
    expect(open).toHaveBeenCalledWith(expect.stringContaining('/releases/latest'), '_blank', 'noopener,noreferrer')
    expect(mocks.confirmAndRunRuntimeUpdate).not.toHaveBeenCalled()
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/system/update'))).toBe(false)
  })

  it.each(['ok', 'error'])('启动检查先发后到（%s），不能覆盖手动结果、错误提示或最后检查时间', async (status) => {
    const storage = getAppStorage()
    const write = vi.spyOn(storage.settings, 'set')
    let finish!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => { finish = resolve })
    vi.mocked(fetch).mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json({
      status: 'ok', currentVersion: '2.3.1', latestVersion: '2.5.0', updateAvailable: true,
    }))
    const startup = checkRuntimeUpdates(storage, 'startup')
    await checkRuntimeUpdates(storage, 'manual')
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/system/update/check', '/api/system/update/check?force=1',
    ])
    const fresh = useUpdateCheckStore.getState().result
    expect(fresh).toMatchObject({ status: 'done', latestVersion: '2.5.0', updateAvailable: true })
    finish(Response.json({ status, latestVersion: '2.4.0', updateAvailable: false, checkError: 'stale' }))
    await startup
    expect(useUpdateCheckStore.getState().result).toBe(fresh)
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith('update-check-settings', expect.objectContaining({ lastCheckAt: fresh.checkedAt }))
  })

  it('忽略版本只收起侧栏，不影响手动更新，新版本仍然提示', async () => {
    const storage = getAppStorage()
    vi.spyOn(storage.settings, 'get').mockResolvedValue({ ignoredVersion: '2.4.0' })
    for (const latestVersion of ['2.4.0', '2.5.0']) {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: 'ok', latestVersion, updateAvailable: true }))
      await checkRuntimeUpdates(storage, 'manual')
      expect(useUpdateCheckStore.getState().result).toMatchObject({
        latestVersion, hasNewerVersion: true, updateAvailable: latestVersion !== '2.4.0',
      })
    }
  })

  it('复用启动检查结果：无需再次点击检查更新即可展示新版本并启用立即更新按钮', async () => {
    useUpdateCheckStore.setState({
      result: {
        status: 'done',
        currentVersion: '2.3.1',
        latestVersion: '2.4.0',
        updateAvailable: false,
        hasNewerVersion: true,
      },
      action: INITIAL_UPDATE_ACTION_STATE,
      checkSeq: 1,
    })

    lifecycle.render(() => collectNodes(AboutSettingsTab({ active: true })))
    await flushAsync()
    const rendered = lifecycle.render(() => collectNodes(AboutSettingsTab({ active: true })))

    const status = rendered.find((node) => node.props.role === 'status')
    expect(textOf(status)).toContain('2.3.1')
    expect(textOf(status)).toContain('2.4.0')

    const updateBtn = rendered.find(
      (node) => node.type === 'button' && textOf(node) === 'updateRuntimeNow',
    )
    expect(updateBtn).toBeDefined()
    expect(updateBtn?.props.disabled).toBe(false)

    await (updateBtn?.props.onClick as () => Promise<void>)()
    expect(mocks.confirmAndRunRuntimeUpdate).toHaveBeenCalledWith({
      currentVersion: '2.3.1',
      latestVersion: '2.4.0',
    })
  })

  it('外层更新失败后进入关于页，直接展示错误详情与日志文件路径', async () => {
    useUpdateCheckStore.setState({
      result: {
        status: 'done',
        currentVersion: '2.3.1',
        latestVersion: '2.4.0',
        updateAvailable: true,
        hasNewerVersion: true,
      },
      action: {
        phase: 'error',
        error: 'disk full',
        logFile: '/tmp/quickforge-update.log',
      },
      checkSeq: 1,
    })

    lifecycle.render(() => collectNodes(AboutSettingsTab({ active: true })))
    await flushAsync()
    const rendered = lifecycle.render(() => collectNodes(AboutSettingsTab({ active: true })))

    const alertNode = rendered.find((node) => node.props.role === 'alert')
    expect(alertNode).toBeDefined()
    expect(textOf(alertNode)).toContain('disk full')
    const retry = rendered.find((node) => node.type === 'button' && textOf(node) === 'retry')
    ;(retry?.props.onClick as () => void)()
    expect(mocks.confirmAndRunRuntimeUpdate).toHaveBeenCalledWith({ currentVersion: '2.3.1', latestVersion: '2.4.0' })
    expect(rendered.some((node) => node.type === 'code' && textOf(node) === '/tmp/quickforge-update.log')).toBe(true)
  })
})
