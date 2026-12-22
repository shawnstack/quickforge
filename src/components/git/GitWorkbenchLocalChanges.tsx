import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import { showConfirm } from '@/components/ui/confirm-dialog'
import {
  commitAndPushGitChanges,
  commitGitChanges,
  generateGitCommitMessage,
  getGitFileDiff,
  pushGitBranch,
  restoreGitFile,
  restoreGitPaths,
} from '@/components/workspace/workspace-api'
import type { GitChangedFile, GitFileDiffResponse, GitStatusResponse } from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'
import { initializePiStorage, loadLastUsedSessionOptions } from '@/lib/pi-chat'
import { GitWorkbenchChangesTreePane } from './GitWorkbenchChangesTreePane'
import { GitWorkbenchCommitBox } from './GitWorkbenchCommitBox'
import { GitWorkbenchDiffPane } from './GitWorkbenchDiffPane'
import {
  buildGitFileTree,
  collectVisibleGitTreeFiles,
  reconcileCheckedPaths,
  splitLocalChangeGroups,
} from './git-workbench-tree'

type AnyModel = Model<Api>

type GitWorkbenchLocalChangesProps = {
  projectId: string
  worktreePath?: string
  status?: GitStatusResponse
  loading: boolean
  onStatusChange: (status: GitStatusResponse) => void
  onCompleted?: (status: GitStatusResponse) => void
  onNotify?: (message: string) => void
}

type CommitAction = 'commit' | 'commit-push' | 'push' | 'generate' | 'rollback'

const MIN_LEFT_WIDTH = 240
const MAX_LEFT_WIDTH = 540
const DEFAULT_LEFT_WIDTH = 340

