import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle, deferred, flushPromises } from './helpers/hook-lifecycle'
import { createWorkspaceInspectorProjectGuard } from '../../src/components/workspace/workspace-inspector-tabs'
import type { ReaderTab, WorkspacePanelTab } from '../../src/components/workspace/workspace-inspector-tabs'
import type { CommandLogResponse } from '../../src/components/workspace/workspace-types'

const apiMocks = vi.hoisted(() => ({
  getCommandLog: vi.fn(),
  getGitFileDiff: vi.fn(),
  getWorkspaceFile: vi.fn(),
  getWorkspaceFileMeta: vi.fn(),
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const { reactMockWithRuntime } = await import('./helpers/hook-lifecycle')
  return reactMockWithRuntime(actual)
})
vi.mock('../../src/components/workspace/workspace-api', () => apiMocks)

import { useWorkspaceReader } from '../../src/components/workspace/useWorkspaceReader'

function commandLogPayload(path: string, content: string, mtimeMs = 1): CommandLogResponse {
  return {
    path,
    content,
    size: content.length,
    mtimeMs,
    language: 'text',
    readonly: true,
    totalLines: content.split('\n').length,
    truncated: false,
  }
}

function createHarness(initialTabs: WorkspacePanelTab[] = []) {
  const lifecycle = new HookLifecycle()
  const projectGuardRef = { current: createWorkspaceInspectorProjectGuard() }
  const openFileTabRef = { current: undefined as ((path: string) => void) | undefined }
  const openCommandLogTabRef = { current: undefined as ((logPath: string, logSessionId: string, label?: string) => void) | undefined }
  const openDocumentTabRef = { current: undefined as ((path: string, format: 'pdf' | 'docx' | 'excel' | 'pptx') => void) | undefined }
  const openDiffTabRef = { current: undefined as ((path: string, switchToChanges: boolean) => void) | undefined }

  let panelTabs: WorkspacePanelTab[] = initialTabs
  let activePanelTabId: string | undefined = initialTabs[0]?.id
  let nextTabIndex = 1

  const setPanelTabs = (update: WorkspacePanelTab[] | ((prev: WorkspacePanelTab[]) => WorkspacePanelTab[])) => {
    panelTabs = typeof update === 'function' ? update(panelTabs) : update
  }
  const setActivePanelTabId = (update: string | undefined | ((prev: string | undefined) => string | undefined)) => {
    activePanelTabId = typeof update === 'function' ? update(activePanelTabId) : update
  }
  const updatePanelTab = (id: string, updater: (tab: WorkspacePanelTab) => WorkspacePanelTab) => {
    setPanelTabs((prev) => prev.map((tab) => tab.id === id ? updater(tab) : tab))
  }
  const createReaderPanelTab = (readerTab: ReaderTab): WorkspacePanelTab => ({
    id: `reader-${nextTabIndex++}`,
    kind: 'reader',
    readerTabs: [readerTab],
    activeReaderTabId: readerTab.id,
  })
  const createPanelTab = (kind: WorkspacePanelTab['kind']): WorkspacePanelTab => ({
    id: `${kind}-${nextTabIndex++}`,
    kind,
  })
  const openPanelTab = (kind: 'files' | 'review' | 'terminal' | 'background-tasks' | 'browser' | 'side-chat') => {
    const created = createPanelTab(kind)
    setPanelTabs((prev) => [...prev, created])
    setActivePanelTabId(created.id)
    return created
  }

  let latestResult: ReturnType<typeof useWorkspaceReader> | undefined

  const render = () => {
    const activePanelTab = panelTabs.find((tab) => tab.id === activePanelTabId)
    const activeReaderTab = activePanelTab?.readerTabs?.find((reader) => reader.id === activePanelTab.activeReaderTabId)
    latestResult = lifecycle.render(() => useWorkspaceReader({
      projectId: 'project-a',
      projectGuardRef,
      panelTabs,
      setPanelTabs,
      setActivePanelTabId,
      activePanelTab,
      activeReaderTab,
      createPanelTab,
      createReaderPanelTab,
      openPanelTab,
      updatePanelTab,
      openFileTabRef,
      openCommandLogTabRef,
      openDocumentTabRef,
      openDiffTabRef,
    }))
    return latestResult
  }

  render()

  return {
    render,
    unmount: () => lifecycle.unmount(),
    getPanelTabs: () => panelTabs,
    getActivePanelTabId: () => activePanelTabId,
    setActivePanelTabId,
    getReaderTab: (logPath: string) => panelTabs
      .flatMap((tab) => tab.readerTabs || [])
      .find((reader) => reader.id === `file:${logPath}`),
    openCommandLogTab: (logPath: string, logSessionId: string, label?: string) => {
      render()
      return Promise.resolve(openCommandLogTabRef.current?.(logPath, logSessionId, label))
    },
    refreshActiveReader: () => {
      const api = render()
      return api.refreshActiveReader()
    },
  }
}

describe('useWorkspaceReader command-log reopen and race protection', () => {
  const logPath = 'C:\\Users\\test\\.quickforge\\logs\\commands\\run-1.log'
  let harness: ReturnType<typeof createHarness> | undefined

  beforeEach(() => {
    apiMocks.getCommandLog.mockReset()
    apiMocks.getGitFileDiff.mockReset()
    apiMocks.getWorkspaceFile.mockReset()
    apiMocks.getWorkspaceFileMeta.mockReset()
  })

  afterEach(() => {
    harness?.unmount()
    harness = undefined
  })

  it('reloads an already-open command-log tab instead of getting stuck in loading state', async () => {
    const first = deferred<CommandLogResponse>()
    const second = deferred<CommandLogResponse>()
    const third = deferred<CommandLogResponse>()
    apiMocks.getCommandLog
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)

    harness = createHarness([{ id: 'files-0', kind: 'files' }])

    const firstOpen = harness.openCommandLogTab(logPath, 'session-1', 'npm run test')
    expect(harness.getPanelTabs()).toHaveLength(2)
    const commandLogPanelId = harness.getPanelTabs()[1]?.id
    expect(harness.getActivePanelTabId()).toBe(commandLogPanelId)
    expect(harness.getReaderTab(logPath)?.loading).toBe(true)

    first.resolve(commandLogPayload(logPath, 'first output', 10))
    await firstOpen
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      sessionId: 'session-1',
      label: 'npm run test',
      file: { content: 'first output' },
    })

    harness.setActivePanelTabId('files-0')
    const secondOpen = harness.openCommandLogTab(logPath, 'session-2', 'npm run test --watch')
    expect(harness.getPanelTabs()).toHaveLength(2)
    expect(harness.getActivePanelTabId()).toBe(commandLogPanelId)
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: true,
      error: undefined,
      sessionId: 'session-2',
      label: 'npm run test --watch',
    })
    expect(apiMocks.getCommandLog).toHaveBeenCalledTimes(2)
    expect(apiMocks.getCommandLog).toHaveBeenLastCalledWith('session-2', logPath)

    second.resolve(commandLogPayload(logPath, 'second output', 20))
    await secondOpen
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      sessionId: 'session-2',
      label: 'npm run test --watch',
      file: { content: 'second output' },
    })

    const thirdOpen = harness.openCommandLogTab(logPath, 'session-2')
    expect(harness.getReaderTab(logPath)?.label).toBe('npm run test --watch')
    third.reject(new Error('log file rotated'))
    await thirdOpen
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: 'log file rotated',
      label: 'npm run test --watch',
    })
  })

  it('ignores a stale out-of-order resolve from an earlier command-log request', async () => {
    const first = deferred<CommandLogResponse>()
    const second = deferred<CommandLogResponse>()
    apiMocks.getCommandLog
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    harness = createHarness()

    const firstOpen = harness.openCommandLogTab(logPath, 'session-1', 'first run')
    const secondOpen = harness.openCommandLogTab(logPath, 'session-2', 'second run')
    expect(apiMocks.getCommandLog).toHaveBeenCalledTimes(2)

    second.resolve(commandLogPayload(logPath, 'fresh-v2', 20))
    await secondOpen
    await flushPromises()
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      file: { content: 'fresh-v2' },
    })

    first.resolve(commandLogPayload(logPath, 'stale-v1', 10))
    await firstOpen
    await flushPromises()
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      file: { content: 'fresh-v2' },
    })
  })

  it('ignores a stale out-of-order rejection from an earlier command-log request', async () => {
    const first = deferred<CommandLogResponse>()
    const second = deferred<CommandLogResponse>()
    apiMocks.getCommandLog
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    harness = createHarness()

    const firstOpen = harness.openCommandLogTab(logPath, 'session-1', 'first run')
    const secondOpen = harness.openCommandLogTab(logPath, 'session-2', 'second run')

    second.resolve(commandLogPayload(logPath, 'fresh-v2', 20))
    await secondOpen
    await flushPromises()

    first.reject(new Error('stale failure'))
    await firstOpen
    await flushPromises()
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      file: { content: 'fresh-v2' },
    })
  })

  it('shares out-of-order protection between reopen and refreshActiveReader', async () => {
    const initial = deferred<CommandLogResponse>()
    const reopen = deferred<CommandLogResponse>()
    const refresh = deferred<CommandLogResponse>()
    apiMocks.getCommandLog
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(reopen.promise)
      .mockReturnValueOnce(refresh.promise)

    harness = createHarness()

    const initialOpen = harness.openCommandLogTab(logPath, 'session-1', 'cmd')
    initial.resolve(commandLogPayload(logPath, 'initial-v0', 1))
    await initialOpen

    const reopenPromise = harness.openCommandLogTab(logPath, 'session-1', 'cmd')
    const refreshPromise = harness.refreshActiveReader()
    expect(apiMocks.getCommandLog).toHaveBeenCalledTimes(3)

    refresh.resolve(commandLogPayload(logPath, 'refreshed-v2', 30))
    await refreshPromise
    await flushPromises()
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      file: { content: 'refreshed-v2' },
    })

    reopen.resolve(commandLogPayload(logPath, 'stale-reopen-v1', 20))
    await reopenPromise
    await flushPromises()
    expect(harness.getReaderTab(logPath)).toMatchObject({
      loading: false,
      error: undefined,
      file: { content: 'refreshed-v2' },
    })
  })
})
