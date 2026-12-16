import Editor, { type OnMount } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAppTheme } from '@/hooks/useAppTheme'
import { useCodeFontMetrics } from '@/hooks/useCodeFontMetrics'
import {
  buildCodeViewerModelUri,
  ensureLocalMonaco,
  ensureMonacoLanguage,
  isLocalMonacoReady,
  syncQuickForgeMonacoTheme,
} from './monaco-local'

type MonacoCodeViewerProps = {
  projectId?: string
  path: string
  content: string
  language: string
  wordWrap?: boolean
  line?: number
  revealNonce?: number
  findNonce?: number
}

const DEFAULT_MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace'
const MAX_VIEW_STATE_ENTRIES = 50
const MAX_CONSUMED_REVEAL_ENTRIES = 200
const HIGHLIGHT_DURATION_MS = 1800
const codeViewerViewStates = new Map<string, editor.ICodeEditorViewState>()
const consumedRevealTokens = new Map<string, string>()
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

function saveCodeViewerState(modelUri: string, state: editor.ICodeEditorViewState | null) {
  if (!state) return
  codeViewerViewStates.delete(modelUri)
  codeViewerViewStates.set(modelUri, state)
  if (codeViewerViewStates.size > MAX_VIEW_STATE_ENTRIES) {
    const oldest = codeViewerViewStates.keys().next().value
    if (oldest !== undefined) codeViewerViewStates.delete(oldest)
  }
}

function markRevealConsumed(modelUri: string, token: string) {
  consumedRevealTokens.delete(modelUri)
  consumedRevealTokens.set(modelUri, token)
  if (consumedRevealTokens.size > MAX_CONSUMED_REVEAL_ENTRIES) {
    const oldest = consumedRevealTokens.keys().next().value
    if (oldest !== undefined) consumedRevealTokens.delete(oldest)
  }
}

function resolveMonoFontFamily() {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return DEFAULT_MONO_FONT
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || DEFAULT_MONO_FONT
}

