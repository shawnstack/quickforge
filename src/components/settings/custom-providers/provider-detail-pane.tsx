import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, Copy, MoreHorizontal, Plus, Trash2, Zap } from 'lucide-react'
import type { CustomProvider } from '@/storage'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { t } from '@/lib/i18n'
import { PRESET_KEYS, presetLabel, protocolShortLabel, type PresetKey } from './shared'

export type ProviderDetailPaneProps = {
  provider: CustomProvider
  isDraft: boolean
  hasVisibleModels?: boolean
  onTestVisible?: () => void
  onDelete: () => void
  onBack: () => void
  children: ReactNode
}

export function ProviderDetailPane(props: ProviderDetailPaneProps) {
  const { provider, isDraft, hasVisibleModels = false, onTestVisible, onDelete, onBack, children } = props
  const [menuOpen, setMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const menuAnchorRef = useRef<HTMLDivElement>(null)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isMobileViewport = useMobileViewport()

  useEffect(() => {
    if (!menuOpen || isMobileViewport || typeof document === 'undefined') return
    const onDocClick = (event: MouseEvent) => {
      if (!menuAnchorRef.current?.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [menuOpen, isMobileViewport])

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const copyBaseUrl = async () => {
    const url = provider.baseUrl?.trim()
    if (!url) return
    try {
      await globalThis.navigator?.clipboard?.writeText(url)
    } catch {
      // 剪贴板不可用时静默降级，不阻断页面交互
    }
    setCopied(true)
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current)
    }
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null
      setCopied(false)
    }, 1800)
  }

  const displayName = provider.name.trim() || t('newProviderFallback')
  const hasBaseUrl = Boolean(provider.baseUrl?.trim())

  return (
    <div className="quickforge-providers-detail">
      <div className="quickforge-providers-detail-head">
        <div className="quickforge-providers-detail-title">
          <div className="quickforge-providers-detail-name">
            <button
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact quickforge-providers-back"
              type="button"
              onClick={onBack}
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              {t('back')}
            </button>
            <span className="quickforge-providers-detail-name-text">{displayName}</span>
            {isDraft ? <span className="quickforge-settings-badge quickforge-settings-badge-info">{t('providerDraftBadge')}</span> : null}
            <span className="quickforge-settings-badge quickforge-settings-badge-muted">{protocolShortLabel(provider)}</span>
          </div>
          {hasBaseUrl
            ? (
              <button
                type="button"
                className="quickforge-providers-detail-host-btn"
                title={t('copyBaseUrl')}
                onClick={() => void copyBaseUrl()}
              >
                <span className="quickforge-providers-detail-host">{provider.baseUrl}</span>
                {copied
                  ? (
                    <span className="quickforge-providers-copied-tag">
                      <Check className="size-3" aria-hidden="true" />
                      {t('baseUrlCopied')}
                    </span>
                  )
                  : <Copy className="size-3 shrink-0" aria-hidden="true" />}
              </button>
            )
            : <div className="quickforge-providers-detail-host">—</div>}
        </div>
        <div className="quickforge-providers-add-anchor" ref={menuAnchorRef}>
          <button
            className="quickforge-settings-icon-action"
            type="button"
            title={t('more')}
            aria-label={t('more')}
            aria-haspopup="menu"
            aria-expanded={menuOpen ? 'true' : 'false'}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </button>
          {menuOpen
            ? isMobileViewport
              ? (
                <MobileBottomSheet open title={displayName} ariaLabel={t('more')} onClose={() => setMenuOpen(false)}>
                  <div className="flex flex-col gap-1.5 py-1" role="menu" aria-label={t('more')}>
                    {onTestVisible
                      ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground disabled:opacity-45"
                          disabled={isDraft || !hasVisibleModels}
                          onClick={() => { setMenuOpen(false); onTestVisible() }}
                        >
                          <Zap className="size-4 text-muted-foreground" aria-hidden="true" />
                          <span>{t('testVisibleModels')}</span>
                        </button>
                      )
                      : null}
                    <button
                      type="button"
                      role="menuitem"
                      className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground disabled:opacity-45"
                      disabled={!hasBaseUrl}
                      onClick={() => { setMenuOpen(false); void copyBaseUrl() }}
                    >
                      <Copy className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span>{t('copyBaseUrl')}</span>
                    </button>
                    <div className="quickforge-mobile-sheet-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-destructive"
                      onClick={() => { setMenuOpen(false); onDelete() }}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span>{isDraft ? t('discardDraft') : t('deleteProvider')}</span>
                    </button>
                  </div>
                </MobileBottomSheet>
              )
              : (
                <div className="quickforge-providers-popover quickforge-providers-menu" role="menu">
                  {onTestVisible
                    ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="quickforge-providers-popover-item quickforge-providers-menu-row"
                        disabled={isDraft || !hasVisibleModels}
                        onClick={() => { setMenuOpen(false); onTestVisible() }}
                      >
                        <Zap className="size-3.5" aria-hidden="true" />
                        {t('testVisibleModels')}
                      </button>
                    )
                    : null}
                  <button
                    type="button"
                    role="menuitem"
                    className="quickforge-providers-popover-item quickforge-providers-menu-row"
                    disabled={!hasBaseUrl}
                    onClick={() => { setMenuOpen(false); void copyBaseUrl() }}
                  >
                    <Copy className="size-3.5" aria-hidden="true" />
                    {t('copyBaseUrl')}
                  </button>
                  <div className="quickforge-providers-popover-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="quickforge-providers-popover-item quickforge-providers-menu-row quickforge-providers-menu-danger"
                    onClick={() => { setMenuOpen(false); onDelete() }}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    {isDraft ? t('discardDraft') : t('deleteProvider')}
                  </button>
                </div>
              )
            : null}
        </div>
      </div>
      <div className="quickforge-providers-detail-body">
        {children}
      </div>
    </div>
  )
}

export type ProviderDetailEmptyProps = {
  hasProviders?: boolean
  onAddPreset?: (preset: PresetKey) => void
}

export function ProviderDetailEmpty({ hasProviders = true, onAddPreset }: ProviderDetailEmptyProps) {
  if (!hasProviders && onAddPreset) {
    return (
      <div className="quickforge-providers-detail quickforge-providers-detail-empty">
        <div className="quickforge-providers-empty-guide">
          <div className="quickforge-providers-empty-title">{t('noProvidersTitle')}</div>
          <div className="quickforge-providers-empty-desc">{t('noProvidersDesc')}</div>
          <div className="quickforge-providers-preset-chips">
            {PRESET_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                onClick={() => onAddPreset(key)}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                {presetLabel(key)}
              </button>
            ))}
            <button
              type="button"
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
              onClick={() => onAddPreset('custom')}
            >
              {t('presetManual')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="quickforge-providers-detail quickforge-providers-detail-empty">
      <div className="quickforge-settings-empty-row">{t('selectProviderHint')}</div>
    </div>
  )
}
