import { ArrowUp, Folder, FolderPlus, Loader2, RefreshCw, Server, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useSshStore } from '@/stores/ssh-store'
import { createRemoteDirectoryApi, listRemoteDirectoriesApi } from '@/lib/ssh-api'
import type { SshExecutionTarget, SshRemoteDirectoryListing } from '@/lib/ssh-types'
import { t } from '@/lib/i18n'

type SshRemoteDirectoryDialogProps = {
  open: boolean
  mode: 'project' | 'session'
  initialHostId?: string
  initialRemotePath?: string
  onClose: () => void
  onConfirm: (selection: SshExecutionTarget & { projectName?: string }) => Promise<void> | void
}

function SshRemoteDirectoryBody({
  mode,
  initialHostId,
  initialRemotePath,
  onClose,
  onConfirm,
}: Omit<SshRemoteDirectoryDialogProps, 'open'>) {
  const hosts = useSshStore((s) => s.hosts)
  const statuses = useSshStore((s) => s.statuses)
  const loadHosts = useSshStore((s) => s.loadHosts)

  const [selectedHostId, setSelectedHostId] = useState(initialHostId || '')
  const effectiveHostId = selectedHostId || initialHostId || hosts[0]?.id || ''
  const activeHost = hosts.find((h) => h.id === effectiveHostId)

  const [pathInput, setPathInput] = useState(initialRemotePath || '')
  const [projectName, setProjectName] = useState('')
  const [listing, setListing] = useState<SshRemoteDirectoryListing | null>(null)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [creatingDir, setCreatingDir] = useState(false)
  const [newDirName, setNewDirName] = useState('')
  const requestSeqRef = useRef(0)

  useEffect(() => {
    void loadHosts()
  }, [loadHosts])

  const loadDirectory = useCallback(async (targetHostId: string, targetPath?: string) => {
    if (!targetHostId) return
    const reqId = ++requestSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const data = await listRemoteDirectoriesApi(targetHostId, targetPath)
      if (reqId !== requestSeqRef.current) return
      setListing(data)
      setPathInput(data.currentPath)
    } catch (err) {
      if (reqId !== requestSeqRef.current) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (reqId === requestSeqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!effectiveHostId) return
    const reqId = ++requestSeqRef.current
    const startPath = (effectiveHostId === initialHostId ? initialRemotePath : undefined)
      || activeHost?.defaultRemotePath
      || undefined
    let cancelled = false
    const runInitialLoad = async () => {
      setLoading(true)
      setError(null)
      try {
        const data = await listRemoteDirectoriesApi(effectiveHostId, startPath)
        if (cancelled || reqId !== requestSeqRef.current) return
        setListing(data)
        setPathInput(data.currentPath)
        setError(null)
      } catch (err) {
        if (cancelled || reqId !== requestSeqRef.current) return
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled && reqId === requestSeqRef.current) {
          setLoading(false)
        }
      }
    }
    void runInitialLoad()
    return () => {
      cancelled = true
    }
  }, [effectiveHostId, initialHostId, initialRemotePath, activeHost?.defaultRemotePath])

  const currentStatus = effectiveHostId ? statuses[effectiveHostId] : null

  const handleCreateDir = async () => {
    const trimmed = newDirName.trim()
    const targetHostId = effectiveHostId
    const parentPath = listing?.currentPath
    if (!trimmed || !targetHostId || !parentPath) return
    const reqId = ++requestSeqRef.current
    setError(null)
    try {
      const created = await createRemoteDirectoryApi(targetHostId, parentPath, trimmed)
      if (reqId !== requestSeqRef.current) return
      setNewDirName('')
      setCreatingDir(false)
      await loadDirectory(targetHostId, created.path)
    } catch (err) {
      if (reqId !== requestSeqRef.current) return
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleConfirm = async () => {
    const targetPath = pathInput.trim() || listing?.currentPath || '/'
    if (!effectiveHostId || !targetPath) return
    setSubmitting(true)
    setError(null)
    try {
      await onConfirm({
        type: 'ssh',
        hostId: effectiveHostId,
        remotePath: targetPath,
        ...(mode === 'project' && projectName.trim() ? { projectName: projectName.trim() } : {}),
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[82vh] w-full max-w-lg flex-col rounded-xl border border-border bg-background shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">
              {mode === 'project' ? t('sshAddRemoteProject') : t('sshSelectSessionTarget')}
            </h2>
          </div>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
          {hosts.length === 0 ? (
            <div className="rounded-lg border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
              {t('sshNoHostsHint')}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <select
                  value={effectiveHostId}
                  onChange={(e) => {
                    const nextId = e.target.value
                    setSelectedHostId(nextId)
                    setListing(null)
                    setCreatingDir(false)
                    setNewDirName('')
                    const found = hosts.find((h) => h.id === nextId)
                    setPathInput(found?.defaultRemotePath || '')
                  }}
                  className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
                >
                  {hosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} ({h.username}@{h.host}:{h.port})
                    </option>
                  ))}
                </select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loading || !effectiveHostId}
                  onClick={() => void loadDirectory(effectiveHostId, pathInput.trim() || undefined)}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                </Button>
              </div>

              {currentStatus && currentStatus.status !== 'ready' && currentStatus.phase && (
                <div className="flex items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                  <span className="truncate">{currentStatus.phase}</span>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  disabled={loading || !listing?.parentPath}
                  onClick={() => listing?.parentPath && void loadDirectory(effectiveHostId, listing.parentPath)}
                  title={t('sshParentDirectory')}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <input
                  type="text"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void loadDirectory(effectiveHostId, pathInput.trim() || '/')
                  }}
                  placeholder="/home/user/project"
                  className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none focus-visible:border-ring"
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  disabled={loading || !listing}
                  onClick={() => setCreatingDir((v) => !v)}
                  title={t('sshNewDirectory')}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </Button>
              </div>

              {creatingDir && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newDirName}
                    onChange={(e) => setNewDirName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCreateDir()
                    }}
                    placeholder={t('sshNewDirectoryPlaceholder')}
                    className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-xs"
                  />
                  <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => void handleCreateDir()}>
                    {t('create')}
                  </Button>
                </div>
              )}

              <div className="min-h-[180px] flex-1 overflow-y-auto rounded-lg border border-border bg-muted/30 p-1">
                {loading && !listing ? (
                  <div className="flex h-40 items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{t('loading')}</span>
                  </div>
                ) : listing?.directories.length ? (
                  listing.directories.map((dir) => (
                    <button
                      key={dir.path}
                      type="button"
                      onClick={() => void loadDirectory(effectiveHostId, dir.path)}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{dir.name}</span>
                    </button>
                  ))
                ) : (
                  <div className="flex h-32 items-center justify-center text-xs text-muted-foreground">
                    {t('sshEmptyDirectory')}
                  </div>
                )}
              </div>

              {mode === 'project' && (
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={t('sshOptionalProjectName')}
                  className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
                />
              )}
            </>
          )}

          {error && (
            <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            size="sm"
            disabled={submitting || !effectiveHostId || !pathInput.trim()}
            onClick={() => void handleConfirm()}
          >
            {submitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            {mode === 'project' ? t('sshAddRemoteProjectConfirm') : t('sshUseTargetConfirm')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Remote POSIX directory browser modal for registering SSH projects or picking a session target. */
export function SshRemoteDirectoryDialog({ open, ...rest }: SshRemoteDirectoryDialogProps) {
  if (!open) return null
  return <SshRemoteDirectoryBody key={`${rest.mode}:${rest.initialHostId || ''}:${rest.initialRemotePath || ''}`} {...rest} />
}
