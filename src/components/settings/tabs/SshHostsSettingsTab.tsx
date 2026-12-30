import {
  ChevronDown,
  ChevronRight,
  Download,
  FolderPlus,
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  Server,
  Shield,
  Trash2,
  Unplug,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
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
import { useSshEnabledSetting } from './ssh/useSshEnabledSetting'

function statusTone(status?: string): string {
  if (status === 'ready') return 'bg-emerald-500'
  if (status === 'connecting' || status === 'bootstrapping' || status === 'reconnecting' || status === 'verifying_host_key') {
    return 'bg-amber-500 animate-pulse'
  }
  if (status === 'error') return 'bg-destructive'
  return 'bg-muted-foreground/30'
}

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
  const [expandedLogsId, setExpandedLogsId] = useState<string | null>(null)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [bannerNotice, setBannerNotice] = useState<string | null>(null)
  const [importCandidates, setImportCandidates] = useState<SshConfigImportCandidate[] | null>(null)
  const [selectedAliases, setSelectedAliases] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [remoteProjectHostId, setRemoteProjectHostId] = useState<string | null>(null)

  const { sshEnabled, handleToggleEnabled } = useSshEnabledSetting({
    onDisabled: () => {
      setFormOpen(false)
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

  const handleSaveHost = async (input: SshHostInput, editingId?: string) => {
    setBannerError(null)
    if (editingId) {
      await updateHost(editingId, input)
    } else {
      await createHost(input)
    }
  }

  const handleConnect = async (host: SshHostProfile) => {
    setBusyHostId(host.id)
    setBannerError(null)
    setBannerNotice(null)
    try {
      const isReady = statuses[host.id]?.status === 'ready'
      await connectHost(host.id, isReady ? { forceReconnect: true } : { forceReconnect: false })
      setBannerNotice(`${host.name}: ${t('sshConnectedReady')}`)
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyHostId(null)
    }
  }

  const handleDisconnect = async (host: SshHostProfile) => {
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
    <div className="quickforge-settings-stack space-y-4">
      <section className="quickforge-settings-section" aria-label={t('sshSettingsEnabledTitle')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">{t('sshSettingsEnabledTitle')}</div>
            <div className="quickforge-settings-row-description">{t('sshSettingsEnabledDescription')}</div>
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

      {bannerError && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {bannerError}
        </div>
      )}
      {bannerNotice && (
        <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-foreground">
          {bannerNotice}
        </div>
      )}

      {sshEnabled && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              {secretStorageMode === 'encrypted' ? t('sshSecretEncryptedMode') : t('sshSecretMemoryMode')}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void handlePreviewImport()}>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                {t('sshImportConfig')}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setEditingHost(null)
                  setFormOpen(true)
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t('sshAddHost')}
              </Button>
            </div>
          </div>

          {importCandidates && (
        <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="font-medium text-foreground">{t('sshImportConfigPreviewTitle')}</div>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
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
                  className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 hover:bg-muted"
                >
                  <div className="flex items-center gap-2">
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
                    <span className="font-medium text-foreground">{cand.alias}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {cand.username}@{cand.host}:{cand.port}
                    </span>
                  </div>
                  <span className="text-[11px] text-muted-foreground">{cand.authType}</span>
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
              {importing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              {t('sshImportSelected')} ({selectedAliases.size})
            </Button>
          </div>
        </div>
      )}

      {loading && hosts.length === 0 ? (
        <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t('loading')}</span>
        </div>
      ) : hosts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          <Server className="mx-auto mb-2 h-6 w-6 opacity-60" />
          <div>{t('sshEmptyHostsList')}</div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {hosts.map((host) => {
            const st = statuses[host.id]
            const busy = busyHostId === host.id
            const logsOpen = expandedLogsId === host.id
            return (
              <div key={host.id} className="rounded-xl border border-border bg-background p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', statusTone(st?.status))} />
                      <span className="truncate text-sm font-medium text-foreground">{host.name}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {host.authType}
                      </span>
                      {host.readOnly && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                          <Shield className="h-2.5 w-2.5" />
                          RO
                        </span>
                      )}
                      {host.disallowYolo && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                          {t('sshNoYoloBadge')}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-xs text-muted-foreground">
                      {host.username}@{host.host}:{host.port}
                      {host.defaultRemotePath ? ` · ${host.defaultRemotePath}` : ''}
                    </div>
                    {st?.systemInfo && (
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        {st.systemInfo.platform}/{st.systemInfo.arch} · Node {st.systemInfo.nodeVersion}
                        {st.daemon ? ` · qf-remote #${st.daemon.hash.slice(0, 8)} (${st.daemon.transport})` : ''}
                      </div>
                    )}
                    {st?.error && (
                      <div className="mt-1 text-[11px] text-destructive">{st.error}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setRemoteProjectHostId(host.id)}
                      title={t('sshAddRemoteProject')}
                    >
                      <FolderPlus className="mr-1 h-3.5 w-3.5" />
                      {t('sshAddRemoteProject')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={busy}
                      onClick={() => void handleConnect(host)}
                      title={st?.status === 'ready' ? t('sshReconnect') : t('sshConnect')}
                      aria-label={st?.status === 'ready' ? t('sshReconnect') : t('sshConnect')}
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
                    </Button>
                    {st?.status === 'ready' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        disabled={busy}
                        onClick={() => void handleDisconnect(host)}
                        title={t('sshDisconnect')}
                        aria-label={t('sshDisconnect')}
                      >
                        <Unplug className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={busy}
                      onClick={() => {
                        setEditingHost(host)
                        setFormOpen(true)
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      disabled={busy}
                      onClick={() => void handleDelete(host)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {st?.logs && st.logs.length > 0 && (
                  <div className="mt-2.5 border-t border-border pt-2">
                    <button
                      type="button"
                      className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                      onClick={() => setExpandedLogsId(logsOpen ? null : host.id)}
                    >
                      {logsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      <span>{t('sshBootstrapLogs')} ({st.logs.length})</span>
                    </button>
                    {logsOpen && (
                      <pre className="mt-1.5 max-h-36 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
                        {st.logs.map((entry) => `${new Date(entry.ts).toLocaleTimeString()}  ${entry.message}`).join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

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
    </div>
  )
}
