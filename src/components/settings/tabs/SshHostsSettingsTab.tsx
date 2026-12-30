import { Download, Loader2, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { useSshStore } from '@/stores/ssh-store'
import { useProjectStore } from '@/stores/project-store'
import { useUIStore } from '@/stores/ui-store'
import { PROJECT_LIST_CACHE_KEY } from '@/hooks/useProject'
import { invalidateApiCache } from '@/lib/api-cache'
import {
  fetchSshConfigImportCandidates,
  importSshConfigHostsApi,
  registerSshProjectApi,
} from '@/lib/ssh-api'
import type { SshConfigImportCandidate, SshHostInput, SshHostProfile } from '@/lib/ssh-types'
import { SshHostFormDialog } from '@/components/settings/SshHostFormDialog'
import { SshRemoteDirectoryDialog } from '@/components/ssh/SshRemoteDirectoryDialog'
import { t } from '@/lib/i18n'
import { SettingsSwitch } from './shared'
import { SshHostRow } from './ssh/SshHostRow'
import { useSshEnabledSetting } from './ssh/useSshEnabledSetting'

/** Settings tab managing SSH remote hosts, ~/.ssh/config import, daemon diagnostics, and remote projects. */
export function SshHostsSettingsTab() {
  const hosts = useSshStore((s) => s.hosts)
  const statuses = useSshStore((s) => s.statuses)
  const secretStorageMode = useSshStore((s) => s.secretStorageMode)
  const loading = useSshStore((s) => s.loading)
  const loadHosts = useSshStore((s) => s.loadHosts)
  const createHost = useSshStore((s) => s.createHost)
  const updateHost = useSshStore((s) => s.updateHost)
  const deleteHost = useSshStore((s) => s.deleteHost)
  const connectHost = useSshStore((s) => s.connectHost)
  const disconnectHost = useSshStore((s) => s.disconnectHost)
  const setProjects = useProjectStore((s) => s.setProjects)
  const setActiveProject = useProjectStore((s) => s.setActiveProject)

  const [formOpen, setFormOpen] = useState(false)
  const [editingHost, setEditingHost] = useState<SshHostProfile | null>(null)
  const [busyHostId, setBusyHostId] = useState<string | null>(null)
  const [openMenuHostId, setOpenMenuHostId] = useState<string | null>(null)
  const [expandedLogsId, setExpandedLogsId] = useState<string | null>(null)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [bannerNotice, setBannerNotice] = useState<string | null>(null)
  const [importCandidates, setImportCandidates] = useState<SshConfigImportCandidate[] | null>(null)
  const [selectedAliases, setSelectedAliases] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [remoteProjectHostId, setRemoteProjectHostId] = useState<string | null>(null)
  const menuContainerRef = useRef<HTMLDivElement | null>(null)

  const { sshEnabled, handleToggleEnabled } = useSshEnabledSetting({
    onDisabled: () => {
      setFormOpen(false)
      setOpenMenuHostId(null)
      setImportCandidates(null)
      setRemoteProjectHostId(null)
    },
    onError: setBannerError,
    onNotice: setBannerNotice,
  })

  useEffect(() => {
    if (!sshEnabled) return
    void loadHosts()
  }, [sshEnabled, loadHosts])

  useEffect(() => {
    if (!openMenuHostId) return undefined
    const onPointerDown = (event: MouseEvent) => {
      if (!menuContainerRef.current?.contains(event.target as Node)) {
        setOpenMenuHostId(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuHostId(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenuHostId])

  const handleSaveHost = async (input: SshHostInput, editingId?: string) => {
    setBannerError(null)
    if (editingId) await updateHost(editingId, input)
    else await createHost(input)
  }

  const handleConnect = async (host: SshHostProfile) => {
    setOpenMenuHostId(null)
    setBusyHostId(host.id)
    setBannerError(null)
    setBannerNotice(null)
    try {
      const isReady = statuses[host.id]?.status === 'ready'
      await connectHost(host.id, { forceReconnect: isReady })
      setBannerNotice(`${host.name}: ${t('sshConnectedReady')}`)
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyHostId(null)
    }
  }

  const handleDisconnect = async (host: SshHostProfile) => {
    setOpenMenuHostId(null)
    setBusyHostId(host.id)
    setBannerError(null)
    try {
      await disconnectHost(host.id)
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyHostId(null)
    }
  }

  const handleDelete = async (host: SshHostProfile) => {
    setOpenMenuHostId(null)
    setBusyHostId(host.id)
    setBannerError(null)
    try {
      await deleteHost(host.id)
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyHostId(null)
    }
  }

  const handlePreviewImport = async () => {
    setBannerError(null)
    setBannerNotice(null)
    try {
      const res = await fetchSshConfigImportCandidates()
      if (!res.exists || res.hosts.length === 0) {
        setBannerNotice(t('sshConfigImportEmpty'))
        return
      }
      setImportCandidates(res.hosts)
      setSelectedAliases(new Set(res.hosts.map((h) => h.alias)))
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCommitImport = async () => {
    if (!importCandidates) return
    setImporting(true)
    setBannerError(null)
    try {
      const res = await importSshConfigHostsApi([...selectedAliases])
      setImportCandidates(null)
      await loadHosts()
      setBannerNotice(t('sshConfigImportSummary', { created: res.created.length, skipped: res.skipped.length }))
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err))
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="quickforge-settings-stack">
      <section className="quickforge-settings-section" aria-label={t('sshSettingsEnabledTitle')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('sshSettingsEnabledTitle')}
              <InfoTip label={t('sshSettingsEnabledDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch
              checked={sshEnabled}
              label={t('sshSettingsEnabledTitle')}
              onChange={handleToggleEnabled}
            />
          </div>
        </div>
      </section>

      {sshEnabled && (
        <>
          <section className="quickforge-settings-section" aria-label={t('sshRemoteHostsLabel')}>
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3">
              <div className="quickforge-settings-row-title text-[13px]">
                <span>{t('sshRemoteHostsLabel')}</span>
                <span className="text-xs font-normal tabular-nums text-muted-foreground">{hosts.length}</span>
                <InfoTip label={secretStorageMode === 'encrypted' ? t('sshSecretEncryptedMode') : t('sshSecretMemoryMode')} />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handlePreviewImport()}
                  className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact inline-flex items-center gap-1.5"
                >
                  <Download className="size-3.5 shrink-0" />
                  <span>{t('sshImportConfig')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingHost(null)
                    setFormOpen(true)
                  }}
                  className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact inline-flex items-center gap-1.5"
                >
                  <Plus className="size-3.5 shrink-0" />
                  <span>{t('sshAddHost')}</span>
                </button>
              </div>
            </div>

            {importCandidates && (
              <div className="border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 px-5 py-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-foreground">{t('sshImportConfigPreviewTitle')}</div>
                  <button
                    type="button"
                    className="text-muted-foreground transition-colors hover:text-foreground"
                    onClick={() => setImportCandidates(null)}
                  >
                    {t('cancel')}
                  </button>
                </div>
                <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                  {importCandidates.map((cand) => {
                    const checked = selectedAliases.has(cand.alias)
                    return (
                      <label
                        key={cand.alias}
                        className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 transition-colors hover:bg-muted"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedAliases((prev) => {
                                const next = new Set(prev)
                                if (next.has(cand.alias)) next.delete(cand.alias)
                                else next.add(cand.alias)
                                return next
                              })
                            }}
                          />
                          <span className="truncate font-medium text-foreground">{cand.alias}</span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">
                            {cand.username}@{cand.host}:{cand.port}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{cand.authType}</span>
                      </label>
                    )
                  })}
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setImportCandidates(null)}>
                    {t('cancel')}
                  </Button>
                  <Button
                    size="sm"
                    disabled={importing || selectedAliases.size === 0}
                    onClick={() => void handleCommitImport()}
                  >
                    {importing ? <Loader2 className="mr-1.5 size-3.5 animate-spin motion-reduce:animate-none" /> : null}
                    {t('sshImportSelected')} ({selectedAliases.size})
                  </Button>
                </div>
              </div>
            )}

            {loading && hosts.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-5 py-7 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
                <span>{t('loading')}</span>
              </div>
            ) : hosts.length === 0 ? (
              <div className="px-5 py-7 text-center text-xs text-muted-foreground">
                {t('sshEmptyHostsList')}
              </div>
            ) : (
              <div>
                {hosts.map((host) => (
                  <SshHostRow
                    key={host.id}
                    host={host}
                    status={statuses[host.id]}
                    busy={busyHostId === host.id}
                    menuOpen={openMenuHostId === host.id}
                    logsOpen={expandedLogsId === host.id}
                    menuContainerRef={menuContainerRef}
                    onAddRemoteProject={() => setRemoteProjectHostId(host.id)}
                    onToggleMenu={() => setOpenMenuHostId(openMenuHostId === host.id ? null : host.id)}
                    onConnect={() => void handleConnect(host)}
                    onDisconnect={() => void handleDisconnect(host)}
                    onEdit={() => {
                      setOpenMenuHostId(null)
                      setEditingHost(host)
                      setFormOpen(true)
                    }}
                    onToggleLogs={() => {
                      setOpenMenuHostId(null)
                      setExpandedLogsId(expandedLogsId === host.id ? null : host.id)
                    }}
                    onDelete={() => void handleDelete(host)}
                  />
                ))}
              </div>
            )}
          </section>

          <SshHostFormDialog
            open={formOpen}
            editingHost={editingHost}
            allHosts={hosts}
            onClose={() => setFormOpen(false)}
            onSubmit={handleSaveHost}
          />

          <SshRemoteDirectoryDialog
            open={Boolean(remoteProjectHostId)}
            initialHostId={remoteProjectHostId || undefined}
            onClose={() => setRemoteProjectHostId(null)}
            onConfirm={async (selection) => {
              const res = await registerSshProjectApi({
                hostId: selection.hostId,
                remotePath: selection.remotePath,
                name: selection.projectName,
              })
              setProjects(res.projects)
              setActiveProject(res.project)
              invalidateApiCache(PROJECT_LIST_CACHE_KEY)
              setRemoteProjectHostId(null)
              useUIStore.getState().setSettingsDialogOpen(false)
              if (res.project) {
                useUIStore.getState().requestOpenProjectChat(res.project)
              }
            }}
          />
        </>
      )}

      {bannerNotice && (
        <div role="status" className="quickforge-settings-message">
          {bannerNotice}
        </div>
      )}
      {bannerError && (
        <div role="alert" className="quickforge-settings-alert">
          {bannerError}
        </div>
      )}
    </div>
  )
}
