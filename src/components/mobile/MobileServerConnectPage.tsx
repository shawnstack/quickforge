import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, ChevronRight, MoreHorizontal, Pencil, Plus, Server, ShieldCheck, Trash2, X } from 'lucide-react'
import {
  buildMobileServerAppUrl,
  normalizeTailscaleServerUrl,
  readMobileServerSettings,
  saveMobileServerSettings,
  type MobileServerSettings,
} from '@/lib/mobile-server'
import { applyAppearanceSettings } from '@/lib/appearance-settings'
import { t } from '@/lib/i18n'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'

const CONNECT_ANIMATION_MS = 360
const BORDER_SUBTLE = 'border-[color-mix(in_oklab,var(--border)_60%,transparent)]'
const INPUT_FIELD_CLASS = 'mt-2 h-11 w-full rounded-xl border border-input bg-background px-3.5 text-[16px] outline-none transition-[border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring'

/** Brand hexagon bolt mark matching favicon.svg and Android launcher icon. */
function QuickForgeBrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <polygon points="32,6 52.78,18 52.78,42 32,54 11.22,42 11.22,18" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="4.5" strokeLinejoin="round" />
      <path d="M37.2 13 L22 34 L30.6 34 L26.8 50 L42.8 26 L33.8 26 Z" fill="currentColor" />
    </svg>
  )
}

/** Sort saved servers so the most recently used server stays at the top. */
function orderSavedServers(urls: string[], lastUsedUrl: string): string[] {
  if (!lastUsedUrl || !urls.includes(lastUsedUrl)) return urls
  return [lastUsedUrl, ...urls.filter((url) => url !== lastUsedUrl)]
}

/** Sync the native entry screen theme with the OS dark/light preference. */
function useSystemThemeSync() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => applyAppearanceSettings({ theme: media.matches ? 'dark' : 'light' })
    apply()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', apply)
      return () => media.removeEventListener('change', apply)
    }
    return undefined
  }, [])
}

