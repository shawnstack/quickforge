// @vitest-environment jsdom
import { act, createElement, useEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectInfo } from '../../src/lib/types'
import type { WorkspaceFileResponse } from '../../src/components/workspace/workspace-types'

type MockModel = {
  uri: string
  lineCount: number
  decorations: Map<string, unknown>
  disposed: boolean
  getLineCount: () => number
  isDisposed: () => boolean
  deltaDecorations: (oldIds: string[], newDecs: unknown[]) => string[]
}

type MockEditorInstance = {
  getModel: () => MockModel | null
  setModel: (model: MockModel) => void
  saveViewState: () => { scrollTop: number }
  restoreViewState: (state: { scrollTop: number } | null) => void
  setScrollTop: (value: number) => void
  getScrollTop: () => number
  revealLineInCenter: ReturnType<typeof vi.fn>
  setPosition: ReturnType<typeof vi.fn>
  deltaDecorations: ReturnType<typeof vi.fn>
  getAction: ReturnType<typeof vi.fn>
}

const monacoHarness = vi.hoisted(() => ({
  monacoReady: true,
  deferMount: false,
  pendingMount: null as (() => void) | null,
  observedPaths: [] as string[],
  models: new Map<string, MockModel>(),
  activeEditor: null as MockEditorInstance | null,
  decCounter: 0,
  ensureLocalMonacoImpl: () => Promise.resolve(),
  ensureMonacoLanguageImpl: () => Promise.resolve(),
}))

function parseMonacoLikeUri(rawPath: string): string {
  const withoutFragment = rawPath.split('#')[0] ?? ''
  const withoutQuery = withoutFragment.split('?')[0] ?? ''
  return withoutQuery
}

function getOrCreateModel(rawPath: string, value: string): MockModel {
  const uri = parseMonacoLikeUri(rawPath)
  const existing = monacoHarness.models.get(uri)
  if (existing && !existing.disposed) {
    existing.lineCount = Math.max(1, value.split('\n').length)
    return existing
  }
  const model: MockModel = {
    uri,
    lineCount: Math.max(1, value.split('\n').length),
    decorations: new Map(),
    disposed: false,
    getLineCount: () => model.lineCount,
    isDisposed: () => model.disposed,
    deltaDecorations(oldIds, newDecs) {
      for (const id of oldIds) model.decorations.delete(id)
      const created: string[] = []
      for (const dec of newDecs) {
        const id = `dec-${++monacoHarness.decCounter}`
        model.decorations.set(id, dec)
        created.push(id)
      }
      return created
    },
  }
  monacoHarness.models.set(uri, model)
  return model
}

function createFakeEditor(initialModel: MockModel): MockEditorInstance {
  let currentModel: MockModel | null = initialModel
  let scrollTop = 0
  const editor: MockEditorInstance = {
    getModel: () => currentModel,
    setModel: (nextModel) => {
      if (currentModel !== nextModel) {
        currentModel = nextModel
        scrollTop = 0
      }
    },
    saveViewState: () => ({ scrollTop }),
    restoreViewState: (state) => {
      if (state) scrollTop = state.scrollTop
    },
    setScrollTop: (value) => {
      scrollTop = value
    },
    getScrollTop: () => scrollTop,
    revealLineInCenter: vi.fn((line: number) => {
      scrollTop = line * 20
    }),
    setPosition: vi.fn(),
    deltaDecorations: vi.fn((oldIds: string[], newDecs: unknown[]) => {
      if (!currentModel) return []
      return currentModel.deltaDecorations(oldIds, newDecs)
    }),
    getAction: vi.fn(() => undefined),
  }
  return editor
}

