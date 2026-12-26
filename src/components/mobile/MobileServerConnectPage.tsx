import { useEffect, useMemo, useRef, useState, type FormEvent, type TouchEvent } from 'react'
import { Check, ChevronRight, MoreHorizontal, Pencil, Plus, Server, Trash2, X } from 'lucide-react'
import {
  buildMobileServerAppUrl,
  normalizeTailscaleServerUrl,
  readMobileServerSettings,
  saveMobileServerSettings,
  type MobileServerSettings,
} from '@/lib/mobile-server'
import { applyAppearanceSettings } from '@/lib/appearance-settings'
import { t } from '@/lib/i18n'
import { QuickForgeBrandIcon } from '@/components/brand-icon'
import { resolveSheetSwipeOffset, shouldDismissSheetBySwipe } from '@/components/ui/mobile-bottom-sheet-helpers'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import { MobileServerAddForm } from './MobileServerAddForm'

const CONNECT_ANIMATION_MS = 360
const BORDER_SUBTLE = 'border-[color-mix(in_oklab,var(--border)_60%,transparent)]'
const INPUT_FIELD_CLASS = 'quickforge-mobile-connect-input mt-2 min-h-[44px] w-full rounded-xl border border-input bg-background px-3.5 text-[16px] outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring'

/** Brand prism forge mark matching favicon.svg and desktop icon. */
function QuickForgeBrandMark({ className }: { className?: string }) {
  return <QuickForgeBrandIcon className={className} />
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
  const [deleteDragOffsetY, setDeleteDragOffsetY] = useState(0)
  const [deleteDragging, setDeleteDragging] = useState(false)
  const deleteDragRef = useRef<{ startX: number; startY: number; active: boolean; offsetY: number } | null>(null)
  const deleteConfirmRef = useRef<HTMLElement>(null)

  useModalIsolation(deleteConfirmRef, { enabled: Boolean(deletingUrl) })
  useDialogFocusTrap(deleteConfirmRef, { enabled: Boolean(deletingUrl), restoreFocus: true })

  const closeDeleteSheet = () => {
    deleteDragRef.current = null
    setDeleteDragging(false)
    setDeleteDragOffsetY(0)
    setDeletingUrl(null)
  }

  const handleDeleteTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    deleteDragRef.current = { startX: touch.clientX, startY: touch.clientY, active: false, offsetY: 0 }
  }

  const handleDeleteTouchMove = (event: TouchEvent<HTMLElement>) => {
    const state = deleteDragRef.current
    if (!state || event.touches.length !== 1) return
    const touch = event.touches[0]
    const deltaY = touch.clientY - state.startY
    const deltaX = Math.abs(touch.clientX - state.startX)
    if (!state.active) {
      if (deltaY <= 8) return
      if (deltaX > deltaY * 0.85) {
        deleteDragRef.current = null
        return
      }
      state.active = true
      setDeleteDragging(true)
    }
    const nextOffset = resolveSheetSwipeOffset(deltaY)
    state.offsetY = nextOffset
    setDeleteDragOffsetY(nextOffset)
  }

  const handleDeleteTouchEnd = () => {
    const state = deleteDragRef.current
    deleteDragRef.current = null
    if (!state || !state.active) return
    const shouldClose = shouldDismissSheetBySwipe(state.offsetY)
    setDeleteDragging(false)
    setDeleteDragOffsetY(0)
    if (shouldClose) setDeletingUrl(null)
  }

  useEffect(() => {
    if (!deletingUrl) return undefined
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        deleteDragRef.current = null
        setDeleteDragging(false)
        setDeleteDragOffsetY(0)
        setDeletingUrl(null)
      }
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
        className="quickforge-mobile-connect-shell quickforge-mobile-main-shell flex h-dvh flex-col items-center justify-center bg-background px-8 pb-[max(2rem,var(--qf-safe-bottom))] pt-[max(2rem,var(--qf-safe-top))] text-foreground"
        role="status"
        aria-live="polite"
      >
        <div className="relative flex size-24 items-center justify-center" aria-hidden="true">
          <span className="absolute inset-1 rounded-full bg-foreground/8 motion-safe:animate-ping" />
          <span className="absolute inset-2 rounded-full bg-foreground/10 motion-safe:animate-ping [animation-delay:0.35s]" />
          <div className="quickforge-mobile-connect-badge relative flex size-14 items-center justify-center rounded-2xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background shadow-quickforge">
            <QuickForgeBrandMark className="size-7 text-foreground" />
          </div>
        </div>
        <p className="mt-8 text-sm font-medium text-foreground">{t('mobileServerConnecting')}</p>
        <p className="mt-1.5 w-full max-w-xs truncate text-center font-mono text-xs text-muted-foreground">{connectingLabel}</p>
        <button
          type="button"
          className="quickforge-mobile-connect-pill mt-6 inline-flex min-h-[44px] items-center justify-center rounded-full border border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground active:scale-[0.97]"
          onClick={() => setConnectingUrl(null)}
        >
          {t('cancel')}
        </button>
      </main>
    )
  }

  return (
    <main className="quickforge-mobile-connect-shell quickforge-mobile-main-shell h-dvh overflow-y-auto overscroll-y-contain bg-background px-5 pb-[max(2.5rem,calc(1.25rem+var(--qf-safe-bottom)))] pt-[max(2.25rem,calc(1.25rem+var(--qf-safe-top)))] text-foreground">
      <div className="mx-auto w-full max-w-md">
        <section className="mx-auto w-full max-w-md">
          <header className="mb-7 flex items-center gap-3.5">
            <div className="quickforge-mobile-connect-badge flex size-11 shrink-0 items-center justify-center rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background shadow-quickforge">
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

              <div className="quickforge-mobile-connect-card overflow-hidden rounded-2xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background">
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
                          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/70 active:scale-[0.99] active:bg-muted"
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
                          className={`inline-flex min-h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/70 hover:text-foreground active:scale-[0.95] ${isManaging ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}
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
                                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3.5 text-sm text-muted-foreground transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground active:scale-[0.97]"
                                  onClick={cancelEditAlias}
                                >
                                  {t('cancel')}
                                </button>
                                <button
                                  type="button"
                                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-[opacity,transform] duration-(--quickforge-dur-fast) hover:opacity-92 active:scale-[0.97] active:opacity-85"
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
                                className="quickforge-mobile-connect-pill inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-sm text-foreground transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted active:scale-[0.97]"
                                onClick={() => startEditAlias(url)}
                              >
                                <Pencil className="size-4 text-muted-foreground" aria-hidden="true" />
                                {t('mobileServerEditAlias')}
                              </button>
                              <button
                                type="button"
                                className="quickforge-mobile-connect-pill group inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background text-sm text-foreground transition-[background-color,border-color,color,transform] duration-(--quickforge-dur-fast) hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive active:scale-[0.97] active:bg-destructive/15 active:text-destructive"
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
                  className="quickforge-mobile-connect-pill mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[color-mix(in_oklab,var(--border)_70%,transparent)] bg-background text-sm font-medium text-foreground transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/70 active:scale-[0.98] active:bg-muted"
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
            <MobileServerAddForm
              hasSavedServers={orderedUrls.length > 0}
              serverUrl={serverUrl}
              aliasInput={aliasInput}
              normalizedPreview={normalizedPreview}
              error={error}
              inputFieldClass={INPUT_FIELD_CLASS}
              onServerUrlChange={(value) => {
                setServerUrl(value)
                setError('')
                setSaved(false)
              }}
              onAliasInputChange={(value) => {
                setAliasInput(value)
                setError('')
                setSaved(false)
              }}
              onSubmit={connect}
              onSaveOnly={() => addServer(false)}
              onCollapse={() => {
                resetAddForm()
                setShowAddForm(false)
              }}
            />
          ) : null}
        </section>
      </div>

      {deletingUrl ? (
        <div className="quickforge-mobile-sheet-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) closeDeleteSheet() }}>
          <section
            ref={deleteConfirmRef}
            className={`quickforge-mobile-sheet ${deleteDragging ? 'is-dragging' : 'is-snapping'} w-full max-w-sm px-5 pb-5 pt-2`}
            style={deleteDragOffsetY > 0 ? { transform: `translateY(${deleteDragOffsetY}px)` } : undefined}
            role="dialog"
            aria-modal="true"
            aria-labelledby="quickforge-mobile-delete-title"
            onTouchStart={handleDeleteTouchStart}
            onTouchMove={handleDeleteTouchMove}
            onTouchEnd={handleDeleteTouchEnd}
            onTouchCancel={handleDeleteTouchEnd}
          >
            <div className="quickforge-mobile-sheet-handle-bar" aria-hidden="true">
              <div className="quickforge-mobile-sheet-handle" />
            </div>
            <h2 id="quickforge-mobile-delete-title" className="mt-2 text-base font-semibold text-foreground">{t('mobileServerDeleteConfirmTitle')}</h2>
            <p className="mt-1.5 break-all text-sm leading-6 text-muted-foreground">{t('mobileServerDeleteConfirmBody', { name: deletingLabel })}</p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                className={`quickforge-mobile-connect-pill inline-flex min-h-[44px] items-center justify-center rounded-xl border ${BORDER_SUBTLE} bg-background text-sm font-medium text-foreground transition-[background-color,transform] duration-(--quickforge-dur-fast) hover:bg-muted active:scale-[0.97]`}
                onClick={closeDeleteSheet}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-destructive text-sm font-medium text-destructive-foreground transition-[opacity,transform] duration-(--quickforge-dur-fast) hover:opacity-92 active:scale-[0.97] active:opacity-85"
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