/** IDEA 风格本地更改视图：目录树/平铺 + 三态勾选 + 底部一体化提交 + 右侧常驻联动并排 Diff。 */
export function GitWorkbenchLocalChanges({
  projectId,
  worktreePath,
  status,
  loading,
  onStatusChange,
  onCompleted,
  onNotify,
}: GitWorkbenchLocalChangesProps) {
  const files = useMemo(() => status?.files ?? [], [status?.files])
  const [treeMode, setTreeMode] = useState(true)
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [leftWidth, setLeftWidth] = useState(DEFAULT_LEFT_WIDTH)
  const [draggingSplitter, setDraggingSplitter] = useState(false)
  const [selectedPath, setSelectedPath] = useState<string | undefined>()
  const [diffResult, setDiffResult] = useState<{
    key: string
    diff?: GitFileDiffResponse
    error?: string
  }>()
  const diffRequestSeqRef = useRef(0)
  const diffAbortRef = useRef<AbortController | null>(null)

  const [message, setMessage] = useState('')
  const [amend, setAmend] = useState(false)
  const [busyAction, setBusyAction] = useState<CommitAction>()
  const [rollingBackPath, setRollingBackPath] = useState<string>()
  const [error, setError] = useState('')
  const [pushError, setPushError] = useState('')
  const [selectedModel, setSelectedModel] = useState<AnyModel>()
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>('off')

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const storage = await initializePiStorage()
        const lastUsed = await loadLastUsedSessionOptions(storage)
        if (cancelled || !lastUsed.model) return
        setSelectedModel(lastUsed.model)
        setThinkingLevel(lastUsed.thinkingLevel)
      } catch {
        // Defer error reporting until generation is requested.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const [selectionState, setSelectionState] = useState<{
    filesRef: GitChangedFile[]
    checked: Set<string>
    knownPaths: Set<string>
  }>(() => {
    const initial = reconcileCheckedPaths(files, new Set(), new Set())
    return { filesRef: files, checked: initial.checked, knownPaths: initial.knownPaths }
  })

  const effectiveSelection = useMemo(() => {
    if (selectionState.filesRef === files) return selectionState
    const reconciled = reconcileCheckedPaths(files, selectionState.checked, selectionState.knownPaths)
    return { filesRef: files, checked: reconciled.checked, knownPaths: reconciled.knownPaths }
  }, [files, selectionState])

  const checkedPaths = effectiveSelection.checked

  const effectiveSelectedPath = useMemo(() => {
    if (selectedPath && files.some((file) => file.path === selectedPath)) return selectedPath
    return files[0]?.path
  }, [files, selectedPath])

  const selectedFile = useMemo(
    () => files.find((file) => file.path === effectiveSelectedPath),
    [effectiveSelectedPath, files],
  )

  const diffKey = effectiveSelectedPath
    ? `${projectId}\0${worktreePath ?? ''}\0${effectiveSelectedPath}\0${selectedFile?.status ?? ''}\0${selectedFile?.additions ?? ''}\0${selectedFile?.deletions ?? ''}`
    : ''

  useEffect(() => {
    diffAbortRef.current?.abort()
    if (!effectiveSelectedPath || !diffKey) {
      diffRequestSeqRef.current += 1
      return
    }
    const requestSeq = diffRequestSeqRef.current + 1
    diffRequestSeqRef.current = requestSeq
    const controller = new AbortController()
    diffAbortRef.current = controller

    void getGitFileDiff(projectId, effectiveSelectedPath, controller.signal, worktreePath)
      .then((payload) => {
        if (diffRequestSeqRef.current !== requestSeq) return
        setDiffResult({ key: diffKey, diff: payload })
      })
      .catch((err: unknown) => {
        if (diffRequestSeqRef.current !== requestSeq) return
        if (err instanceof DOMException && err.name === 'AbortError') return
        setDiffResult({
          key: diffKey,
          error: err instanceof Error ? err.message : t('workspaceLoadFailed'),
        })
      })

    return () => {
      controller.abort()
    }
  }, [diffKey, effectiveSelectedPath, projectId, worktreePath])

  const diffLoading = Boolean(diffKey && diffResult?.key !== diffKey)
  const currentDiff = diffKey && diffResult?.key === diffKey ? diffResult.diff : undefined
  const currentDiffError = diffKey && diffResult?.key === diffKey ? diffResult.error : undefined

  const { changes, unversioned } = useMemo(() => splitLocalChangeGroups(files), [files])
  const changesTree = useMemo(() => buildGitFileTree(changes), [changes])
  const unversionedTree = useMemo(() => buildGitFileTree(unversioned), [unversioned])

  const visibleOrderedFiles = useMemo(() => {
    const ordered: GitChangedFile[] = []
    if (changes.length > 0 && !collapsedIds.has('grp:changes')) {
      if (treeMode) ordered.push(...collectVisibleGitTreeFiles(changesTree, collapsedIds, 'dir:changes'))
      else ordered.push(...changes)
    }
    if (unversioned.length > 0 && !collapsedIds.has('grp:unversioned')) {
      if (treeMode) ordered.push(...collectVisibleGitTreeFiles(unversionedTree, collapsedIds, 'dir:unversioned'))
      else ordered.push(...unversioned)
    }
    return ordered
  }, [changes, changesTree, collapsedIds, treeMode, unversioned, unversionedTree])

  const checkedList = useMemo(
    () => files.filter((file) => checkedPaths.has(file.path)).map((file) => file.path),
    [checkedPaths, files],
  )

  const detached = Boolean(status?.detached || !status?.branch)
  const hasConflicts = (status?.counts?.conflicts ?? 0) > 0
  const canCommit = !loading && !busyAction && !detached && !hasConflicts && Boolean(message.trim()) && (checkedList.length > 0 || amend)

  const toggleNode = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const togglePaths = useCallback((paths: string[], nextChecked: boolean) => {
    setSelectionState((prev) => {
      const base = prev.filesRef === files
        ? prev
        : { filesRef: files, ...reconcileCheckedPaths(files, prev.checked, prev.knownPaths) }
      const next = new Set(base.checked)
      for (const path of paths) {
        if (nextChecked) next.add(path)
        else next.delete(path)
      }
      return { filesRef: files, checked: next, knownPaths: base.knownPaths }
    })
  }, [files])

  const handleTreeKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (visibleOrderedFiles.length === 0) return
    event.preventDefault()
    const currentIndex = visibleOrderedFiles.findIndex((file) => file.path === effectiveSelectedPath)
    const nextIndex = event.key === 'ArrowDown'
      ? (currentIndex + 1 + visibleOrderedFiles.length) % visibleOrderedFiles.length
      : (currentIndex - 1 + visibleOrderedFiles.length) % visibleOrderedFiles.length
    setSelectedPath(visibleOrderedFiles[nextIndex].path)
  }, [effectiveSelectedPath, visibleOrderedFiles])

  const handleStartSplitterDrag = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = leftWidth
    setDraggingSplitter(true)
    const onMove = (moveEvent: MouseEvent) => {
      const nextWidth = Math.max(MIN_LEFT_WIDTH, Math.min(MAX_LEFT_WIDTH, startWidth + (moveEvent.clientX - startX)))
      setLeftWidth(nextWidth)
    }
    const onUp = () => {
      setDraggingSplitter(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [leftWidth])

  const handleRollbackFile = useCallback(async (file: GitChangedFile) => {
    if (busyAction) return
    const confirmed = await showConfirm({
      description: t('gitWorkbenchRollbackFileConfirm', { path: file.path }),
      confirmLabel: t('workspaceRestoreFile'),
      variant: 'destructive',
    })
    if (!confirmed) return
    setBusyAction('rollback')
    setRollingBackPath(file.path)
    setError('')
    try {
      const nextStatus = await restoreGitFile(projectId, file.path, worktreePath)
      onStatusChange(nextStatus)
      onCompleted?.(nextStatus)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('gitOperationFailed'))
    } finally {
      setBusyAction(undefined)
      setRollingBackPath(undefined)
    }
  }, [busyAction, onCompleted, onStatusChange, projectId, worktreePath])

  const handleRollbackSelected = useCallback(async () => {
    if (busyAction || checkedList.length === 0) return
    const confirmed = await showConfirm({
      description: t('gitWorkbenchRollbackSelectedConfirm', { count: checkedList.length }),
      confirmLabel: t('gitWorkbenchRollbackSelected'),
      variant: 'destructive',
    })
    if (!confirmed) return
    setBusyAction('rollback')
    setError('')
    try {
      const nextStatus = await restoreGitPaths(projectId, checkedList, worktreePath)
      onStatusChange(nextStatus)
      onCompleted?.(nextStatus)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('gitOperationFailed'))
    } finally {
      setBusyAction(undefined)
    }
  }, [busyAction, checkedList, onCompleted, onStatusChange, projectId, worktreePath])

  const handleGenerateMessage = useCallback(async () => {
    if (busyAction) return
    if (!selectedModel) {
      setError(t('gitCommitNoModel'))
      return
    }
    if (checkedList.length === 0) return
    setBusyAction('generate')
    setError('')
    try {
      const result = await generateGitCommitMessage(projectId, selectedModel, thinkingLevel, true, worktreePath, { paths: checkedList })
      setMessage(result.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('gitOperationFailed'))
    } finally {
      setBusyAction(undefined)
    }
  }, [busyAction, checkedList, projectId, selectedModel, thinkingLevel, worktreePath])

  const runCommit = useCallback(async (andPush: boolean) => {
    if (!canCommit) return
    setBusyAction(andPush ? 'commit-push' : 'commit')
    setError('')
    setPushError('')
    try {
      const options = { paths: checkedList, amend }
      if (andPush) {
        const result = await commitAndPushGitChanges(projectId, message.trim(), false, worktreePath, options)
        onStatusChange(result)
        onCompleted?.(result)
        setMessage('')
        setAmend(false)
        if (!result.pushed) {
          setPushError(result.pushError || t('gitCommitSucceededPushFailed'))
        } else {
          onNotify?.(t('gitOperationCompleted'))
        }
      } else {
        const nextStatus = await commitGitChanges(projectId, message.trim(), false, worktreePath, options)
        onStatusChange(nextStatus)
        onCompleted?.(nextStatus)
        setMessage('')
        setAmend(false)
        onNotify?.(t('gitOperationCompleted'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('gitOperationFailed'))
    } finally {
      setBusyAction(undefined)
    }
  }, [amend, canCommit, checkedList, message, onCompleted, onNotify, onStatusChange, projectId, worktreePath])

  const handleRetryPush = useCallback(async () => {
    if (busyAction || detached) return
    setBusyAction('push')
    setError('')
    setPushError('')
    try {
      const nextStatus = await pushGitBranch(projectId, worktreePath)
      onStatusChange(nextStatus)
      onCompleted?.(nextStatus)
      onNotify?.(t('gitOperationCompleted'))
    } catch (err) {
      setPushError(err instanceof Error ? err.message : t('gitOperationFailed'))
    } finally {
      setBusyAction(undefined)
    }
  }, [busyAction, detached, onCompleted, onNotify, onStatusChange, projectId, worktreePath])

  const groups: Array<{ key: 'changes' | 'unversioned'; title: string; items: GitChangedFile[]; tree: ReturnType<typeof buildGitFileTree<GitChangedFile>> }> = [
    { key: 'changes', title: t('gitWorkbenchChangesGroup'), items: changes, tree: changesTree },
    { key: 'unversioned', title: t('gitWorkbenchUnversionedGroup'), items: unversioned, tree: unversionedTree },
  ]

  const diffPayload = currentDiff
    ? {
        ...currentDiff,
        additions: selectedFile?.additions,
        deletions: selectedFile?.deletions,
        leftLabel: currentDiff.status === 'untracked' || currentDiff.status === 'added'
          ? t('workspaceStatusUntracked')
          : `${t('gitWorkbenchHeadLabel')}${status?.branch ? ` · ${status.branch}` : ''}`,
        rightLabel: t('gitWorkbenchWorkingTreeLabel'),
      }
    : undefined

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div style={{ width: `${leftWidth}px` }} className="flex min-h-0 shrink-0 flex-col bg-background">
        <GitWorkbenchChangesTreePane
          files={files}
          groups={groups}
          loading={loading}
          treeMode={treeMode}
          onTreeModeChange={setTreeMode}
          collapsedIds={collapsedIds}
          onToggleNode={toggleNode}
          onExpandAll={() => setCollapsedIds(new Set())}
          onCollapseAll={() => setCollapsedIds(new Set(['grp:changes', 'grp:unversioned']))}
          checkedPaths={checkedPaths}
          checkedCount={checkedList.length}
          onTogglePaths={togglePaths}
          selectedPath={effectiveSelectedPath}
          onSelectPath={setSelectedPath}
          onTreeKeyDown={handleTreeKeyDown}
          onRollbackSelected={() => void handleRollbackSelected()}
          onRollbackFile={(file) => void handleRollbackFile(file)}
          busyAction={busyAction}
          rollingBackPath={rollingBackPath}
        />

        <GitWorkbenchCommitBox
          message={message}
          onMessageChange={setMessage}
          amend={amend}
          onAmendChange={setAmend}
          checkedCount={checkedList.length}
          canCommit={canCommit}
          busyAction={busyAction}
          detached={detached}
          hasConflicts={hasConflicts}
          error={error}
          pushError={pushError}
          onGenerateMessage={() => void handleGenerateMessage()}
          onCommit={(andPush) => void runCommit(andPush)}
          onRetryPush={() => void handleRetryPush()}
        />
      </div>

      <div
        className="qf-git-splitter"
        data-dragging={draggingSplitter ? 'true' : undefined}
        onMouseDown={handleStartSplitterDrag}
        role="separator"
        aria-orientation="vertical"
      />

      <GitWorkbenchDiffPane
        projectId={projectId}
        diff={diffPayload}
        loading={diffLoading}
        error={currentDiffError}
        emptyHint={files.length === 0 ? t('workspaceNoWorkingTreeChanges') : t('gitWorkbenchSelectFileHint')}
      />
    </div>
  )
}
