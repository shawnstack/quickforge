import Editor, { type OnMount } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppTheme } from '@/hooks/useAppTheme'
import { useCodeFontMetrics } from '@/hooks/useCodeFontMetrics'
import {
  ensureLocalMonaco,
  ensureMonacoLanguage,
  isLocalMonacoReady,
  syncQuickForgeMonacoTheme,
} from './monaco-local'

type MonacoCodeViewerProps = {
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
const codeViewerViewStates = new Map<string, editor.ICodeEditorViewState>()

function saveCodeViewerState(path: string, state: editor.ICodeEditorViewState | null) {
  if (!state) return
  codeViewerViewStates.delete(path)
  codeViewerViewStates.set(path, state)
  if (codeViewerViewStates.size > MAX_VIEW_STATE_ENTRIES) {
    const oldest = codeViewerViewStates.keys().next().value
    if (oldest !== undefined) codeViewerViewStates.delete(oldest)
  }
}

function resolveMonoFontFamily() {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return DEFAULT_MONO_FONT
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || DEFAULT_MONO_FONT
}

export function MonacoCodeViewer({ path, content, language, wordWrap = false, line, revealNonce = 0, findNonce = 0 }: MonacoCodeViewerProps) {
  const theme = useAppTheme()
  const codeFontMetrics = useCodeFontMetrics()
  const [monacoReady, setMonacoReady] = useState(() => isLocalMonacoReady())
  const [languageReadyVersion, setLanguageReadyVersion] = useState(0)
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
  const activePathRef = useRef(path)
  const highlightDecorationsRef = useRef<string[]>([])
  const highlightTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!monacoReady) {
      void ensureLocalMonaco().then(() => {
        if (!cancelled) setMonacoReady(true)
      })
    }
    return () => {
      cancelled = true
    }
  }, [monacoReady])

  useEffect(() => {
    let cancelled = false
    void ensureMonacoLanguage(language).then(() => {
      if (!cancelled) setLanguageReadyVersion((value) => value + 1)
    })
    return () => {
      cancelled = true
    }
  }, [language])

  useEffect(() => {
    const instance = editorRef.current
    const previousPath = activePathRef.current
    if (instance && previousPath !== path) {
      saveCodeViewerState(previousPath, instance.saveViewState())
    }
    activePathRef.current = path
    if (!instance || previousPath === path) return
    const saved = codeViewerViewStates.get(path)
    if (saved) instance.restoreViewState(saved)
    else instance.setScrollTop(0)
  }, [path])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
      const instance = editorRef.current
      if (instance) saveCodeViewerState(activePathRef.current, instance.saveViewState())
    }
  }, [])

  useEffect(() => {
    const instance = editorRef.current
    if (!instance || !line || line < 1) return
    const model = instance.getModel()
    const safeLine = model ? Math.min(line, model.getLineCount()) : line
    instance.revealLineInCenter(safeLine)
    instance.setPosition({ lineNumber: safeLine, column: 1 })
    highlightDecorationsRef.current = instance.deltaDecorations(highlightDecorationsRef.current, [
      {
        range: { startLineNumber: safeLine, startColumn: 1, endLineNumber: safeLine, endColumn: 1 },
        options: { isWholeLine: true, className: 'bg-amber-500/15' },
      },
    ])
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null
      if (editorRef.current) {
        highlightDecorationsRef.current = editorRef.current.deltaDecorations(highlightDecorationsRef.current, [])
      }
    }, 1800)
  }, [line, revealNonce, path, monacoReady])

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
    activePathRef.current = path
    if (line && line > 0) {
      const model = instance.getModel()
      const safeLine = model ? Math.min(line, model.getLineCount()) : line
      instance.revealLineInCenter(safeLine)
      instance.setPosition({ lineNumber: safeLine, column: 1 })
      return
    }
    const saved = codeViewerViewStates.get(path)
    if (saved) instance.restoreViewState(saved)
  }

  if (!monacoReady) {
    return null
  }

  void languageReadyVersion

  return (
    <Editor
      path={path}
      value={content}
      language={language}
      theme={monacoTheme}
      onMount={handleMount}
      options={options}
    />
  )
}
