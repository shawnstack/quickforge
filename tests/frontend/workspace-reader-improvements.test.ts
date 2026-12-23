import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle, deferred, flushPromises } from './helpers/hook-lifecycle'
import { createWorkspaceInspectorProjectGuard } from '../../src/components/workspace/workspace-inspector-tabs'
import type { ReaderTab, WorkspacePanelTab } from '../../src/components/workspace/workspace-inspector-tabs'
import type { GitFileDiffResponse, WorkspaceFileMetaResponse, WorkspaceFileResponse } from '../../src/components/workspace/workspace-types'
import { buildInlineDiffLines } from '../../src/components/workspace/inline-diff-lines'

const apiMocks = vi.hoisted(() => ({
  getCommandLog: vi.fn(),
  getGitFileDiff: vi.fn(),
  getWorkspaceFile: vi.fn(),
  getWorkspaceFileMeta: vi.fn(),
}))

const cacheMocks = vi.hoisted(() => ({
  readWorkspaceFileCache: vi.fn(),
  writeWorkspaceFileCache: vi.fn(),
  workspaceFileMatchesMeta: vi.fn((cached: { size?: number; mtimeMs?: number }, meta: { size?: number; mtimeMs?: number }) => (
    cached.size === meta.size && cached.mtimeMs === meta.mtimeMs
  )),
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const { reactMockWithRuntime } = await import('./helpers/hook-lifecycle')
  return reactMockWithRuntime(actual)
})
vi.mock('../../src/components/workspace/workspace-api', () => apiMocks)
vi.mock('../../src/lib/workspace-cache', () => cacheMocks)

import { useWorkspaceReader } from '../../src/components/workspace/useWorkspaceReader'

function filePayload(path: string, content: string, mtimeMs = 1, extra: Partial<WorkspaceFileResponse> = {}): WorkspaceFileResponse {
  return {
    path,
    content,
    size: content.length,
    mtimeMs,
    language: 'typescript',
    readonly: true,
    ...extra,
  }
}

function createHarness(initialTabs: WorkspacePanelTab[] = []) {
  const lifecycle = new HookLifecycle()
  const projectGuardRef = { current: createWorkspaceInspectorProjectGuard() }
  const openFileTabRef = { current: undefined as ((path: string, line?: number) => void) | undefined }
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

  const render = () => {
    const activePanelTab = panelTabs.find((tab) => tab.id === activePanelTabId)
    const activeReaderTab = activePanelTab?.readerTabs?.find((reader) => reader.id === activePanelTab.activeReaderTabId)
    return lifecycle.render(() => useWorkspaceReader({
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
  }

  render()

  return {
    render,
    unmount: () => lifecycle.unmount(),
    getPanelTabs: () => panelTabs,
    getReaderTab: (mode: 'file' | 'diff', filePath: string) => panelTabs
      .flatMap((tab) => tab.readerTabs || [])
      .find((reader) => reader.id === `${mode}:${filePath}`),
    openFileTab: (filePath: string, line?: number) => {
      const api = render()
      return api.openFileTab(filePath, line)
    },
    openDiffTab: (filePath: string) => {
      const api = render()
      return api.openDiffTab(filePath, false)
    },
    refreshActiveReader: () => {
      const api = render()
      return api.refreshActiveReader()
    },
  }
}

describe('useWorkspaceReader race protection and silent reopen', () => {
  let harness: ReturnType<typeof createHarness> | undefined

  beforeEach(() => {
    apiMocks.getCommandLog.mockReset()
    apiMocks.getGitFileDiff.mockReset()
    apiMocks.getWorkspaceFile.mockReset()
    apiMocks.getWorkspaceFileMeta.mockReset()
    cacheMocks.readWorkspaceFileCache.mockReset()
    cacheMocks.writeWorkspaceFileCache.mockReset()
    cacheMocks.readWorkspaceFileCache.mockResolvedValue(null)
  })

  afterEach(() => {
    harness?.unmount()
    harness = undefined
  })

  it('ignores a stale out-of-order file response when a newer refresh settles first', async () => {
    const staleFirst = deferred<WorkspaceFileResponse>()
    const freshSecond = deferred<WorkspaceFileResponse>()
    apiMocks.getWorkspaceFile
      .mockReturnValueOnce(staleFirst.promise)
      .mockReturnValueOnce(freshSecond.promise)

    harness = createHarness([{ id: 'files-0', kind: 'files' }])
    const firstOpen = harness.openFileTab('src/index.ts')
    await flushPromises()

    const refresh = harness.refreshActiveReader()
    freshSecond.resolve(filePayload('src/index.ts', 'const fresh = 2', 200))
    await refresh
    expect(harness.getReaderTab('file', 'src/index.ts')?.file?.content).toBe('const fresh = 2')

    staleFirst.resolve(filePayload('src/index.ts', 'const stale = 1', 100))
    await firstOpen
    expect(harness.getReaderTab('file', 'src/index.ts')?.file?.content).toBe('const fresh = 2')
  })

  it('reopens an already loaded file silently without flashing loading state and updates targetLine', async () => {
    const metaCheck = deferred<WorkspaceFileMetaResponse>()
    apiMocks.getWorkspaceFile.mockResolvedValueOnce(filePayload('src/app.ts', 'v1', 10))
    apiMocks.getWorkspaceFileMeta.mockReturnValueOnce(metaCheck.promise)

    harness = createHarness()
    await harness.openFileTab('src/app.ts')
    expect(harness.getReaderTab('file', 'src/app.ts')).toMatchObject({
      loading: false,
      file: { content: 'v1' },
    })

    const reopenPromise = harness.openFileTab('src/app.ts', 42)
    expect(harness.getReaderTab('file', 'src/app.ts')).toMatchObject({
      loading: false,
      targetLine: 42,
      targetLineNonce: 1,
      file: { content: 'v1' },
    })

    metaCheck.resolve({ path: 'src/app.ts', size: 2, mtimeMs: 10, language: 'typescript', readonly: true })
    await reopenPromise
    expect(apiMocks.getWorkspaceFile).toHaveBeenCalledTimes(1)
  })

  it('does not write binary files into the text cache', async () => {
    apiMocks.getWorkspaceFile.mockResolvedValueOnce(filePayload('assets/app.wasm', '', 50, { size: 128, binary: true }))

    harness = createHarness()
    await harness.openFileTab('assets/app.wasm')
    expect(harness.getReaderTab('file', 'assets/app.wasm')?.file?.binary).toBe(true)
    expect(cacheMocks.writeWorkspaceFileCache).not.toHaveBeenCalled()
  })

  it('ignores a stale out-of-order diff response when a newer refresh finishes first', async () => {
    const staleDiff = deferred<GitFileDiffResponse>()
    const freshDiff = deferred<GitFileDiffResponse>()
    apiMocks.getGitFileDiff
      .mockReturnValueOnce(staleDiff.promise)
      .mockReturnValueOnce(freshDiff.promise)

    harness = createHarness()
    const firstOpen = harness.openDiffTab('src/app.ts')
    const refresh = harness.refreshActiveReader()

    freshDiff.resolve({ path: 'src/app.ts', status: 'modified', oldContent: 'a', newContent: 'fresh', language: 'typescript' })
    await refresh
    expect(harness.getReaderTab('diff', 'src/app.ts')?.diff?.newContent).toBe('fresh')

    staleDiff.resolve({ path: 'src/app.ts', status: 'modified', oldContent: 'a', newContent: 'stale', language: 'typescript' })
    await firstOpen
    expect(harness.getReaderTab('diff', 'src/app.ts')?.diff?.newContent).toBe('fresh')
  })

  it('clears stale targetLine when reopening a file without a line number', async () => {
    apiMocks.getWorkspaceFile.mockResolvedValueOnce(filePayload('docs/guide.md', '# Guide\nline 2', 10, { language: 'markdown' }))
    apiMocks.getWorkspaceFileMeta.mockResolvedValue({ path: 'docs/guide.md', size: 14, mtimeMs: 10, language: 'markdown', readonly: true })

    harness = createHarness()
    await harness.openFileTab('docs/guide.md', 50)
    expect(harness.getReaderTab('file', 'docs/guide.md')).toMatchObject({
      targetLine: 50,
      targetLineNonce: 1,
    })

    await harness.openFileTab('docs/guide.md')
    expect(harness.getReaderTab('file', 'docs/guide.md')?.targetLine).toBeUndefined()
  })

  it('recognizes structured and legacy missing files without mislabeling unrelated failures', async () => {
    apiMocks.getWorkspaceFile
      .mockRejectedValueOnce(Object.assign(new Error('Gone'), { code: 'WORKSPACE_FILE_NOT_FOUND', status: 404 }))
      .mockRejectedValueOnce(new Error('File not found'))
      .mockRejectedValueOnce(Object.assign(new Error('Project not found'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { code: 'WORKSPACE_FILE_PERMISSION_DENIED', status: 403 }))

    harness = createHarness()
    const reader = () => harness?.getReaderTab('file', 'src/gone.ts')
    await harness.openFileTab('src/gone.ts')
    expect(reader()?.error).toEqual({ kind: 'file-not-found' })
    await harness.refreshActiveReader()
    expect(reader()?.error).toEqual({ kind: 'file-not-found' })
    await harness.refreshActiveReader()
    expect(reader()?.error).toBe('Project not found')
    await harness.refreshActiveReader()
    expect(reader()?.error).toBe('Permission denied')
  })

  it('retries a missing file without cache and ignores a late not-found after recovery', async () => {
    const late = deferred<WorkspaceFileResponse>()
    apiMocks.getWorkspaceFile
      .mockRejectedValueOnce(new Error('File not found'))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(filePayload('restored.ts', 'recovered'))
    harness = createHarness()
    await harness.openFileTab('restored.ts')
    const pending = harness.refreshActiveReader()
    expect(harness.getReaderTab('file', 'restored.ts')).toMatchObject({ loading: true, error: undefined })
    await harness.refreshActiveReader()
    late.reject(new Error('File not found'))
    await pending
    expect(cacheMocks.readWorkspaceFileCache).toHaveBeenCalledTimes(1)
    expect(harness.getReaderTab('file', 'restored.ts')).toMatchObject({ loading: false, error: undefined, file: { content: 'recovered' } })
  })

  it('sets loading=true and clears error when refreshing an errored file tab that retains stale file content', async () => {
    const retryRequest = deferred<WorkspaceFileResponse>()
    apiMocks.getWorkspaceFile
      .mockResolvedValueOnce(filePayload('src/flaky.ts', 'const v1 = 1', 10))
      .mockRejectedValueOnce(new Error('network blip'))
      .mockReturnValueOnce(retryRequest.promise)

    harness = createHarness()
    await harness.openFileTab('src/flaky.ts')
    await harness.refreshActiveReader()
    expect(harness.getReaderTab('file', 'src/flaky.ts')).toMatchObject({
      loading: false,
      error: 'network blip',
      file: { content: 'const v1 = 1' },
    })

    const retryPromise = harness.refreshActiveReader()
    expect(harness.getReaderTab('file', 'src/flaky.ts')).toMatchObject({
      loading: true,
      error: undefined,
    })

    retryRequest.resolve(filePayload('src/flaky.ts', 'const v2 = 2', 20))
    await retryPromise
    expect(harness.getReaderTab('file', 'src/flaky.ts')).toMatchObject({
      loading: false,
      error: undefined,
      file: { content: 'const v2 = 2' },
    })
  })
})

describe('buildInlineDiffLines prefix/suffix trimming', () => {
  it('computes a localized diff quickly on a 10,000-line file without hitting the cell limit', () => {
    const baseLines = Array.from({ length: 10_000 }, (_, index) => `const line_${index} = ${index}`)
    const nextLines = [...baseLines]
    nextLines[5_000] = 'const line_5000 = 999999'

    const diff = buildInlineDiffLines(baseLines.join('\n'), nextLines.join('\n'))
    expect(diff).toBeDefined()
    expect(diff?.filter((row) => row.kind === 'delete')).toEqual([
      { kind: 'delete', oldLine: 5001, text: 'const line_5000 = 5000' },
    ])
    expect(diff?.filter((row) => row.kind === 'add')).toEqual([
      { kind: 'add', newLine: 5001, text: 'const line_5000 = 999999' },
    ])
  })

  it('returns undefined when the changed middle region itself exceeds the cell limit', () => {
    const oldContent = Array.from({ length: 2100 }, (_, i) => `old-${i}`).join('\n')
    const newContent = Array.from({ length: 2100 }, (_, i) => `new-${i}`).join('\n')
    expect(buildInlineDiffLines(oldContent, newContent)).toBeUndefined()
  })
})
