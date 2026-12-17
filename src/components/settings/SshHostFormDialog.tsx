import { Loader2, Server, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { SshAuthType, SshHostInput, SshHostProfile } from '@/lib/ssh-types'
import { t } from '@/lib/i18n'

type SshHostFormDialogProps = {
  open: boolean
  editingHost: SshHostProfile | null
  allHosts: SshHostProfile[]
  onClose: () => void
  onSubmit: (input: SshHostInput, editingId?: string) => Promise<void>
}

function SshHostFormBody({
  editingHost,
  allHosts,
  onClose,
  onSubmit,
}: Omit<SshHostFormDialogProps, 'open'>) {
  const [name, setName] = useState(editingHost?.name || '')
  const [host, setHost] = useState(editingHost?.host || '')
  const [port, setPort] = useState(String(editingHost?.port || 22))
  const [username, setUsername] = useState(editingHost?.username || '')
  const [authType, setAuthType] = useState<SshAuthType>(editingHost?.authType || 'agent')
  const [privateKeyPath, setPrivateKeyPath] = useState(editingHost?.privateKeyPath || '')
  const [password, setPassword] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [clearSecret, setClearSecret] = useState(false)
  const [jumpHostId, setJumpHostId] = useState(editingHost?.jumpHostId || '')
  const [defaultRemotePath, setDefaultRemotePath] = useState(editingHost?.defaultRemotePath || '')
  const [autoInstallRuntime, setAutoInstallRuntime] = useState(editingHost ? editingHost.autoInstallRuntime !== false : true)
  const [readOnly, setReadOnly] = useState(Boolean(editingHost?.readOnly))
  const [disallowYolo, setDisallowYolo] = useState(Boolean(editingHost?.disallowYolo))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const jumpCandidates = allHosts.filter((h) => h.id !== editingHost?.id)

  const handleAuthTypeChange = (nextAuthType: SshAuthType) => {
    setAuthType(nextAuthType)
    if (nextAuthType !== 'password') setPassword('')
    if (nextAuthType !== 'key') setPassphrase('')
  }

  const handleSave = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      const trimmedPrivateKeyPath = privateKeyPath.trim()
      const trimmedDefaultRemotePath = defaultRemotePath.trim()
      const payload: SshHostInput = {
        name: name.trim() || undefined,
        host: host.trim(),
        port: Number.parseInt(port, 10) || 22,
        username: username.trim(),
        authType,
        privateKeyPath: editingHost ? trimmedPrivateKeyPath : (trimmedPrivateKeyPath || undefined),
        ...(clearSecret ? { clearSecret: true } : {}),
        ...(!clearSecret && authType === 'password' && password ? { password } : {}),
        ...(!clearSecret && authType === 'key' && passphrase ? { passphrase } : {}),
        jumpHostId: jumpHostId || '',
        defaultRemotePath: editingHost ? trimmedDefaultRemotePath : (trimmedDefaultRemotePath || undefined),
        autoInstallRuntime,
        readOnly,
        disallowYolo,
      }
      await onSubmit(payload, editingHost?.id)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={(ev) => void handleSave(ev)}
        className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-xl border border-border bg-background shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">
              {editingHost ? t('sshEditHost') : t('sshAddHost')}
            </h2>
          </div>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-muted-foreground">{t('sshHostNameLabel')}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="dev-gpu-01"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground outline-none focus-visible:border-ring"
              />
            </label>
            <label className="space-y-1">
              <span className="text-muted-foreground">{t('sshUsernameLabel')} *</span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ubuntu"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground outline-none focus-visible:border-ring"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-2 space-y-1">
              <span className="text-muted-foreground">{t('sshHostLabel')} *</span>
              <input
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="10.0.0.12"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-foreground outline-none focus-visible:border-ring"
              />
            </label>
            <label className="space-y-1">
              <span className="text-muted-foreground">{t('sshPortLabel')}</span>
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-foreground outline-none focus-visible:border-ring"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-muted-foreground">{t('sshAuthTypeLabel')}</span>
              <select
                value={authType}
                onChange={(e) => handleAuthTypeChange(e.target.value as SshAuthType)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground outline-none focus-visible:border-ring"
              >
                <option value="agent">SSH Agent</option>
                <option value="key">{t('sshAuthPrivateKey')}</option>
                <option value="password">{t('sshAuthPassword')}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-muted-foreground">{t('sshJumpHostLabel')}</span>
              <select
                value={jumpHostId}
                onChange={(e) => setJumpHostId(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground outline-none focus-visible:border-ring"
              >
                <option value="">{t('sshNoJumpHost')}</option>
                {jumpCandidates.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} ({h.host})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {authType !== 'password' && (
            <label className="block space-y-1">
              <span className="text-muted-foreground">
                {t('sshPrivateKeyPathLabel')} {authType === 'key' ? '*' : ''}
              </span>
              <input
                type="text"
                required={authType === 'key'}
                value={privateKeyPath}
                onChange={(e) => setPrivateKeyPath(e.target.value)}
                placeholder="~/.ssh/id_ed25519"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-foreground outline-none focus-visible:border-ring"
              />
            </label>
          )}

          {authType === 'password' && (
            <label className="block space-y-1">
              <span className="text-muted-foreground">{t('sshPasswordLabel')}</span>
              <input
                type="password"
                value={password}
                disabled={clearSecret}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (e.target.value) setClearSecret(false)
                }}
                placeholder={editingHost?.hasSavedSecret && !clearSecret ? t('sshSecretSavedPlaceholder') : ''}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground outline-none focus-visible:border-ring"
              />
            </label>
          )}

          {authType === 'key' && (
            <label className="block space-y-1">
              <span className="text-muted-foreground">{t('sshPassphraseLabel')}</span>
              <input
                type="password"
                value={passphrase}
                disabled={clearSecret}
                onChange={(e) => {
                  setPassphrase(e.target.value)
                  if (e.target.value) setClearSecret(false)
                }}
                placeholder={editingHost?.hasSavedSecret && !clearSecret ? t('sshSecretSavedPlaceholder') : t('sshOptionalPlaceholder')}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground outline-none focus-visible:border-ring"
              />
            </label>
          )}

          {editingHost?.hasSavedSecret && (
            <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
              <input
                type="checkbox"
                data-ssh-clear-secret="true"
                checked={clearSecret}
                onChange={(e) => {
                  const checked = e.target.checked
                  setClearSecret(checked)
                  if (checked) {
                    setPassword('')
                    setPassphrase('')
                  }
                }}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-foreground">{t('sshClearSavedSecret')}</div>
                <div className="text-[11px] text-muted-foreground">{t('sshClearSavedSecretHint')}</div>
              </div>
            </label>
          )}

          <label className="block space-y-1">
            <span className="text-muted-foreground">{t('sshDefaultRemotePathLabel')}</span>
            <input
              type="text"
              value={defaultRemotePath}
              onChange={(e) => setDefaultRemotePath(e.target.value)}
              placeholder="/home/ubuntu/workspace"
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-foreground outline-none focus-visible:border-ring"
            />
          </label>

          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={autoInstallRuntime}
                onChange={(e) => setAutoInstallRuntime(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-foreground">{t('sshAutoInstallRuntime')}</div>
                <div className="text-[11px] text-muted-foreground">{t('sshAutoInstallRuntimeHint')}</div>
              </div>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={readOnly}
                onChange={(e) => setReadOnly(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-foreground">{t('sshReadOnlyOption')}</div>
                <div className="text-[11px] text-muted-foreground">{t('sshReadOnlyOptionHint')}</div>
              </div>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={disallowYolo}
                onChange={(e) => setDisallowYolo(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-medium text-foreground">{t('sshDisallowYoloOption')}</div>
                <div className="text-[11px] text-muted-foreground">{t('sshDisallowYoloOptionHint')}</div>
              </div>
            </label>
          </div>

          {error && (
            <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            {t('save')}
          </Button>
        </div>
      </form>
    </div>
  )
}

/** Modal form for creating or editing an SSH host profile. */
export function SshHostFormDialog({ open, editingHost, allHosts, onClose, onSubmit }: SshHostFormDialogProps) {
  if (!open) return null
  return (
    <SshHostFormBody
      key={editingHost?.id ?? 'new'}
      editingHost={editingHost}
      allHosts={allHosts}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  )
}