vi.mock('@monaco-editor/react', () => {
  function MockEditor({ path = '', value = '', onMount }: { path?: string; value?: string; onMount?: (editor: MockEditorInstance) => void }) {
    const lockedOnMountRef = useRef(onMount)
    const editorRef = useRef<MockEditorInstance | null>(null)
    const mountedRef = useRef(false)
    const initialPathRef = useRef(path)
    const initialValueRef = useRef(value)

    useEffect(() => {
      const mountNow = () => {
        if (mountedRef.current) return
        mountedRef.current = true
        const model = getOrCreateModel(initialPathRef.current, initialValueRef.current)
        const instance = createFakeEditor(model)
        editorRef.current = instance
        monacoHarness.activeEditor = instance
        lockedOnMountRef.current?.(instance)
      }
      if (monacoHarness.deferMount) {
        monacoHarness.pendingMount = mountNow
      } else {
        mountNow()
      }
      return () => {
        monacoHarness.pendingMount = null
        editorRef.current = null
      }
    }, [])

    useEffect(() => {
      monacoHarness.observedPaths.push(path)
      if (!editorRef.current) return
      const nextModel = getOrCreateModel(path, value)
      if (nextModel !== editorRef.current.getModel()) {
        editorRef.current.setModel(nextModel)
      }
    }, [path, value])

    return createElement('div', { 'data-testid': 'mock-monaco-editor', 'data-path': path })
  }

  function MockDiffEditor() {
    return createElement('div', { 'data-testid': 'mock-monaco-diff-editor' })
  }

  return {
    default: MockEditor,
    DiffEditor: MockDiffEditor,
  }
})

vi.mock('../../src/components/workspace/monaco-local', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/components/workspace/monaco-local')>()
  return {
    ...actual,
    isLocalMonacoReady: () => monacoHarness.monacoReady,
    ensureLocalMonaco: () => monacoHarness.ensureLocalMonacoImpl(),
    ensureMonacoLanguage: () => monacoHarness.ensureMonacoLanguageImpl(),
    syncQuickForgeMonacoTheme: (mode: 'light' | 'dark') => (mode === 'dark' ? 'quickforge-dark' : 'quickforge-light'),
  }
})

vi.mock('../../src/hooks/useAppTheme', () => ({
  useAppTheme: () => 'light',
}))

vi.mock('../../src/hooks/useCodeFontMetrics', () => ({
  useCodeFontMetrics: () => ({ fontSize: 13, lineHeight: 20 }),
}))

vi.mock('../../src/components/workspace/MarkdownReader', () => ({
  MarkdownReader: ({ mode, path }: { mode: string; path: string }) => createElement('div', { 'data-testid': 'mock-markdown-reader', 'data-mode': mode, 'data-path': path }),
}))

import { MonacoCodeViewer } from '../../src/components/workspace/MonacoCodeViewer'
import { MonacoDiffViewer } from '../../src/components/workspace/MonacoDiffViewer'
import { InlineReader } from '../../src/components/workspace/WorkspaceReaderPanel'
import { t } from '../../src/lib/i18n'

function makeFile(path: string, lines = 800): WorkspaceFileResponse {
  const content = Array.from({ length: lines }, (_, index) => `export const line_${index + 1} = ${index + 1}`).join('\n')
  return {
    path,
    content,
    size: content.length,
    mtimeMs: 1,
    language: 'typescript',
    readonly: true,
  }
}

function makeProject(id: string): ProjectInfo {
  return {
    id,
    name: id,
    path: `D:/${id}`,
    createdAt: 0,
    updatedAt: 0,
  }
}

