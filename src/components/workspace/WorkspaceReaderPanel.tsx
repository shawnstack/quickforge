import { Check, ChevronRight, Columns2, Copy, CornerDownLeft, FileWarning, FileX2, Folder, FolderTree, MoreHorizontal, RefreshCw, Rows2, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { ProjectInfo } from '@/lib/types'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { ProjectOpenMenu } from '@/components/project/ProjectOpenMenu'
import { showAlert } from '@/components/ui/confirm-dialog'
import { MarkdownReader } from './MarkdownReader'
import { MonacoCodeViewer } from './MonacoCodeViewer'
import { MonacoDiffViewer } from './MonacoDiffViewer'
import { countDiffLines } from './diff-line-counts'
import { openWorkspaceExternal } from './workspace-api'
import { normalizeWorkspacePath } from './workspace-path-utils'
import type { ReaderMode, ReaderTab } from './workspace-inspector-tabs'
import type { GitFileDiffResponse, WorkspaceFileResponse } from './workspace-types'

const READER_WORD_WRAP_STORAGE_KEY = 'quickforge_readerWordWrap_v1'

function readPersistedWordWrap(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(READER_WORD_WRAP_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writePersistedWordWrap(enabled: boolean) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(READER_WORD_WRAP_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    return
  }
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isMarkdownFile(file?: WorkspaceFileResponse) {
  if (!file || file.binary) return false
  return file.language === 'markdown' || /\.(md|mdx|markdown)$/i.test(file.path)
}

function readerDiffText(diff: GitFileDiffResponse) {
  const header = diff.oldPath ? `${diff.oldPath} -> ${diff.path}` : diff.path
  return `Diff for ${header}\n\n--- OLD\n${diff.oldContent}\n\n--- NEW\n${diff.newContent}`
}

export function InlineReader({ project, path, mode, file, diff, loading, error, noChanges, targetLine, targetLineNonce, navigationVisible, onNavigationVisibleChange, allowExternalOpen = true, onOpenCurrentFile, onRefresh, onRevealInTree, titleLabel, isMobileViewport = false }: {
  project?: ProjectInfo
  path?: string
  mode: ReaderMode
  file?: WorkspaceFileResponse
  diff?: GitFileDiffResponse
  loading?: boolean
  error?: ReaderTab['error']
  noChanges?: boolean
  targetLine?: number
  targetLineNonce?: number
  navigationVisible: boolean
  onNavigationVisibleChange: (visible: boolean) => void
  allowExternalOpen?: boolean
  onOpenCurrentFile?: () => void
  onRefresh?: () => void
  onRevealInTree?: (path: string) => void
  titleLabel?: string
  isMobileViewport?: boolean
}) {
  const title = mode === 'file' ? file?.path || path : diff?.path || path
  const scopeKey = `${mode}:${title ?? ''}:${targetLine ?? ''}:${targetLineNonce ?? 0}`

  const [copiedState, setCopiedState] = useState<{ scope: string; kind: 'path' | 'content' } | null>(null)
  const [markdownModeState, setMarkdownModeState] = useState<{ scope: string; mode: 'preview' | 'source' } | null>(null)
  const [menuOpenScope, setMenuOpenScope] = useState<string | null>(null)
  const [wordWrap, setWordWrap] = useState(readPersistedWordWrap)
  const [diffSideBySide, setDiffSideBySide] = useState(true)
  const [findNonce, setFindNonce] = useState(0)
  const actionsRef = useRef<HTMLDivElement | null>(null)
  const copiedTimerRef = useRef<number | null>(null)

  const copied = copiedState?.scope === scopeKey ? copiedState.kind : undefined
  const markdownMode: 'preview' | 'source' = markdownModeState?.scope === scopeKey
    ? markdownModeState.mode
    : (targetLine ? 'source' : 'preview')
  const menuOpen = menuOpenScope === scopeKey

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
  }, [])

  async function copyToClipboard(kind: 'path' | 'content', value?: string) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      await showAlert(t('copyFailed'))
      return
    }
    setCopiedState({ scope: scopeKey, kind })
    setMenuOpenScope(null)
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null
      setCopiedState(null)
    }, 1200)
  }

  async function openExternal(target: 'explorer' | 'vscode' | 'idea') {
    if (!project?.id || !title) return
    try {
      await openWorkspaceExternal(project.id, title, target)
    } catch (err) {
      const fallback = target === 'explorer'
        ? t('openInExplorerFailed')
        : target === 'idea'
          ? t('openInIDEAFailed')
          : t('openInVSCodeFailed')
      await showAlert(err instanceof Error ? err.message : fallback)
    }
  }

  const pathSegments = useMemo(
    () => (titleLabel ? [titleLabel] : normalizeWorkspacePath(title).split('/').filter(Boolean)),
    [title, titleLabel],
  )
  const breadcrumbTitle = [project?.name, ...pathSegments].filter(Boolean).join(' > ')
  const isBinaryFile = Boolean(mode === 'file' && file?.binary)
  const isMarkdown = mode === 'file' && isMarkdownFile(file)
  const sourceVisible = mode === 'file' && !isBinaryFile && (!isMarkdown || markdownMode === 'source')
  const canFind = (sourceVisible && Boolean(file)) || (mode === 'diff' && Boolean(diff))
  const copyableContent = mode === 'file' ? (isBinaryFile ? undefined : file?.content) : diff ? readerDiffText(diff) : undefined
  const diffStats = useMemo(
    () => (mode === 'diff' && diff ? countDiffLines(diff.oldContent, diff.newContent) : undefined),
    [mode, diff],
  )

  useEffect(() => {
    if (!menuOpen) return undefined
    const handlePointerDown = (event: PointerEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) setMenuOpenScope(null)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpenScope(null)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  function toggleWordWrap() {
    setWordWrap((value) => {
      const next = !value
      writePersistedWordWrap(next)
      return next
    })
    setMenuOpenScope(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3">
        {diffStats ? (
          <span className="shrink-0 font-mono text-[11px] font-medium">
            <span className="text-emerald-600 dark:text-emerald-400">+{diffStats.added}</span>
            <span className="ml-1.5 text-red-600 dark:text-red-400">-{diffStats.removed}</span>
          </span>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-sm" title={breadcrumbTitle || title}>
          {project?.name ? (
            <span className="min-w-0 shrink truncate text-muted-foreground">{project.name}</span>
          ) : null}
          {pathSegments.map((segment, index) => {
            const isCurrentFile = index === pathSegments.length - 1
            return (
              <div
                key={`${segment}-${index}`}
                className={cn(
                  'flex items-center gap-1',
                  isCurrentFile ? 'min-w-0 max-w-[65%] shrink-0' : 'min-w-0 shrink',
                )}
              >
                {(project?.name || index > 0) ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50" /> : null}
                <span className={cn('truncate', isCurrentFile ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                  {segment}
                </span>
              </div>
            )
          })}
        </div>
        <div ref={actionsRef} className="flex shrink-0 items-center gap-1">
          {isMarkdown ? (
            <button
              type="button"
              className="inline-flex h-8 items-center rounded-xl px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
              onClick={() => {
                setMarkdownModeState({ scope: scopeKey, mode: markdownMode === 'preview' ? 'source' : 'preview' })
                setMenuOpenScope(null)
              }}
            >
              {markdownMode === 'preview' ? t('viewMarkdownSource') : t('returnToMarkdownPreview')}
            </button>
          ) : null}
          {canFind ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 rounded-xl text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
              onClick={() => setFindNonce((value) => value + 1)}
              aria-label={t('readerFindInFile')}
              title={t('readerFindInFile')}
            >
              <Search className="size-4" />
            </Button>
          ) : null}
          {!isMobileViewport && mode === 'diff' && diff ? (
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                'size-8 rounded-xl text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
                !diffSideBySide && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground',
              )}
              onClick={() => setDiffSideBySide((value) => !value)}
              aria-label={diffSideBySide ? t('readerDiffInline') : t('readerDiffSideBySide')}
              title={diffSideBySide ? t('readerDiffInline') : t('readerDiffSideBySide')}
              aria-pressed={!diffSideBySide}
            >
              {diffSideBySide ? <Rows2 className="size-4" /> : <Columns2 className="size-4" />}
            </Button>
          ) : null}
          {onRefresh ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 rounded-xl text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
              onClick={onRefresh}
              disabled={loading}
              aria-label={t('readerRefreshFile')}
              title={t('readerRefreshFile')}
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            </Button>
          ) : null}
          <div className="relative">
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                'size-8 rounded-xl text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
                menuOpen && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground',
              )}
              onClick={() => setMenuOpenScope((value) => (value === scopeKey ? null : scopeKey))}
              aria-label={t('readerMoreActions')}
              title={t('readerMoreActions')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <MoreHorizontal className="size-4" />
            </Button>
            {menuOpen ? (
              <div className="quickforge-menu-in absolute right-0 top-10 z-50 w-56 origin-top-right rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-quickforge" role="menu" aria-label={t('readerMoreActions')}>
                <button
                  type="button"
                  className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                  onClick={() => void copyToClipboard('path', title)}
                  disabled={!title}
                  role="menuitem"
                >
                  {copied === 'path' ? <Check className="size-4 shrink-0" /> : <Copy className="size-4 shrink-0 text-muted-foreground" />}
                  <span>{t('copyPath')}</span>
                </button>
                <button
                  type="button"
                  className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                  onClick={() => void copyToClipboard('content', copyableContent)}
                  disabled={!copyableContent}
                  role="menuitem"
                >
                  {copied === 'content' ? <Check className="size-4 shrink-0" /> : <Copy className="size-4 shrink-0 text-muted-foreground" />}
                  <span>{mode === 'file' ? t('copyFileContent') : t('copyDiffContent')}</span>
                </button>
                {onRevealInTree && title && allowExternalOpen ? (
                  <button
                    type="button"
                    className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium transition-colors hover:bg-muted hover:text-foreground"
                    onClick={() => {
                      onRevealInTree(title)
                      setMenuOpenScope(null)
                    }}
                    role="menuitem"
                  >
                    <FolderTree className="size-4 shrink-0 text-muted-foreground" />
                    <span>{t('readerRevealInTree')}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                  onClick={toggleWordWrap}
                  disabled={!sourceVisible}
                  role="menuitemcheckbox"
                  aria-checked={wordWrap}
                >
                  <CornerDownLeft className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">{t('enableWordWrap')}</span>
                  {wordWrap ? <Check className="size-4 shrink-0 text-muted-foreground" /> : null}
                </button>
              </div>
            ) : null}
          </div>
          {!isMobileViewport ? (
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                'size-8 rounded-xl text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
                navigationVisible && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground',
              )}
              onClick={() => onNavigationVisibleChange(!navigationVisible)}
              aria-label={navigationVisible ? t('hideFileNavigation') : t('showFileNavigation')}
              title={navigationVisible ? t('hideFileNavigation') : t('showFileNavigation')}
              aria-pressed={navigationVisible}
            >
              <Folder className="size-4" />
            </Button>
          ) : null}
          {!isMobileViewport && allowExternalOpen ? (
            <ProjectOpenMenu
              project={project}
              disabled={!title}
              onOpenInExplorer={() => { void openExternal('explorer') }}
              onOpenInVSCode={() => { void openExternal('vscode') }}
              onOpenInIDEA={() => { void openExternal('idea') }}
            />
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 bg-background">
        {loading ? <div className="p-4 text-sm text-muted-foreground">{t('openingReader')}</div> : null}
        {!loading && noChanges ? (
          <div className="p-4">
            <div className="text-sm text-muted-foreground">{t('workspaceFileNoWorkingTreeChanges')}</div>
            {onOpenCurrentFile ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-3 rounded-xl"
                onClick={onOpenCurrentFile}
              >
                {t('workspaceOpenCurrentFile')}
              </Button>
            ) : null}
          </div>
        ) : null}
        {!loading && error && typeof error === 'string' ? <div className="p-4 text-sm text-destructive">{error}</div> : null}
        {!loading && typeof error === 'object' && error.kind === 'file-not-found' ? (
          <div className="flex h-full flex-col overflow-auto p-5">
            <div className="m-auto w-full max-w-xs shrink-0 text-center">
              <div role="status">
                <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground">
                  <FileX2 aria-hidden="true" className="size-6 stroke-[1.6]" />
                </div>
                <h3 className="mt-3 text-sm font-medium text-foreground">{t('previewErrorNotFoundTitle')}</h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('previewErrorNotFoundDescription')}</p>
                {path ? (
                  <code className="mt-3 block select-text whitespace-pre-wrap font-mono text-xs leading-5 text-foreground/80 [overflow-wrap:anywhere]">{path}</code>
                ) : null}
              </div>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {onRefresh ? (
                  <Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={onRefresh}>
                    <RefreshCw aria-hidden="true" className="size-3.5" />
                    {t('retry')}
                  </Button>
                ) : null}
                {path ? (
                  <Button type="button" variant="ghost" size="sm" className="rounded-xl text-muted-foreground" onClick={() => void copyToClipboard('path', path)}>
                    {copied === 'path' ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
                    <span aria-live="polite">{copied === 'path' ? t('copied') : t('copyPath')}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
        {!loading && !error && mode === 'file' && file && isBinaryFile ? (
          <div className="flex h-full items-center justify-center px-6">
            <div className="max-w-sm text-center">
              <FileWarning className="mx-auto size-8 stroke-[1.6] text-muted-foreground" />
              <div className="mt-3 text-sm font-medium text-foreground">{t('workspaceBinaryFileTitle')}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">
                {t('workspaceBinaryFileDescription', { size: formatByteSize(file.size) })}
              </div>
              {allowExternalOpen ? (
                <div className="mt-4 flex justify-center gap-2">
                  <Button variant="outline" size="sm" className="rounded-xl" onClick={() => { void openExternal('explorer') }}>
                    {t('openInExplorer')}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {!loading && !error && mode === 'file' && file && !isBinaryFile ? (
          isMarkdown ? (
            <MarkdownReader
              key={`${project?.id ?? ''}:${file.path}`}
              projectId={project?.id}
              path={file.path}
              content={file.content}
              language={file.language}
              mode={markdownMode}
              wordWrap={wordWrap}
              line={targetLine}
              revealNonce={targetLineNonce}
              findNonce={findNonce}
            />
          ) : (
            <MonacoCodeViewer
              projectId={project?.id}
              path={file.path}
              content={file.content}
              language={file.language}
              wordWrap={wordWrap}
              line={targetLine}
              revealNonce={targetLineNonce}
              findNonce={findNonce}
            />
          )
        ) : null}
        {!loading && !error && mode === 'diff' && diff ? (
          <MonacoDiffViewer
            projectId={project?.id}
            path={diff.path}
            oldContent={diff.oldContent}
            newContent={diff.newContent}
            language={diff.language}
            status={diff.status}
            sideBySide={isMobileViewport ? false : diffSideBySide}
            findNonce={findNonce}
          />
        ) : null}
      </div>
    </div>
  )
}

type WorkspaceReaderPaneProps = {
  project?: ProjectInfo
  activeReaderTab?: ReaderTab
  isFilesLanding: boolean
  navigationVisible: boolean
  onNavigationVisibleChange: (visible: boolean) => void
  allowExternalOpen: boolean
  titleLabel?: string
  openFileTabRef: RefObject<((path: string, line?: number) => void) | undefined>
  onRefresh?: () => void
  onRevealInTree?: (path: string) => void
  isMobileViewport?: boolean
}

/** 右侧 reader 列：内联 reader，或在文件落地页显示空态提示。 */
export function WorkspaceReaderPane({ project, activeReaderTab, isFilesLanding, navigationVisible, onNavigationVisibleChange, allowExternalOpen, titleLabel, openFileTabRef, onRefresh, onRevealInTree, isMobileViewport = false }: WorkspaceReaderPaneProps) {
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      {activeReaderTab ? (
        <InlineReader
          project={project}
          path={activeReaderTab.path}
          mode={activeReaderTab.mode}
          file={activeReaderTab.file}
          diff={activeReaderTab.diff}
          loading={activeReaderTab.loading}
          error={activeReaderTab.error}
          noChanges={activeReaderTab.noChanges}
          targetLine={activeReaderTab.targetLine}
          targetLineNonce={activeReaderTab.targetLineNonce}
          onOpenCurrentFile={activeReaderTab.noChanges ? () => { void openFileTabRef.current?.(activeReaderTab.path) } : undefined}
          onRefresh={onRefresh}
          onRevealInTree={onRevealInTree}
          navigationVisible={navigationVisible}
          onNavigationVisibleChange={onNavigationVisibleChange}
          allowExternalOpen={allowExternalOpen}
          titleLabel={titleLabel}
          isMobileViewport={isMobileViewport}
        />
      ) : isFilesLanding ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6">
          <div className="max-w-sm text-center">
            <Folder className="mx-auto size-8 stroke-[1.6] text-muted-foreground" />
            <div className="mt-3 text-sm font-medium text-foreground">{t('workspaceOpenFileTitle')}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{t('workspaceOpenFileDescription')}</div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
