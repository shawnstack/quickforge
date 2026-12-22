import { DiffEditor, type DiffOnMount } from '@monaco-editor/react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppTheme } from '@/hooks/useAppTheme'
import { useCodeFontMetrics } from '@/hooks/useCodeFontMetrics'
import type { GitFileStatus } from './workspace-types'
import {
  ensureLocalMonaco,
  ensureMonacoLanguage,
  isLocalMonacoReady,
  syncQuickForgeMonacoTheme,
} from './monaco-local'

type MonacoDiffViewerProps = {
  projectId?: string
  path: string
  oldContent: string
  newContent: string
  language: string
  status: GitFileStatus
  sideBySide?: boolean
  showOriginalLineNumbers?: boolean
  findNonce?: number
  navigateDiffRequest?: { direction: 'next' | 'previous'; nonce: number }
}

const DEFAULT_MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace'

function resolveMonoFontFamily() {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return DEFAULT_MONO_FONT
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || DEFAULT_MONO_FONT
}

export function MonacoDiffViewer({
  projectId,
  path,
  oldContent,
  newContent,
  language,
  status,
  sideBySide = true,
  showOriginalLineNumbers = false,
  findNonce = 0,
  navigateDiffRequest,
}: MonacoDiffViewerProps) {
  const theme = useAppTheme()
  const codeFontMetrics = useCodeFontMetrics()
  const [monacoReady, setMonacoReady] = useState(() => isLocalMonacoReady())
  const [languageReadyVersion, setLanguageReadyVersion] = useState(0)
  const diffEditorRef = useRef<MonacoEditor.IStandaloneDiffEditor | null>(null)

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
    if (!findNonce || !diffEditorRef.current) return
    void diffEditorRef.current.getModifiedEditor().getAction('actions.find')?.run()
  }, [findNonce])

  useEffect(() => {
    if (!navigateDiffRequest?.nonce || !diffEditorRef.current) return
    const editor = diffEditorRef.current as MonacoEditor.IStandaloneDiffEditor & {
      goToDiff?: (target: 'next' | 'previous') => void
    }
    editor.goToDiff?.(navigateDiffRequest.direction)
  }, [navigateDiffRequest])

  useEffect(() => {
    if (!diffEditorRef.current) return
    diffEditorRef.current.getOriginalEditor().updateOptions({
      lineNumbers: showOriginalLineNumbers ? 'on' : 'off',
    })
  }, [showOriginalLineNumbers])

  const monacoTheme = useMemo(
    () => (monacoReady ? syncQuickForgeMonacoTheme(theme === 'dark' ? 'dark' : 'light') : (theme === 'dark' ? 'vs-dark' : 'vs')),
    [monacoReady, theme],
  )

  const fontFamily = useMemo(() => resolveMonoFontFamily(), [])

  const options = useMemo<MonacoEditor.IDiffEditorConstructionOptions>(() => ({
    readOnly: true,
    contextmenu: false,
    automaticLayout: true,
    renderSideBySide: sideBySide,
    useInlineViewWhenSpaceIsLimited: true,
    renderSideBySideInlineBreakpoint: 560,
    minimap: { enabled: false },
    fontFamily,
    fontSize: codeFontMetrics.fontSize,
    lineHeight: codeFontMetrics.lineHeight,
    scrollBeyondLastLine: false,
    ignoreTrimWhitespace: false,
    smoothScrolling: true,
    folding: true,
    showFoldingControls: 'mouseover',
    glyphMargin: false,
    unicodeHighlight: {
      ambiguousCharacters: false,
    },
    scrollbar: {
      verticalScrollbarSize: 8,
      horizontalScrollbarSize: 8,
    },
  }), [codeFontMetrics.fontSize, codeFontMetrics.lineHeight, fontFamily, sideBySide])

  /** 默认左右两栏 diff 只保留右栏行号；IDEA 工作台可开启双栏行号。 */
  const handleDiffMount: DiffOnMount = (editor) => {
    diffEditorRef.current = editor
    editor.getOriginalEditor().updateOptions({ lineNumbers: showOriginalLineNumbers ? 'on' : 'off' })
  }

  if (!monacoReady) {
    return null
  }

  void languageReadyVersion

  return (
    <DiffEditor
      key={`${projectId ?? ''}:${status}:${path}`}
      original={oldContent}
      modified={newContent}
      language={language}
      theme={monacoTheme}
      onMount={handleDiffMount}
      options={options}
    />
  )
}