export function MonacoCodeViewer({ projectId, path, content, language, wordWrap = false, line, revealNonce = 0, findNonce = 0 }: MonacoCodeViewerProps) {
  const theme = useAppTheme()
  const codeFontMetrics = useCodeFontMetrics()
  const modelUri = useMemo(() => buildCodeViewerModelUri(projectId, path), [projectId, path])
  const [monacoReady, setMonacoReady] = useState(() => isLocalMonacoReady())
  const [languageReadyVersion, setLanguageReadyVersion] = useState(0)
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
  const activeModelUriRef = useRef(modelUri)
  const latestTargetRef = useRef({ modelUri, line, revealNonce })
  const highlightStateRef = useRef<{ model: editor.ITextModel | null; decorations: string[] }>({ model: null, decorations: [] })
  const highlightTimerRef = useRef<number | null>(null)

  const clearHighlight = useCallback(() => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = null
    }
    const { model, decorations } = highlightStateRef.current
    highlightStateRef.current = { model: null, decorations: [] }
    if (decorations.length === 0) return
    if (model && typeof model.deltaDecorations === 'function') {
      if (typeof model.isDisposed === 'function' && model.isDisposed()) return
      model.deltaDecorations(decorations, [])
      return
    }
    const instance = editorRef.current
    if (instance) {
      instance.deltaDecorations(decorations, [])
    }
  }, [])

  const revealAndHighlightLine = useCallback((
    instance: editor.IStandaloneCodeEditor,
    targetModelUri: string,
    targetLine: number,
    targetRevealNonce: number,
  ): boolean => {
    const token = `${targetRevealNonce}:${targetLine}`
    if (consumedRevealTokens.get(targetModelUri) === token) return false
    clearHighlight()
    const model = instance.getModel()
    const safeLine = model ? Math.min(targetLine, model.getLineCount()) : targetLine
    instance.revealLineInCenter(safeLine)
    instance.setPosition({ lineNumber: safeLine, column: 1 })
    const nextDecoration: editor.IModelDeltaDecoration = {
      range: { startLineNumber: safeLine, startColumn: 1, endLineNumber: safeLine, endColumn: 1 },
      options: { isWholeLine: true, className: 'bg-amber-500/15' },
    }
    const decorations = model && typeof model.deltaDecorations === 'function'
      ? model.deltaDecorations([], [nextDecoration])
      : instance.deltaDecorations([], [nextDecoration])
    highlightStateRef.current = { model, decorations }
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null
      clearHighlight()
    }, HIGHLIGHT_DURATION_MS)
    markRevealConsumed(targetModelUri, token)
    return true
  }, [clearHighlight])

  useIsomorphicLayoutEffect(() => {
    latestTargetRef.current = { modelUri, line, revealNonce }
  }, [line, modelUri, revealNonce])

  useIsomorphicLayoutEffect(() => {
    return () => {
      clearHighlight()
      const instance = editorRef.current
      if (instance) {
        saveCodeViewerState(modelUri, instance.saveViewState())
      }
    }
  }, [clearHighlight, modelUri])

  useEffect(() => {
    let cancelled = false
    if (!monacoReady) {
      void ensureLocalMonaco().then(() => {
        if (!cancelled) setMonacoReady(true)
      }).catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [monacoReady])

  useEffect(() => {
    let cancelled = false
    void ensureMonacoLanguage(language).then(() => {
      if (!cancelled) setLanguageReadyVersion((value) => value + 1)
    }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [language])

  useEffect(() => {
    const instance = editorRef.current
    const previousUri = activeModelUriRef.current
    activeModelUriRef.current = modelUri
    if (!instance || previousUri === modelUri) return
    const saved = codeViewerViewStates.get(modelUri)
    if (saved) instance.restoreViewState(saved)
    else instance.setScrollTop(0)
  }, [modelUri])

  useEffect(() => {
    return () => {
      clearHighlight()
      editorRef.current = null
    }
  }, [clearHighlight])

  useEffect(() => {
    const instance = editorRef.current
    if (!instance) return
    if (!line || line < 1) {
      if (highlightStateRef.current.model && highlightStateRef.current.model !== instance.getModel()) {
        clearHighlight()
      }
      return
    }
    revealAndHighlightLine(instance, modelUri, line, revealNonce)
  }, [clearHighlight, line, modelUri, monacoReady, revealAndHighlightLine, revealNonce])

  useEffect(() => {
    if (!findNonce || !editorRef.current) return
    void editorRef.current.getAction('actions.find')?.run()
  }, [findNonce])

  const monacoTheme = useMemo(
    () => (monacoReady ? syncQuickForgeMonacoTheme(theme === 'dark' ? 'dark' : 'light') : (theme === 'dark' ? 'vs-dark' : 'vs')),
    [monacoReady, theme],
  )

  const fontFamily = useMemo(() => resolveMonoFontFamily(), [])

  const options = useMemo<editor.IStandaloneEditorConstructionOptions>(() => ({
    readOnly: true,
    contextmenu: false,
    automaticLayout: true,
    minimap: { enabled: false },
    fontFamily,
    fontSize: codeFontMetrics.fontSize,
    lineHeight: codeFontMetrics.lineHeight,
    lineNumbers: 'on',
    scrollBeyondLastLine: false,
    wordWrap: wordWrap ? 'on' : 'off',
    renderLineHighlight: 'line',
    renderWhitespace: 'selection',
    smoothScrolling: true,
    folding: true,
    showFoldingControls: 'mouseover',
    glyphMargin: false,
    scrollbar: {
      horizontal: wordWrap ? 'auto' : 'visible',
      horizontalScrollbarSize: 10,
      verticalScrollbarSize: 8,
    },
  }), [codeFontMetrics.fontSize, codeFontMetrics.lineHeight, fontFamily, wordWrap])

  const handleMount: OnMount = (instance) => {
    editorRef.current = instance
    const latest = latestTargetRef.current
    activeModelUriRef.current = latest.modelUri
    if (latest.line && latest.line >= 1) {
      const revealed = revealAndHighlightLine(instance, latest.modelUri, latest.line, latest.revealNonce)
      if (revealed) return
    }
    const saved = codeViewerViewStates.get(latest.modelUri)
    if (saved) instance.restoreViewState(saved)
  }

  if (!monacoReady) {
    return null
  }

  void languageReadyVersion

  return (
    <Editor
      path={modelUri}
      saveViewState={false}
      value={content}
      language={language}
      theme={monacoTheme}
      onMount={handleMount}
      options={options}
    />
  )
}
