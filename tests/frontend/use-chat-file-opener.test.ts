// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { isAbsoluteLocalPath, useChatFileOpener } from '@/hooks/useChatFileOpener'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { openLocalFilesystemPath, resolveWorkspacePath, type GitWorktreeApiError } from '@/components/workspace/workspace-api'
import { openPresentationFromClick } from '@/components/workspace/workspace-presentation'

vi.mock('@/components/workspace/workspace-api', () => ({
  resolveWorkspacePath: vi.fn(),
  openLocalFilesystemPath: vi.fn(),
}))

vi.mock('@/components/workspace/workspace-presentation', () => ({
  openPresentationFromClick: vi.fn(),
}))

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useChatFileOpener', () => {
  let container: HTMLDivElement
  let root: Root
  const mockedResolveWorkspacePath = vi.mocked(resolveWorkspacePath)
  const mockedOpenLocalFilesystemPath = vi.mocked(openLocalFilesystemPath)
  const mockedOpenPresentationFromClick = vi.mocked(openPresentationFromClick)

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    mockedResolveWorkspacePath.mockReset()
    mockedOpenLocalFilesystemPath.mockReset()
    mockedOpenPresentationFromClick.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function mountOpener(options: {
    projectId?: string
    projectPath?: string
    addToast?: ReturnType<typeof vi.fn>
    requestWorkspaceInspector: (request: WorkspaceInspectorOpenRequestInput, scope?: WorkspaceInspectorRuntimeScope) => boolean
  }) {
    let opener!: (filePath: string, line?: number) => Promise<void>
    const addToast = options.addToast ?? vi.fn()
    const scopeRef = { current: { scopeId: 'session-1', projectId: options.projectId } as WorkspaceInspectorRuntimeScope }
    const projectIdRef = { current: options.projectId }
    const requestIdRef = { current: 0 }

    function Harness() {
      const { openLocalFilePathFromChat } = useChatFileOpener({
        currentSessionId: 'session-1',
        currentToolProjectId: options.projectId,
        currentToolProjectPath: options.projectPath,
        addToast,
        requestWorkspaceInspector: options.requestWorkspaceInspector,
        workspaceInspectorScopeRef: scopeRef,
        currentToolProjectIdRef: projectIdRef,
        chatFileRequestIdRef: requestIdRef,
      })
      opener = openLocalFilePathFromChat
      return null
    }

    act(() => {
      root.render(createElement(Harness))
    })

    return { opener, scopeRef, addToast }
  }

  it('工作区图片路径分流到 browser 图片预览，非图片文件继续打开 reader', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, scopeRef } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:\\quickforge',
      requestWorkspaceInspector,
    })

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'docs/screenshots/overview.png',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('docs/screenshots/overview.png')
    })

    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      {
        projectId: 'proj-1',
        kind: 'browser',
        url: 'D:/quickforge/docs/screenshots/overview.png',
      },
      scopeRef.current,
    )

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'src/index.ts',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('src/index.ts')
    })

    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      {
        projectId: 'proj-1',
        kind: 'reader',
        path: 'src/index.ts',
      },
      scopeRef.current,
    )
  })

  it('后发先到的路径解析胜出，晚到的旧响应不得覆盖当前打开结果', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:/quickforge',
      requestWorkspaceInspector,
    })

    const slowFirst = createDeferred<{ relativePath: string; exists: true; isDirectory: boolean }>()
    const fastSecond = createDeferred<{ relativePath: string; exists: true; isDirectory: boolean }>()
    mockedResolveWorkspacePath
      .mockReturnValueOnce(slowFirst.promise)
      .mockReturnValueOnce(fastSecond.promise)

    const p1 = opener('old.png')
    const p2 = opener('new.png')

    fastSecond.resolve({ relativePath: 'new.png', exists: true, isDirectory: false })
    await act(async () => {
      await p2
    })

    slowFirst.resolve({ relativePath: 'old.png', exists: true, isDirectory: false })
    await act(async () => {
      await p1
    })

    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(1)
    expect(requestWorkspaceInspector).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'browser',
        url: 'D:/quickforge/new.png',
      }),
      expect.anything(),
    )
  })

  it('解析路径末尾的 :line / :line:col / #L行号并透传给 reader 请求', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, scopeRef } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:/quickforge',
      requestWorkspaceInspector,
    })

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'src/App.tsx',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('src/App.tsx:42:7')
    })

    expect(mockedResolveWorkspacePath).toHaveBeenLastCalledWith('proj-1', 'src/App.tsx')
    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      {
        projectId: 'proj-1',
        kind: 'reader',
        path: 'src/App.tsx',
        line: 42,
      },
      scopeRef.current,
    )

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'docs/guide.md',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('docs/guide.md#L18')
    })

    expect(mockedResolveWorkspacePath).toHaveBeenLastCalledWith('proj-1', 'docs/guide.md')
    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      {
        projectId: 'proj-1',
        kind: 'reader',
        path: 'docs/guide.md',
        line: 18,
      },
      scopeRef.current,
    )

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'src/main.ts',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('src/main.ts', 99)
    })

    expect(mockedResolveWorkspacePath).toHaveBeenLastCalledWith('proj-1', 'src/main.ts')
    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      {
        projectId: 'proj-1',
        kind: 'reader',
        path: 'src/main.ts',
        line: 99,
      },
      scopeRef.current,
    )
  })

  it('项目外本机绝对路径在 resolve-path 403 后自动回退为本机直接打开，不报拦截错误', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, addToast } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:/quickforge',
      requestWorkspaceInspector,
    })

    const outsideError = Object.assign(
      new Error('Path is outside the selected project: C:/Users/xiaohao/Desktop/搜索词意图与搜索人数汇总分析.xlsx'),
      { status: 403, code: 'WORKSPACE_PATH_OUTSIDE_PROJECT' },
    ) as GitWorktreeApiError
    mockedResolveWorkspacePath.mockRejectedValueOnce(outsideError)
    mockedOpenLocalFilesystemPath.mockResolvedValueOnce({ ok: true, opened: 'file', mode: 'default-app' })

    await act(async () => {
      await opener('C:/Users/xiaohao/Desktop/搜索词意图与搜索人数汇总分析.xlsx')
    })

    expect(mockedOpenLocalFilesystemPath).toHaveBeenCalledWith('C:/Users/xiaohao/Desktop/搜索词意图与搜索人数汇总分析.xlsx')
    expect(requestWorkspaceInspector).not.toHaveBeenCalled()
    expect(addToast).not.toHaveBeenCalled()
  })

  it('项目内敏感路径 403 WORKSPACE_SENSITIVE_PATH 不得回退本机打开，保持工作区拦截', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, addToast } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:/quickforge',
      requestWorkspaceInspector,
    })

    const sensitiveError = Object.assign(
      new Error('Access to sensitive path is blocked: .env'),
      { status: 403, code: 'WORKSPACE_SENSITIVE_PATH' },
    ) as GitWorktreeApiError
    mockedResolveWorkspacePath.mockRejectedValueOnce(sensitiveError)

    await act(async () => {
      await opener('D:/quickforge/.env')
    })

    expect(mockedOpenLocalFilesystemPath).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ status: 'error', message: 'Access to sensitive path is blocked: .env' }))
  })

  it('无选中项目时，本机绝对路径直接走本机打开，相对路径仍提示需先选项目', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, addToast } = mountOpener({
      projectId: undefined,
      requestWorkspaceInspector,
    })

    mockedOpenLocalFilesystemPath.mockResolvedValueOnce({ ok: true, opened: 'file', mode: 'default-app' })
    await act(async () => {
      await opener('C:/Users/xiaohao/Desktop/分析.xlsx')
    })

    expect(mockedResolveWorkspacePath).not.toHaveBeenCalled()
    expect(mockedOpenLocalFilesystemPath).toHaveBeenCalledWith('C:/Users/xiaohao/Desktop/分析.xlsx')
    expect(addToast).not.toHaveBeenCalled()

    await act(async () => {
      await opener('src/App.tsx')
    })
    expect(addToast).toHaveBeenCalledTimes(1)
    expect(isAbsoluteLocalPath('C:/Users/demo/a.xlsx')).toBe(true)
    expect(isAbsoluteLocalPath('/Users/demo/a.xlsx')).toBe(true)
    expect(isAbsoluteLocalPath('\\\\server\\share\\a.xlsx')).toBe(false)
    expect(isAbsoluteLocalPath('//server/share/a.xlsx')).toBe(false)
    expect(isAbsoluteLocalPath('src/App.tsx')).toBe(false)
  })

  it('工作区内 Excel/PDF/DOCX 分流到 document 预览，PPTX 走演示文稿打开', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, scopeRef } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:/quickforge',
      requestWorkspaceInspector,
    })

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'reports/summary.xlsx',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('reports/summary.xlsx')
    })
    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      { projectId: 'proj-1', kind: 'document', path: 'reports/summary.xlsx', format: 'excel' },
      scopeRef.current,
    )

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'slides/deck.pptx',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('slides/deck.pptx')
    })
    expect(requestWorkspaceInspector).toHaveBeenLastCalledWith(
      { projectId: 'proj-1', kind: 'document', path: 'slides/deck.pptx', format: 'pptx' },
      scopeRef.current,
    )
    expect(mockedOpenPresentationFromClick).not.toHaveBeenCalled()

    mockedResolveWorkspacePath.mockResolvedValueOnce({
      relativePath: 'slides/legacy.ppt',
      exists: true,
      isDirectory: false,
    })
    await act(async () => {
      await opener('slides/legacy.ppt')
    })
    expect(mockedOpenPresentationFromClick).toHaveBeenCalledWith('proj-1', 'slides/legacy.ppt')
  })

  it('先发后到竞态：晚到的项目外回退失败不得弹出错误 toast 或干扰后发成功结果', async () => {
    const requestWorkspaceInspector = vi.fn().mockReturnValue(true)
    const { opener, addToast, scopeRef } = mountOpener({
      projectId: 'proj-1',
      projectPath: 'D:/quickforge',
      requestWorkspaceInspector,
    })

    const outsideError = Object.assign(
      new Error('Path is outside the selected project'),
      { status: 403, code: 'WORKSPACE_PATH_OUTSIDE_PROJECT' },
    ) as GitWorktreeApiError
    const slowLocalFallback = createDeferred<{ ok: true; opened: 'file' | 'directory'; mode: 'default-app' | 'file-manager' }>()
    const fastSecond = createDeferred<{ relativePath: string; exists: true; isDirectory: boolean }>()

    mockedResolveWorkspacePath
      .mockRejectedValueOnce(outsideError)
      .mockReturnValueOnce(fastSecond.promise)
    mockedOpenLocalFilesystemPath.mockReturnValueOnce(slowLocalFallback.promise)

    const p1 = opener('C:/Users/xiaohao/Desktop/missing.xlsx')
    await Promise.resolve()
    const p2 = opener('src/index.ts')

    fastSecond.resolve({ relativePath: 'src/index.ts', exists: true, isDirectory: false })
    await act(async () => {
      await p2
    })

    slowLocalFallback.reject(new Error('File not found'))
    await act(async () => {
      await p1
    })

    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(1)
    expect(requestWorkspaceInspector).toHaveBeenCalledWith(
      { projectId: 'proj-1', kind: 'reader', path: 'src/index.ts' },
      scopeRef.current,
    )
    expect(addToast).not.toHaveBeenCalled()
  })
})