describe('MonacoCodeViewer viewState, URI isolation, line reveal and error handling', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    monacoHarness.monacoReady = true
    monacoHarness.deferMount = false
    monacoHarness.pendingMount = null
    monacoHarness.observedPaths = []
    monacoHarness.models.clear()
    monacoHarness.activeEditor = null
    monacoHarness.decCounter = 0
    monacoHarness.ensureLocalMonacoImpl = () => Promise.resolve()
    monacoHarness.ensureMonacoLanguageImpl = () => Promise.resolve()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  const renderNode = async (node: ReturnType<typeof createElement>) => {
    await act(async () => {
      root?.render(node)
    })
  }

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
    vi.useRealTimers()
  })

  it('shows a localized missing-file state with the requested path, copy feedback and retry', async () => {
    const path = `docs/${'nested/'.repeat(15)}文件 #1.md`
    const onRefresh = vi.fn()
    const writeText = vi.fn().mockResolvedValue(undefined)
    const props = { path, mode: 'file' as const, navigationVisible: false, onNavigationVisibleChange: vi.fn(), onRefresh, allowExternalOpen: false }
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    try {
      await renderNode(createElement(InlineReader, { ...props, error: { kind: 'file-not-found' } }))
      const status = container.querySelector('[role="status"]')
      expect(status?.querySelector('h3')?.textContent).toBe(t('previewErrorNotFoundTitle'))
      expect(status?.textContent).toContain(t('previewErrorNotFoundDescription'))
      expect(status?.querySelector('code')?.textContent).toBe(path)
      const button = (label: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label)
      await act(async () => { button(t('copyPath'))?.click() })
      expect(writeText).toHaveBeenCalledWith(path)
      expect(button(t('copied'))).toBeDefined()
      button(t('retry'))?.click()
      expect(onRefresh).toHaveBeenCalledTimes(1)
      await renderNode(createElement(InlineReader, { ...props, loading: true }))
      expect(button(t('retry'))).toBeUndefined()
      expect(container.textContent).toContain(t('openingReader'))
      await renderNode(createElement(InlineReader, { ...props, error: 'Permission denied' }))
      expect(container.querySelector('[role="status"]')).toBeNull()
      expect(container.textContent).toContain('Permission denied')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('preserves file A scrollTop=500 when child Editor switches model before parent effect runs', async () => {
    const fileA = makeFile('src/issue1-alpha.ts')
    const fileB = makeFile('src/issue1-beta.ts')

    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language }))
    expect(monacoHarness.activeEditor).not.toBeNull()
    monacoHarness.activeEditor?.setScrollTop(500)
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(500)

    await renderNode(createElement(MonacoCodeViewer, { path: fileB.path, content: fileB.content, language: fileB.language }))
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(0)

    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language }))
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(500)
  })

  it('isolates URIs and viewState caches for special-character paths and same-named files across projects', async () => {
    const hashA = makeFile('docs/v1#a.ts')
    const hashB = makeFile('docs/v1#b.ts')
    const proj1 = makeProject('proj-alpha')
    const proj2 = makeProject('proj-beta')
    const pkg = makeFile('package.json', 200)
    const noop = () => undefined

    await renderNode(createElement(InlineReader, { project: proj1, path: hashA.path, mode: 'file', file: hashA, navigationVisible: true, onNavigationVisibleChange: noop }))
    const uriHashA = monacoHarness.observedPaths.at(-1) ?? ''
    monacoHarness.activeEditor?.setScrollTop(320)

    await renderNode(createElement(InlineReader, { project: proj1, path: hashB.path, mode: 'file', file: hashB, navigationVisible: true, onNavigationVisibleChange: noop }))
    const uriHashB = monacoHarness.observedPaths.at(-1) ?? ''

    expect(parseMonacoLikeUri(uriHashA)).not.toBe(parseMonacoLikeUri(uriHashB))
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(0)

    await renderNode(createElement(InlineReader, { project: proj1, path: pkg.path, mode: 'file', file: pkg, navigationVisible: true, onNavigationVisibleChange: noop }))
    const uriPkgProj1 = monacoHarness.observedPaths.at(-1) ?? ''
    monacoHarness.activeEditor?.setScrollTop(450)

    await renderNode(createElement(InlineReader, { project: proj2, path: pkg.path, mode: 'file', file: pkg, navigationVisible: true, onNavigationVisibleChange: noop }))
    const uriPkgProj2 = monacoHarness.observedPaths.at(-1) ?? ''

    expect(uriPkgProj1).not.toBe(uriPkgProj2)
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(0)

    await renderNode(createElement(InlineReader, { project: proj1, path: pkg.path, mode: 'file', file: pkg, navigationVisible: true, onNavigationVisibleChange: noop }))
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(450)
  })

  it('does not re-jump to a consumed targetLine when switching away and back to the tab', async () => {
    const fileA = makeFile('src/issue2-sticky-a.ts', 600)
    const fileB = makeFile('src/issue2-sticky-b.ts', 200)

    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language, line: 500, revealNonce: 1 }))
    expect(monacoHarness.activeEditor?.revealLineInCenter).toHaveBeenCalledTimes(1)
    expect(monacoHarness.activeEditor?.revealLineInCenter).toHaveBeenLastCalledWith(500)

    monacoHarness.activeEditor?.setScrollTop(120)

    await renderNode(createElement(MonacoCodeViewer, { path: fileB.path, content: fileB.content, language: fileB.language }))
    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language, line: 500, revealNonce: 1 }))

    expect(monacoHarness.activeEditor?.revealLineInCenter).toHaveBeenCalledTimes(1)
    expect(monacoHarness.activeEditor?.getScrollTop()).toBe(120)

    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language, line: 500, revealNonce: 2 }))
    expect(monacoHarness.activeEditor?.revealLineInCenter).toHaveBeenCalledTimes(2)
  })

  it('clears the highlight decoration on model A and cancels timer when switching to model B within 1800ms', async () => {
    vi.useFakeTimers()
    const fileA = makeFile('src/issue2-hl-a.ts', 100)
    const fileB = makeFile('src/issue2-hl-b.ts', 100)

    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language }))
    await renderNode(createElement(MonacoCodeViewer, { path: fileA.path, content: fileA.content, language: fileA.language, line: 20, revealNonce: 1 }))

    const modelA = monacoHarness.activeEditor?.getModel()
    expect(modelA?.decorations.size).toBe(1)

    await act(async () => { vi.advanceTimersByTime(500) })
    await renderNode(createElement(MonacoCodeViewer, { path: fileB.path, content: fileB.content, language: fileB.language }))
    expect(modelA?.decorations.size).toBe(0)

    const deltaCallsBeforeTimeout = monacoHarness.activeEditor?.deltaDecorations.mock.calls.length ?? 0
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(modelA?.decorations.size).toBe(0)
    expect(monacoHarness.activeEditor?.deltaDecorations.mock.calls.length).toBe(deltaCallsBeforeTimeout)
  })

  it('applies highlight decoration and 1800ms auto-clear on async initial mount', async () => {
    vi.useFakeTimers()
    monacoHarness.deferMount = true
    const fileMount = makeFile('src/issue2-mount-hl.ts', 120)
    await renderNode(createElement(MonacoCodeViewer, { path: fileMount.path, content: fileMount.content, language: fileMount.language, line: 35, revealNonce: 1 }))
    expect(monacoHarness.activeEditor).toBeNull()
    await act(async () => { monacoHarness.pendingMount?.() })

    const initialModel = monacoHarness.activeEditor?.getModel()
    expect(monacoHarness.activeEditor?.revealLineInCenter).toHaveBeenCalledWith(35)
    expect(initialModel?.decorations.size).toBe(1)

    await act(async () => { vi.advanceTimersByTime(1800) })
    expect(initialModel?.decorations.size).toBe(0)
  })

  it('preserves line jump and highlight when line updates from undefined before async mount finishes', async () => {
    vi.useFakeTimers()
    monacoHarness.deferMount = true
    const fileAsync = makeFile('src/issue2-async-mount.ts', 200)
    await renderNode(createElement(MonacoCodeViewer, { path: fileAsync.path, content: fileAsync.content, language: fileAsync.language }))
    expect(monacoHarness.activeEditor).toBeNull()
    await renderNode(createElement(MonacoCodeViewer, { path: fileAsync.path, content: fileAsync.content, language: fileAsync.language, line: 77, revealNonce: 1 }))
    await act(async () => { monacoHarness.pendingMount?.() })

    expect(monacoHarness.activeEditor?.revealLineInCenter).toHaveBeenCalledWith(77)
    expect(monacoHarness.activeEditor?.setPosition).toHaveBeenCalledWith({ lineNumber: 77, column: 1 })
    expect(monacoHarness.activeEditor?.getModel()?.decorations.size).toBe(1)
  })

  it('handles rejected monaco core and language promises without UnhandledPromiseRejection', async () => {
    monacoHarness.monacoReady = false
    monacoHarness.ensureLocalMonacoImpl = () => Promise.reject(new Error('core chunk offline'))
    monacoHarness.ensureMonacoLanguageImpl = () => Promise.reject(new Error('lang chunk offline'))

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)

    try {
      const file = makeFile('src/issue3-offline.ts', 10)
      await renderNode(createElement('div', null,
        createElement(MonacoCodeViewer, { path: file.path, content: file.content, language: file.language }),
        createElement(MonacoDiffViewer, { path: file.path, oldContent: 'a', newContent: 'b', language: file.language, status: 'modified' }),
      ))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unhandled).toHaveLength(0)
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