export function MobileServerConnectPage() {
  useSystemThemeSync()

  const initialSettings = useMemo(() => readMobileServerSettings(), [])
  const [settings, setSettings] = useState<MobileServerSettings>(initialSettings)
  const [connectingUrl, setConnectingUrl] = useState<string | null>(null)
  const [showAddForm, setShowAddForm] = useState(initialSettings.urls.length === 0)
  const [serverUrl, setServerUrl] = useState('')
  const [aliasInput, setAliasInput] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [managingUrl, setManagingUrl] = useState<string | null>(null)
  const [editingUrl, setEditingUrl] = useState<string | null>(null)
  const [editingAlias, setEditingAlias] = useState('')
  const [deletingUrl, setDeletingUrl] = useState<string | null>(null)
  const deleteConfirmRef = useRef<HTMLElement>(null)

  useDialogFocusTrap(deleteConfirmRef, { enabled: Boolean(deletingUrl) })
  useModalIsolation(deleteConfirmRef, { enabled: Boolean(deletingUrl) })

  useEffect(() => {
    if (!deletingUrl) return undefined
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDeletingUrl(null)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [deletingUrl])

  useEffect(() => {
    if (!connectingUrl) return undefined
    const timer = window.setTimeout(() => {
      window.location.assign(buildMobileServerAppUrl(connectingUrl))
    }, CONNECT_ANIMATION_MS)
    return () => window.clearTimeout(timer)
  }, [connectingUrl])

  const orderedUrls = useMemo(
    () => orderSavedServers(settings.urls, settings.lastUsedUrl),
    [settings.urls, settings.lastUsedUrl],
  )

  const normalizedPreview = useMemo(() => {
    if (!serverUrl.trim()) return ''
    try {
      return normalizeTailscaleServerUrl(serverUrl)
    } catch {
      return ''
    }
  }, [serverUrl])

  const persistSettings = (nextSettings: MobileServerSettings) => {
    saveMobileServerSettings(nextSettings)
    setSettings(nextSettings)
  }

  const resetAddForm = () => {
    setServerUrl('')
    setAliasInput('')
    setError('')
  }

  const openAddForm = () => {
    resetAddForm()
    setSaved(false)
    setManagingUrl(null)
    setEditingUrl(null)
    setShowAddForm(true)
  }

  const addServer = (connectAfterSave: boolean) => {
    try {
      const normalized = normalizeTailscaleServerUrl(serverUrl)
      const urls = settings.urls.includes(normalized) ? settings.urls : [...settings.urls, normalized]
      const alias = aliasInput.trim()
      const aliases = { ...(settings.aliases ?? {}) }
      if (alias) aliases[normalized] = alias
      const nextSettings = {
        urls,
        aliases,
        lastUsedUrl: connectAfterSave ? normalized : settings.lastUsedUrl || normalized,
      }
      persistSettings(nextSettings)
      resetAddForm()
      setSaved(true)
      if (connectAfterSave) {
        setConnectingUrl(normalized)
      } else {
        setShowAddForm(false)
      }
    } catch (saveError) {
      setSaved(false)
      setError(saveError instanceof Error ? saveError.message : t('mobileServerSaveFailed'))
    }
  }

  const connect = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    addServer(true)
  }

  const connectServer = (url: string) => {
    try {
      persistSettings({ ...settings, lastUsedUrl: url })
      setConnectingUrl(url)
    } catch (connectError) {
      setError(connectError instanceof Error ? connectError.message : t('mobileServerConnectFailed'))
    }
  }

  const deleteServer = (url: string) => {
    try {
      const urls = settings.urls.filter((item) => item !== url)
      const aliases = { ...(settings.aliases ?? {}) }
      delete aliases[url]
      const lastUsedUrl = settings.lastUsedUrl === url ? urls[0] || '' : settings.lastUsedUrl
      persistSettings({ urls, aliases, lastUsedUrl })
      setManagingUrl(null)
      setDeletingUrl(null)
      if (editingUrl === url) {
        setEditingUrl(null)
        setEditingAlias('')
      }
      if (urls.length === 0) setShowAddForm(true)
      setError('')
      setSaved(false)
    } catch (deleteError) {
      setDeletingUrl(null)
      setError(deleteError instanceof Error ? deleteError.message : t('mobileServerDeleteFailed'))
    }
  }

  const startEditAlias = (url: string) => {
    setEditingUrl(url)
    setEditingAlias(settings.aliases?.[url] ?? '')
  }

  const cancelEditAlias = () => {
    setEditingUrl(null)
    setEditingAlias('')
  }

  const saveAlias = (url: string) => {
    const alias = editingAlias.trim()
    const aliases = { ...(settings.aliases ?? {}) }
    if (alias) aliases[url] = alias
    else delete aliases[url]
    persistSettings({ ...settings, aliases })
    cancelEditAlias()
    setManagingUrl(null)
  }

  const deletingLabel = deletingUrl
    ? settings.aliases?.[deletingUrl]?.trim() || deletingUrl
    : ''

  if (connectingUrl) {
    const connectingLabel = settings.aliases?.[connectingUrl]?.trim() || connectingUrl
    return (
      <main
        className="flex h-dvh flex-col items-center justify-center bg-background px-8 pb-[max(2rem,var(--qf-safe-bottom))] pt-[max(2rem,var(--qf-safe-top))] text-foreground"
        role="status"
        aria-live="polite"
      >
        <div className="relative flex size-24 items-center justify-center" aria-hidden="true">
          <span className="absolute inset-1 rounded-full bg-foreground/8 motion-safe:animate-ping" />
          <span className="absolute inset-2 rounded-full bg-foreground/10 motion-safe:animate-ping [animation-delay:0.35s]" />
          <div className="relative flex size-14 items-center justify-center rounded-2xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background shadow-quickforge">
            <QuickForgeBrandMark className="size-7 text-foreground" />
          </div>
        </div>
        <p className="mt-8 text-sm font-medium text-foreground">{t('mobileServerConnecting')}</p>
        <p className="mt-1.5 w-full max-w-xs truncate text-center font-mono text-xs text-muted-foreground">{connectingLabel}</p>
        <button
          type="button"
          className="mt-6 inline-flex h-9 items-center justify-center rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-4 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground active:scale-[0.97]"
          onClick={() => setConnectingUrl(null)}
        >
          {t('cancel')}
        </button>
      </main>
    )
  }

  return (
    <main className="h-dvh overflow-y-auto overscroll-y-contain bg-background px-5 pb-[max(2.5rem,calc(1.25rem+var(--qf-safe-bottom)))] pt-[max(2.25rem,calc(1.25rem+var(--qf-safe-top)))] text-foreground">
      <div className="mx-auto w-full max-w-md">
        <section className="mx-auto w-full max-w-md">
          <header className="mb-7 flex items-center gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background shadow-quickforge">
              <QuickForgeBrandMark className="size-6 text-foreground" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-semibold tracking-tight text-foreground">{t('mobileServerConnectTitle')}</h1>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t('mobileServerConnectDescription')}</p>
            </div>
          </header>

          {orderedUrls.length > 0 ? (
            <section aria-labelledby="quickforge-mobile-saved-servers">
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 id="quickforge-mobile-saved-servers" className="text-xs font-medium text-muted-foreground">
                  {t('mobileServerSavedServers')}
                </h2>
                <span className="text-xs text-muted-foreground">{t('mobileServerCount', { n: orderedUrls.length })}</span>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background">
                {orderedUrls.map((url) => {
                  const active = url === settings.lastUsedUrl
                  const alias = settings.aliases?.[url]?.trim()
                  const isManaging = managingUrl === url
                  const isEditing = editingUrl === url
                  return (
                    <div
                      key={url}
                      className="border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] last:border-b-0"
                    >
                      <div className={`flex min-h-[66px] items-stretch gap-1 p-1.5 transition-colors duration-(--quickforge-dur-fast) ${active ? 'bg-muted/35' : ''}`}>
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/70 active:scale-[0.99] active:bg-muted"
                          onClick={() => connectServer(url)}
                          title={t('mobileServerConnectTo', { name: alias || url })}
                        >
                          <span
                            className={`flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors ${active ? 'bg-background text-foreground shadow-2xs border border-[color-mix(in_oklab,var(--border)_60%,transparent)]' : 'bg-muted/60 text-muted-foreground'}`}
                          >
                            <Server className="size-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium text-foreground">
                                {alias || t('mobileServerFallbackName')}
                              </span>
                              {active ? (
                                <span className="shrink-0 rounded-full border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                  {t('mobileServerLastUsed')}
                                </span>
                              ) : null}
                            </span>
                            <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">{url}</span>
                          </span>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={`inline-flex w-10 shrink-0 items-center justify-center rounded-xl transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/70 hover:text-foreground active:scale-[0.95] ${isManaging ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}
                          onClick={() => {
                            setManagingUrl(isManaging ? null : url)
                            if (isManaging) cancelEditAlias()
                          }}
                          aria-label={t('mobileServerManage', { name: alias || url })}
                          title={t('mobileServerManageTitle')}
                          aria-expanded={isManaging}
                        >
                          {isManaging ? <X className="size-4" aria-hidden="true" /> : <MoreHorizontal className="size-5" aria-hidden="true" />}
                        </button>
                      </div>

                      {isManaging ? (
                        <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 px-3 py-3">
                          {isEditing ? (
                            <div>
                              <label className="block text-xs font-medium text-muted-foreground" htmlFor={`quickforge-mobile-alias-${url}`}>
                                {t('mobileServerAliasLabel')}
                              </label>
                              <input
                                id={`quickforge-mobile-alias-${url}`}
                                autoFocus
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                                value={editingAlias}
                                onChange={(event) => setEditingAlias(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') saveAlias(url)
                                  if (event.key === 'Escape') cancelEditAlias()
                                }}
                                placeholder={t('mobileServerAliasPlaceholder')}
                                className={INPUT_FIELD_CLASS}
                              />
                              <div className="mt-2.5 flex justify-end gap-2">
                                <button
                                  type="button"
                                  className="inline-flex h-9 items-center justify-center rounded-xl px-3 text-sm text-muted-foreground transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground active:scale-[0.97]"
                                  onClick={cancelEditAlias}
                                >
                                  {t('cancel')}
                                </button>
                                <button
                                  type="button"
                                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-[opacity,transform] duration-(--quickforge-dur-fast) hover:opacity-92 active:scale-[0.97] active:opacity-85"
                                  onClick={() => saveAlias(url)}
                                >
                                  <Check className="size-4" aria-hidden="true" />
                                  {t('save')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-sm text-foreground transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted active:scale-[0.97]"
                                onClick={() => startEditAlias(url)}
                              >
                                <Pencil className="size-4 text-muted-foreground" aria-hidden="true" />
                                {t('mobileServerEditAlias')}
                              </button>
                              <button
                                type="button"
                                className="group inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-sm text-foreground transition-[background-color,border-color,color,transform] duration-(--quickforge-dur-fast) hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive active:scale-[0.97] active:bg-destructive/15 active:text-destructive"
                                onClick={() => setDeletingUrl(url)}
                              >
                                <Trash2 className="size-4 text-muted-foreground transition-colors group-hover:text-destructive group-active:text-destructive" aria-hidden="true" />
                                {t('mobileServerDeleteServer')}
                              </button>
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>

              {!showAddForm ? (
                <button
                  type="button"
                  className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_70%,transparent)] bg-background text-sm font-medium text-foreground transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/70 active:scale-[0.98] active:bg-muted"
                  onClick={openAddForm}
                >
                  <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
                  {t('mobileServerAddServer')}
                </button>
              ) : null}

              {saved && !showAddForm ? (
                <p className="mt-2.5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground" role="status">
                  <Check className="size-3.5" aria-hidden="true" />
                  {t('mobileServerSaved')}
                </p>
              ) : null}
            </section>
          ) : null}

          {showAddForm ? (
            <section className={orderedUrls.length > 0 ? 'mt-6' : ''} aria-labelledby="quickforge-mobile-add-server">
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 id="quickforge-mobile-add-server" className="text-xs font-medium text-muted-foreground">
                  {orderedUrls.length > 0 ? t('mobileServerAddServer') : t('mobileServerAddFirstServer')}
                </h2>
                {orderedUrls.length > 0 ? (
                  <button
                    type="button"
                    className="rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground"
                    onClick={() => {
                      resetAddForm()
                      setShowAddForm(false)
                    }}
                  >
                    {t('mobileServerCollapse')}
                  </button>
                ) : null}
              </div>

              <form className="rounded-2xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background p-4 shadow-quickforge" onSubmit={connect}>
                <label className="block text-sm font-medium text-foreground" htmlFor="quickforge-mobile-server">
                  {t('mobileServerAddressLabel')}
                </label>
                <input
                  id="quickforge-mobile-server"
                  autoCapitalize="none"
                  autoCorrect="off"
                  inputMode="url"
                  spellCheck={false}
                  value={serverUrl}
                  onChange={(event) => {
                    setServerUrl(event.target.value)
                    setError('')
                    setSaved(false)
                  }}
                  placeholder="devbox.example.ts.net"
                  className="mt-2 h-11 w-full rounded-xl border border-input bg-background px-3.5 font-mono text-[16px] outline-none transition-[border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring"
                />
                {normalizedPreview ? (
                  <p className="mt-2 flex items-center gap-1.5 break-all text-xs text-muted-foreground">
                    <ShieldCheck className="size-3.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
                    <span>
                      {t('mobileServerWillConnectBefore')} <span className="font-mono text-foreground">{normalizedPreview}</span>
                    </span>
                  </p>
                ) : (
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">
                    {t('mobileServerAddressHintBefore')} <span className="font-mono">.ts.net</span> {t('mobileServerAddressHintMiddle')} <span className="font-mono">100.64.0.0/10</span> {t('mobileServerAddressHintAfter')}
                  </p>
                )}

                <label className="mt-4 block text-sm font-medium text-foreground" htmlFor="quickforge-mobile-server-alias">
                  {t('mobileServerAliasLabel')} <span className="font-normal text-muted-foreground">{t('mobileServerOptionalSuffix')}</span>
                </label>
                <input
                  id="quickforge-mobile-server-alias"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={aliasInput}
                  onChange={(event) => {
                    setAliasInput(event.target.value)
                    setError('')
                    setSaved(false)
                  }}
                  placeholder={t('mobileServerAliasPlaceholder')}
                  className={INPUT_FIELD_CLASS}
                />

                {error ? <p className="mt-3 text-xs font-medium text-destructive" role="alert">{error}</p> : null}

                <button
                  type="submit"
                  className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-[opacity,transform] duration-(--quickforge-dur-fast) hover:opacity-92 active:scale-[0.98] active:opacity-85"
                >
                  {t('mobileServerSaveAndConnect')}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="mt-2 inline-flex h-10 w-full items-center justify-center rounded-xl text-sm text-muted-foreground transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/60 hover:text-foreground active:scale-[0.98]"
                  onClick={() => addServer(false)}
                >
                  {t('mobileServerSaveOnly')}
                </button>
              </form>
            </section>
          ) : null}
        </section>
      </div>

      {deletingUrl ? (
        <div className="quickforge-mobile-sheet-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setDeletingUrl(null) }}>
          <section ref={deleteConfirmRef} className="quickforge-mobile-sheet w-full max-w-sm px-5 pb-5 pt-2" role="dialog" aria-modal="true" aria-labelledby="quickforge-mobile-delete-title">
            <div className="quickforge-mobile-sheet-handle-bar" aria-hidden="true">
              <div className="quickforge-mobile-sheet-handle" />
            </div>
            <h2 id="quickforge-mobile-delete-title" className="mt-2 text-base font-semibold text-foreground">{t('mobileServerDeleteConfirmTitle')}</h2>
            <p className="mt-1.5 break-all text-sm leading-6 text-muted-foreground">{t('mobileServerDeleteConfirmBody', { name: deletingLabel })}</p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                className={`inline-flex h-11 items-center justify-center rounded-xl border ${BORDER_SUBTLE} bg-background text-sm font-medium text-foreground transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted active:scale-[0.97]`}
                onClick={() => setDeletingUrl(null)}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                className="inline-flex h-11 items-center justify-center rounded-xl bg-destructive text-sm font-medium text-destructive-foreground transition-[opacity,transform] duration-(--quickforge-dur-fast) hover:opacity-92 active:scale-[0.97] active:opacity-85"
                onClick={() => deleteServer(deletingUrl)}
              >
                {t('delete')}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  )
}
