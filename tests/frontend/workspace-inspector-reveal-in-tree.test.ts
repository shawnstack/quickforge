// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SideChatAgent } from '@/components/workspace/side-chat-agent'
import type { WorkspaceInspectorOpenRequest } from '@/components/workspace/workspace-types'

type CapturedSplitBodyProps = {
  navView: 'overview' | 'files' | 'changes'
  showNavigationPanel: boolean
  readerNavigationVisible: boolean
  setReaderNavigationVisible: (visible: boolean) => void
  onRevealInTree: (path: string) => void
  activeReaderTab?: { mode: string; path: string }
}

const revealPathSpy = vi.fn()
const capturedSplitBodies: CapturedSplitBodyProps[] = []

vi.mock('@/components/workspace/useWorkspaceTree', () => ({
  useWorkspaceTree: () => ({
    filter: '',
    setFilter: vi.fn(),
    trimmedFilter: '',
    treeState: { directories: {} },
    expandedPaths: new Set<string>(),
    displayedEntries: [],
    searchState: { query: '', status: 'idle', entries: [], truncated: false },
    treeRefreshing: false,
    loadTreeDirectory: vi.fn(async () => true),
    revealPath: revealPathSpy,
    toggleTreeDirectory: vi.fn(),
    runWorkspaceSearch: vi.fn(async () => true),
    refreshTree: vi.fn(async () => {}),
  }),
}))

vi.mock('@/components/workspace/workspace-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/workspace/workspace-api')>()
  return {
    ...actual,
    getGitStatus: vi.fn(async () => ({
      isGitRepository: true,
      branch: 'main',
      files: [{ path: 'src/demo.ts', status: 'modified', staged: false, unstaged: true }],
    })),
    getGitFileDiff: vi.fn(async (_projectId: string, path: string) => ({
      path,
      status: 'modified',
      oldContent: 'const a = 1\n',
      newContent: 'const a = 2\n',
    })),
    getWorkspaceFile: vi.fn(async (_projectId: string, path: string) => ({
      path,
      content: 'export const ok = true\n',
      size: 23,
      truncated: false,
      binary: false,
      mtimeMs: 1,
    })),
    getWorkspaceFileMeta: vi.fn(async () => ({ size: 23, mtimeMs: 1 })),
  }
})

vi.mock('@/components/workspace/WorkspaceInspectorHeader', () => ({
  WorkspaceInspectorHeader: () => createElement('div', { 'data-testid': 'mock-header' }),
}))

vi.mock('@/components/workspace/WorkspaceInspectorSplitBody', () => ({
  WorkspaceInspectorSplitBody: (props: CapturedSplitBodyProps) => {
    capturedSplitBodies.push(props)
    return createElement('div', {
      'data-testid': 'mock-split-body',
      'data-nav-view': props.navView,
      'data-show-nav': String(props.showNavigationPanel),
      'data-reader-nav-visible': String(props.readerNavigationVisible),
    })
  },
}))

import { WorkspaceInspector } from '@/components/workspace/WorkspaceInspector'

const project = {
  id: 'proj-reveal-test',
  name: 'QuickForge',
  path: '/repo/quickforge',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const dummySideChatAgent = {} as SideChatAgent

function latestSplitBody(): CapturedSplitBodyProps {
  const latest = capturedSplitBodies[capturedSplitBodies.length - 1]
  if (!latest) throw new Error('WorkspaceInspectorSplitBody 未渲染')
  return latest
}

describe('WorkspaceInspector revealFileInTree in review mode', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    window.localStorage.clear()
    revealPathSpy.mockClear()
    capturedSplitBodies.length = 0
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    window.localStorage.clear()
  })

  function renderInspector(request?: WorkspaceInspectorOpenRequest) {
    return act(async () => {
      root.render(createElement(WorkspaceInspector, {
        project,
        sessionId: 'sess-reveal-1',
        runtimeScopeId: 'scope-reveal-1',
        open: true,
        onOpenChange: vi.fn(),
        request,
        sideChatAgent: dummySideChatAgent,
        sideChatInputMemory: new Map(),
        sideChatRevision: 0,
        sideChatEnabled: false,
        onClearSideChat: vi.fn(),
      }))
      await Promise.resolve()
    })
  }

  it('switches navView from changes to files and reveals path when triggered from review diff', async () => {
    await renderInspector({
      id: 1,
      kind: 'review',
      view: 'changes',
      projectId: project.id,
      runtimeScopeId: 'scope-reveal-1',
    })
    await renderInspector({
      id: 2,
      kind: 'review',
      view: 'changes',
      path: 'src/demo.ts',
      projectId: project.id,
      runtimeScopeId: 'scope-reveal-1',
    })

    expect(latestSplitBody().activeReaderTab?.mode).toBe('diff')
    expect(latestSplitBody().navView).toBe('changes')
    expect(latestSplitBody().readerNavigationVisible).toBe(false)

    await act(async () => {
      latestSplitBody().onRevealInTree('src/demo.ts')
    })

    expect(revealPathSpy).toHaveBeenCalledWith('src/demo.ts')
    expect(latestSplitBody().readerNavigationVisible).toBe(true)
    expect(latestSplitBody().showNavigationPanel).toBe(true)
    expect(latestSplitBody().navView).toBe('files')

    await act(async () => {
      latestSplitBody().setReaderNavigationVisible(false)
    })
    await act(async () => {
      latestSplitBody().setReaderNavigationVisible(true)
    })
    expect(latestSplitBody().navView).toBe('changes')
  })

  it('switches navView from overview to files in review overview mode and resets on new review request', async () => {
    await renderInspector({
      id: 10,
      kind: 'review',
      view: 'review',
      projectId: project.id,
      runtimeScopeId: 'scope-reveal-1',
    })
    await renderInspector({
      id: 11,
      kind: 'review',
      view: 'review',
      path: 'src/overview.ts',
      projectId: project.id,
      runtimeScopeId: 'scope-reveal-1',
    })

    expect(latestSplitBody().navView).toBe('overview')

    await act(async () => {
      latestSplitBody().onRevealInTree('src/overview.ts')
    })

    expect(revealPathSpy).toHaveBeenCalledWith('src/overview.ts')
    expect(latestSplitBody().navView).toBe('files')
    expect(latestSplitBody().showNavigationPanel).toBe(true)

    await renderInspector({
      id: 12,
      kind: 'review',
      view: 'review',
      projectId: project.id,
      runtimeScopeId: 'scope-reveal-1',
    })
    expect(latestSplitBody().navView).toBe('overview')
  })

  it('keeps reader mode file tree navigation working normally when revealing path', async () => {
    await renderInspector({
      id: 20,
      kind: 'reader',
      path: 'src/plain.ts',
      projectId: project.id,
      runtimeScopeId: 'scope-reveal-1',
    })

    await act(async () => {
      latestSplitBody().setReaderNavigationVisible(false)
    })
    expect(latestSplitBody().readerNavigationVisible).toBe(false)

    await act(async () => {
      latestSplitBody().onRevealInTree('src/plain.ts')
    })

    expect(revealPathSpy).toHaveBeenCalledWith('src/plain.ts')
    expect(latestSplitBody().readerNavigationVisible).toBe(true)
    expect(latestSplitBody().navView).toBe('files')
  })
})
