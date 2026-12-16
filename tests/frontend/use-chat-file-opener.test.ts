// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useChatFileOpener } from '@/hooks/useChatFileOpener'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { resolveWorkspacePath } from '@/components/workspace/workspace-api'

vi.mock('@/components/workspace/workspace-api', () => ({
  resolveWorkspacePath: vi.fn(),
}))

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('useChatFileOpener', () => {
  let container: HTMLDivElement
  let root: Root
  const mockedResolveWorkspacePath = vi.mocked(resolveWorkspacePath)

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    mockedResolveWorkspacePath.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function mountOpener(options: {
    projectId?: string
    projectPath?: string
    requestWorkspaceInspector: (request: WorkspaceInspectorOpenRequestInput, scope?: WorkspaceInspectorRuntimeScope) => boolean
  }) {
    let opener!: (filePath: string, line?: number) => Promise<void>
    const scopeRef = { current: { scopeId: 'session-1', projectId: options.projectId } as WorkspaceInspectorRuntimeScope }
    const projectIdRef = { current: options.projectId }
    const requestIdRef = { current: 0 }

    function Harness() {
      const { openLocalFilePathFromChat } = useChatFileOpener({
        currentSessionId: 'session-1',
        currentToolProjectId: options.projectId,
        currentToolProjectPath: options.projectPath,
        addToast: vi.fn(),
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

    return { opener, scopeRef }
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
})
