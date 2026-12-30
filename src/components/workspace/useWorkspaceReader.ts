import { useCallback, useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react'
import { t } from '@/lib/i18n'
import { resolveServerCacheKey } from '@/lib/server-cache-key'
import {
  readWorkspaceFileCache,
  workspaceFileMatchesMeta,
  writeWorkspaceFileCache,
} from '@/lib/workspace-cache'
import { getCommandLog, getGitFileDiff, getWorkspaceFile, getWorkspaceFileMeta } from './workspace-api'
import { artifactPreviewMode, documentFormatFromPath } from './artifact-preview-utils'
import type { DocumentFormat } from './artifact-preview-utils'
import { isNoWorkingTreeChangesError } from './useInspectorGit'
import type {
  ReaderMode,
  ReaderTab,
  WorkspaceInspectorProjectToken,
  WorkspacePanelPrimaryTabKind,
  WorkspacePanelTab,
  WorkspacePanelTabKind,
} from './workspace-inspector-tabs'
import type { WorkspaceInspectorProjectGuard } from './workspace-inspector-tabs'
import type { WorkspaceFileResponse, WorkspacePanelView } from './workspace-types'

function readerTabId(mode: ReaderMode, path: string) {
  return mode === 'browser' ? 'browser' : `${mode}:${path}`
}

function isAbortError(err: unknown) {
  return err instanceof DOMException && err.name === 'AbortError'
}

function readerFileError(err: unknown): ReaderTab['error'] {
  if (!(err instanceof Error)) return t('workspaceOpenFileFailed')
  const code = 'code' in err ? err.code : undefined
  if (code === 'WORKSPACE_FILE_NOT_FOUND' || (!code && err.message === 'File not found')) {
    return { kind: 'file-not-found' }
  }
  return err.message
}

function normalizeTargetLine(line?: number): number | undefined {
  if (typeof line !== 'number' || !Number.isFinite(line) || line < 1) return undefined
  return Math.floor(line)
}

type ReaderPanelTabFactory = (kind: WorkspacePanelTabKind, options?: { url?: string; readerTab?: ReaderTab; document?: { path: string; format: DocumentFormat }; reviewView?: 'review' | 'changes' }) => WorkspacePanelTab

type UseWorkspaceReaderOptions = {
  projectId?: string
  worktreePath?: string
  projectGuardRef: RefObject<WorkspaceInspectorProjectGuard>
  panelTabs: WorkspacePanelTab[]
  setPanelTabs: Dispatch<SetStateAction<WorkspacePanelTab[]>>
  setActivePanelTabId: Dispatch<SetStateAction<string | undefined>>
  activePanelTab?: WorkspacePanelTab
  activeReaderTab?: ReaderTab
  createPanelTab: ReaderPanelTabFactory
  createReaderPanelTab: (readerTab: ReaderTab) => WorkspacePanelTab
  openPanelTab: (kind: WorkspacePanelPrimaryTabKind, nextView?: WorkspacePanelView, options?: { url?: string; readerTab?: ReaderTab }) => WorkspacePanelTab
  updatePanelTab: (id: string, updater: (tab: WorkspacePanelTab) => WorkspacePanelTab) => void
  onPreviewArtifact?: (projectId: string, path: string) => void
  openFileTabRef: MutableRefObject<((path: string, line?: number) => void) | undefined>
  openCommandLogTabRef: MutableRefObject<((logPath: string, logSessionId: string, label?: string) => void) | undefined>
  openDocumentTabRef: MutableRefObject<((path: string, format: DocumentFormat) => void) | undefined>
  openDiffTabRef: MutableRefObject<((path: string, switchToChanges: boolean) => void) | undefined>
}

export function useWorkspaceReader({ projectId, worktreePath, projectGuardRef, panelTabs, setPanelTabs, setActivePanelTabId, activePanelTab, activeReaderTab, createPanelTab, createReaderPanelTab, openPanelTab, updatePanelTab, onPreviewArtifact, openFileTabRef, openCommandLogTabRef, openDocumentTabRef, openDiffTabRef }: UseWorkspaceReaderOptions) {
  const loadingReaderKeysRef = useRef<Set<string>>(new Set())
  const refreshedReaderIdsRef = useRef<Set<string>>(new Set())
  const commandLogRequestSeqRef = useRef<Map<string, number>>(new Map())
  const fileRequestSeqRef = useRef<Map<string, number>>(new Map())
  const fileControllersRef = useRef<Map<string, AbortController>>(new Map())
  const diffRequestSeqRef = useRef<Map<string, number>>(new Map())
  const diffControllersRef = useRef<Map<string, AbortController>>(new Map())
  const targetLineNonceRef = useRef(0)

  useEffect(() => {
    const fileControllers = fileControllersRef.current
    const diffControllers = diffControllersRef.current
    return () => {
      for (const controller of fileControllers.values()) controller.abort()
      fileControllers.clear()
      for (const controller of diffControllers.values()) controller.abort()
      diffControllers.clear()
    }
  }, [])

  const loadReaderFileFromCacheOrServer = useCallback(async (
    panelTabId: string,
    readerId: string,
    filePath: string,
    projectToken: WorkspaceInspectorProjectToken,
    options: { bypassCacheRead?: boolean; silent?: boolean; currentFile?: WorkspaceFileResponse } = {},
  ) => {
    if (!projectId) return
    const loadingKey = `${projectToken.projectId}:${readerId}`
    const requestSeq = (fileRequestSeqRef.current.get(loadingKey) ?? 0) + 1
    fileRequestSeqRef.current.set(loadingKey, requestSeq)
    fileControllersRef.current.get(loadingKey)?.abort()
    const controller = new AbortController()
    fileControllersRef.current.set(loadingKey, controller)
    loadingReaderKeysRef.current.add(loadingKey)

    const isLatest = () => (
      !controller.signal.aborted
      && projectGuardRef.current.isCurrent(projectToken)
      && fileRequestSeqRef.current.get(loadingKey) === requestSeq
    )
    const serverKey = resolveServerCacheKey()
    const applyFile = (file: WorkspaceFileResponse) => {
      updatePanelTab(panelTabId, (tab) => ({
        ...tab,
        readerTabs: (tab.readerTabs || []).map((item) => item.id === readerId ? { ...item, file, loading: false, error: undefined } : item),
      }))
    }
    const applyError = (err: unknown) => {
      updatePanelTab(panelTabId, (tab) => ({
        ...tab,
        readerTabs: (tab.readerTabs || []).map((item) => item.id === readerId ? { ...item, loading: false, error: readerFileError(err) } : item),
      }))
    }

    try {
      if (options.silent && options.currentFile) {
        try {
          const meta = await getWorkspaceFileMeta(projectId, filePath, controller.signal, worktreePath)
          if (!isLatest()) return
          if (workspaceFileMatchesMeta(options.currentFile, meta)) return
          const file = await getWorkspaceFile(projectId, filePath, controller.signal, worktreePath)
          if (!isLatest()) return
          applyFile(file)
          if (!file.binary && !worktreePath) void writeWorkspaceFileCache(serverKey, projectId, file)
        } catch {
          return
        }
        return
      }

      if (!options.bypassCacheRead && !worktreePath) {
        const cached = await readWorkspaceFileCache(serverKey, projectId, filePath)
        if (!isLatest()) return
        if (cached) {
          applyFile({ path: cached.path, content: cached.content, size: cached.size, mtimeMs: cached.mtimeMs, language: cached.language, readonly: true })
          try {
            const meta = await getWorkspaceFileMeta(projectId, filePath, controller.signal, worktreePath)
            if (!isLatest()) return
            if (workspaceFileMatchesMeta(cached, meta)) return
            const file = await getWorkspaceFile(projectId, filePath, controller.signal, worktreePath)
            if (!isLatest()) return
            applyFile(file)
            if (!file.binary) void writeWorkspaceFileCache(serverKey, projectId, file)
          } catch {
            return
          }
          return
        }
      }
      try {
        const file = await getWorkspaceFile(projectId, filePath, controller.signal, worktreePath)
        if (!isLatest()) return
        applyFile(file)
        if (!file.binary && !worktreePath) void writeWorkspaceFileCache(serverKey, projectId, file)
      } catch (err) {
        if (!isLatest() || isAbortError(err)) return
        applyError(err)
      }
    } finally {
      if (fileControllersRef.current.get(loadingKey) === controller) {
        fileControllersRef.current.delete(loadingKey)
      }
      if (fileRequestSeqRef.current.get(loadingKey) === requestSeq) {
        loadingReaderKeysRef.current.delete(loadingKey)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, worktreePath])

  const loadCommandLogIntoReaderTab = useCallback(async (panelTabId: string, readerId: string, logPath: string, logSessionId: string, projectToken: WorkspaceInspectorProjectToken) => {
    const loadingKey = `${projectToken.projectId}:${readerId}`
    const requestSeq = (commandLogRequestSeqRef.current.get(loadingKey) ?? 0) + 1
    commandLogRequestSeqRef.current.set(loadingKey, requestSeq)
    loadingReaderKeysRef.current.add(loadingKey)
    const isLatest = () => projectGuardRef.current.isCurrent(projectToken) && commandLogRequestSeqRef.current.get(loadingKey) === requestSeq
    const apply = (reader: Partial<ReaderTab>) => {
      updatePanelTab(panelTabId, (tab) => ({
        ...tab,
        readerTabs: (tab.readerTabs || []).map((item) => item.id === readerId ? { ...item, ...reader } : item),
      }))
    }
    try {
      const log = await getCommandLog(logSessionId, logPath)
      if (!isLatest()) return
      apply({
        file: { path: log.path, content: log.content, size: log.size, mtimeMs: log.mtimeMs, language: log.language, readonly: true },
        loading: false,
        error: undefined,
      })
    } catch (err) {
      if (!isLatest()) return
      apply({ loading: false, error: err instanceof Error ? err.message : t('commandLogUnavailable') })
    } finally {
      if (commandLogRequestSeqRef.current.get(loadingKey) === requestSeq) {
        loadingReaderKeysRef.current.delete(loadingKey)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const loadingReaders = panelTabs.flatMap((tab) => {
      if (tab.kind !== 'reader') return []
      return (tab.readerTabs || [])
        .filter((reader) => reader.loading && reader.mode === 'file')
        .map((reader) => ({ panelTabId: tab.id, reader }))
    })
    for (const { panelTabId, reader } of loadingReaders) {
      if (reader.source === 'command-log') {
        if (!reader.sessionId) continue
        const scopeProjectId = projectId ?? 'global-workspace'
        const key = `${scopeProjectId}:${reader.id}`
        if (loadingReaderKeysRef.current.has(key)) continue
        const projectToken = projectGuardRef.current.token(scopeProjectId)
        void loadCommandLogIntoReaderTab(panelTabId, reader.id, reader.path, reader.sessionId, projectToken)
        continue
      }
      if (!projectId) continue
      const key = `${projectId}:${reader.id}`
      if (loadingReaderKeysRef.current.has(key)) continue
      const projectToken = projectGuardRef.current.token(projectId)
      const bypassCacheRead = refreshedReaderIdsRef.current.has(reader.id)
      refreshedReaderIdsRef.current.delete(reader.id)
      void loadReaderFileFromCacheOrServer(panelTabId, reader.id, reader.path, projectToken, { bypassCacheRead })
    }
  }, [loadCommandLogIntoReaderTab, loadReaderFileFromCacheOrServer, panelTabs, projectGuardRef, projectId])

  /** 打开命令日志只读标签页，绕过工作区文件缓存直接走受限命令日志接口。 */
  async function openCommandLogTab(logPath: string, logSessionId: string, label?: string) {
    if (!projectId || !logSessionId || !logPath) return
    const projectToken = projectGuardRef.current.token(projectId)
    const id = readerTabId('file', logPath)
    const existingPanelTab = panelTabs.find((tab) => tab.kind === 'reader' && tab.readerTabs?.some((item) => item.id === id))
    if (existingPanelTab) {
      setActivePanelTabId(existingPanelTab.id)
      updatePanelTab(existingPanelTab.id, (tab) => ({
        ...tab,
        activeReaderTabId: id,
        readerTabs: (tab.readerTabs || []).map((item) => item.id === id ? {
          ...item,
          source: 'command-log',
          sessionId: logSessionId,
          ...(label !== undefined ? { label } : {}),
          loading: true,
          error: undefined,
        } : item),
      }))
      await loadCommandLogIntoReaderTab(existingPanelTab.id, id, logPath, logSessionId, projectToken)
      return
    }
    const readerTab: ReaderTab = { id, mode: 'file', path: logPath, source: 'command-log', sessionId: logSessionId, label, loading: true }
    const targetTab = createReaderPanelTab(readerTab)
    setPanelTabs((prev) => [...prev, targetTab])
    setActivePanelTabId(targetTab.id)
    await loadCommandLogIntoReaderTab(targetTab.id, id, logPath, logSessionId, projectToken)
  }
  openCommandLogTabRef.current = openCommandLogTab

  function selectPreviewFile(path: string) {
    const mode = artifactPreviewMode(path)
    if (mode === 'document') {
      const format = documentFormatFromPath(path)
      if (format) openDocumentTab(path, format)
      return
    }
    if (onPreviewArtifact && projectId) {
      onPreviewArtifact(projectId, path)
      return
    }
    void openFileTab(path)
  }

  /** 打开或聚焦工作区文件标签页；已有内容时后台静默校准，避免重复加载闪白。 */
  async function openFileTab(path: string, line?: number) {
    if (!projectId) return
    const projectToken = projectGuardRef.current.token(projectId)
    const id = readerTabId('file', path)
    const validLine = normalizeTargetLine(line)
    const nextLineNonce = (existingNonce?: number) => {
      const next = Math.max(targetLineNonceRef.current, existingNonce ?? 0) + 1
      targetLineNonceRef.current = next
      return next
    }
    const existingPanelTab = panelTabs.find((tab) => tab.kind === 'reader' && tab.readerTabs?.some((item) => item.id === id))
    if (existingPanelTab) {
      const existingReader = existingPanelTab.readerTabs?.find((item) => item.id === id)
      const nextLinePatch = validLine !== undefined
        ? { targetLine: validLine, targetLineNonce: nextLineNonce(existingReader?.targetLineNonce) }
        : { targetLine: undefined }
      setActivePanelTabId(existingPanelTab.id)
      if (existingReader?.file && !existingReader.error) {
        updatePanelTab(existingPanelTab.id, (tab) => ({
          ...tab,
          activeReaderTabId: id,
          readerTabs: (tab.readerTabs || []).map((item) => item.id === id ? {
            ...item,
            ...nextLinePatch,
          } : item),
        }))
        await loadReaderFileFromCacheOrServer(existingPanelTab.id, id, path, projectToken, {
          silent: true,
          currentFile: existingReader.file,
        })
        return
      }
      updatePanelTab(existingPanelTab.id, (tab) => ({
        ...tab,
        activeReaderTabId: id,
        readerTabs: (tab.readerTabs || []).map((item) => item.id === id ? {
          ...item,
          loading: true,
          error: undefined,
          ...nextLinePatch,
        } : item),
      }))
      await loadReaderFileFromCacheOrServer(existingPanelTab.id, id, path, projectToken)
      return
    }
    const newTab: ReaderTab = {
      id,
      mode: 'file',
      path,
      loading: true,
      ...(validLine !== undefined ? { targetLine: validLine, targetLineNonce: nextLineNonce() } : {}),
    }
    const targetTab = createReaderPanelTab(newTab)
    setPanelTabs((prev) => [...prev, targetTab])
    setActivePanelTabId(targetTab.id)
    await loadReaderFileFromCacheOrServer(targetTab.id, id, path, projectToken)
  }
  openFileTabRef.current = openFileTab

  function openDocumentTab(path: string, format: DocumentFormat) {
    if (!projectId) return
    const existing = panelTabs.find((tab) => tab.kind === 'document' && tab.document?.path.replace(/\\/g, '/') === path.replace(/\\/g, '/'))
    if (existing) {
      setActivePanelTabId(existing.id)
      updatePanelTab(existing.id, (tab) => ({
        ...tab,
        document: { path, format },
        reloadNonce: (tab.reloadNonce ?? 0) + 1,
      }))
      return
    }
    const targetTab = createPanelTab('document', { document: { path, format } })
    setPanelTabs((prev) => [...prev, targetTab])
    setActivePanelTabId(targetTab.id)
  }
  openDocumentTabRef.current = openDocumentTab
  openDiffTabRef.current = openDiffTab

  /** 拉取单文件 git diff 并写回对应 reader tab；项目切换或被新请求取代时放弃写入。 */
  async function loadDiffIntoReaderTab(panelTabId: string, readerId: string, path: string, projectToken: WorkspaceInspectorProjectToken) {
    const loadingKey = `${projectToken.projectId}:${readerId}`
    const requestSeq = (diffRequestSeqRef.current.get(loadingKey) ?? 0) + 1
    diffRequestSeqRef.current.set(loadingKey, requestSeq)
    diffControllersRef.current.get(loadingKey)?.abort()
    const controller = new AbortController()
    diffControllersRef.current.set(loadingKey, controller)
    const isLatest = () => (
      !controller.signal.aborted
      && projectGuardRef.current.isCurrent(projectToken)
      && diffRequestSeqRef.current.get(loadingKey) === requestSeq
    )
    try {
      const diff = await getGitFileDiff(projectToken.projectId, path, controller.signal, worktreePath)
      if (!isLatest()) return
      updatePanelTab(panelTabId, (tab) => ({ ...tab, readerTabs: (tab.readerTabs || []).map((item) => item.id === readerId ? { ...item, diff, loading: false, error: undefined, noChanges: undefined } : item) }))
    } catch (err) {
      if (!isLatest() || isAbortError(err)) return
      const noChanges = isNoWorkingTreeChangesError(err)
      updatePanelTab(panelTabId, (tab) => ({ ...tab, readerTabs: (tab.readerTabs || []).map((item) => item.id === readerId ? (noChanges
        ? { ...item, loading: false, error: undefined, noChanges: true }
        : { ...item, loading: false, error: err instanceof Error ? err.message : t('workspaceOpenDiffFailed'), noChanges: undefined }) : item) }))
    } finally {
      if (diffControllersRef.current.get(loadingKey) === controller) {
        diffControllersRef.current.delete(loadingKey)
      }
    }
  }

  async function openDiffTab(path: string, switchToChanges: boolean) {
    if (!projectId) return
    const projectToken = projectGuardRef.current.token(projectId)
    const reviewTab = panelTabs.find((tab) => tab.kind === 'review')
    const targetTab = reviewTab || openPanelTab('review', switchToChanges ? 'changes' : 'review')
    setActivePanelTabId(targetTab.id)
    if (switchToChanges && targetTab.kind === 'review') {
      updatePanelTab(targetTab.id, (tab) => ({ ...tab, reviewView: 'changes' }))
    }
    const id = readerTabId('diff', path)
    const existingReader = targetTab.readerTabs?.find((tab) => tab.id === id)
    if (existingReader) {
      if (existingReader.loading) {
        updatePanelTab(targetTab.id, (tab) => ({ ...tab, activeReaderTabId: id }))
        return
      }
      updatePanelTab(targetTab.id, (tab) => ({ ...tab, activeReaderTabId: id, readerTabs: (tab.readerTabs || []).map((item) => item.id === id ? { ...item, diff: undefined, loading: true, error: undefined, noChanges: undefined } : item) }))
      await loadDiffIntoReaderTab(targetTab.id, id, path, projectToken)
      return
    }
    const newTab: ReaderTab = { id, mode: 'diff', path, loading: true }
    updatePanelTab(targetTab.id, (tab) => ({
      ...tab,
      readerTabs: [...(tab.readerTabs || []), newTab],
      activeReaderTabId: id,
    }))
    await loadDiffIntoReaderTab(targetTab.id, id, path, projectToken)
  }

  async function selectDiffInPlace(path: string) {
    await openDiffTab(path, false)
  }

  /** 重新拉取当前激活的 reader 内容（文件绕过缓存直读，Diff 重拉，命令日志显式重拉）。 */
  async function refreshActiveReader() {
    if (!activePanelTab || !activeReaderTab || !projectId) return
    const readerId = activeReaderTab.id
    if (activeReaderTab.mode === 'diff') {
      updatePanelTab(activePanelTab.id, (tab) => ({
        ...tab,
        readerTabs: (tab.readerTabs || []).map((reader) => reader.id === readerId
          ? { ...reader, loading: true, error: undefined, noChanges: undefined }
          : reader),
      }))
      await loadDiffIntoReaderTab(activePanelTab.id, readerId, activeReaderTab.path, projectGuardRef.current.token(projectId))
      return
    }
    if (activeReaderTab.mode !== 'file') return
    if (activeReaderTab.source === 'command-log' && activeReaderTab.sessionId) {
      updatePanelTab(activePanelTab.id, (tab) => ({
        ...tab,
        readerTabs: (tab.readerTabs || []).map((reader) => reader.id === readerId
          ? { ...reader, loading: true, error: undefined }
          : reader),
      }))
      await loadCommandLogIntoReaderTab(activePanelTab.id, readerId, activeReaderTab.path, activeReaderTab.sessionId, projectGuardRef.current.token(projectId))
      return
    }
    const hasExistingFile = Boolean(activeReaderTab.file && !activeReaderTab.error)
    if (!hasExistingFile) {
      updatePanelTab(activePanelTab.id, (tab) => ({
        ...tab,
        readerTabs: (tab.readerTabs || []).map((reader) => reader.id === readerId
          ? { ...reader, loading: true, error: undefined }
          : reader),
      }))
    }
    await loadReaderFileFromCacheOrServer(
      activePanelTab.id,
      readerId,
      activeReaderTab.path,
      projectGuardRef.current.token(projectId),
      { bypassCacheRead: true },
    )
  }

  return {
    openFileTab,
    openDocumentTab,
    openDiffTab,
    selectDiffInPlace,
    selectPreviewFile,
    refreshActiveReader,
  }
}
