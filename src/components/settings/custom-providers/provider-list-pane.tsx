import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { CustomProvider } from '@/storage'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { t } from '@/lib/i18n'
import {
  PRESET_KEYS,
  PROVIDER_PRESETS,
  presetLabel,
  protocolShortLabel,
  stripUrlProtocol,
  type AnyModel,
  type PresetKey,
} from './shared'

export type ProviderListPaneProps = {
  providers: CustomProvider[]
  draftProvider: CustomProvider | null
  selectedId: string | null
  keyConfigured: Record<string, boolean>
  loading: boolean
  onSelect: (id: string) => void
  onAddPreset: (preset: PresetKey) => void
  onDelete: (provider: CustomProvider) => void
}

function providerDisplayName(provider: CustomProvider) {
  return provider.name.trim() || t('newProviderFallback')
}

function ProviderRow(props: {
  provider: CustomProvider
  isDraft: boolean
  selected: boolean
  keyConfigured: boolean
  onSelect: () => void
  onDelete: () => void
}) {
  const { provider, isDraft, selected, keyConfigured, onSelect, onDelete } = props
  const models = provider.models ?? []
  const visibleCount = models.filter((model) => (model as AnyModel).quickforgeHidden !== true).length
  const dotClass = isDraft
    ? 'quickforge-providers-dot-draft'
    : keyConfigured
      ? 'quickforge-providers-dot-ok'
      : 'quickforge-providers-dot-warn'
  const dotLabel = isDraft
    ? t('providerDraftBadge')
    : keyConfigured
      ? t('keyConfigured')
      : t('keyNotConfigured')
  const hostText = stripUrlProtocol(provider.baseUrl) || '—'

  return (
    <div className={`quickforge-providers-row${selected ? ' quickforge-providers-row-active' : ''}`}>
      <button
        type="button"
        className="quickforge-providers-row-main"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
      >
        <span className="quickforge-providers-row-top">
          <span
            className={`quickforge-providers-dot ${dotClass}`}
            title={dotLabel}
            aria-label={dotLabel}
          />
          <span className="quickforge-providers-row-name">{providerDisplayName(provider)}</span>
          {isDraft
            ? <span className="quickforge-settings-badge quickforge-settings-badge-info">{t('providerDraftBadge')}</span>
            : (
              <span
                className="quickforge-providers-row-ratio"
                title={t('modelsVisibleCount', { visible: visibleCount, count: models.length })}
              >
                {visibleCount}/{models.length}
              </span>
            )}
        </span>
        <span className="quickforge-providers-row-sub">
          <span className="quickforge-providers-row-url">{hostText}</span>
          <span className="quickforge-providers-row-proto">{protocolShortLabel(provider)}</span>
        </span>
      </button>
      <button
        className="quickforge-providers-row-delete"
        type="button"
        title={t('delete')}
        aria-label={t('confirmDeleteProvider', { name: providerDisplayName(provider) })}
        onClick={(event) => {
          event.stopPropagation()
          onDelete()
        }}
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}

export function ProviderListPane(props: ProviderListPaneProps) {
  const { providers, draftProvider, selectedId, keyConfigured, loading, onSelect, onAddPreset, onDelete } = props
  const [addOpen, setAddOpen] = useState(false)
  const addAnchorRef = useRef<HTMLDivElement>(null)
  const isMobileViewport = useMobileViewport()

  useEffect(() => {
    if (!addOpen || isMobileViewport || typeof document === 'undefined') return
    const onDocClick = (event: MouseEvent) => {
      if (!addAnchorRef.current?.contains(event.target as Node)) {
        setAddOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [addOpen, isMobileViewport])

  const pickPreset = (key: PresetKey) => {
    setAddOpen(false)
    onAddPreset(key)
  }

  const rows = [
    ...(draftProvider
      ? [{ provider: draftProvider, isDraft: true, id: 'draft' }]
      : []),
    ...providers.map((provider) => ({ provider, isDraft: false, id: provider.id })),
  ]

  return (
    <nav className="quickforge-providers-list" aria-label={t('customModelsTitle')}>
      <div className="quickforge-providers-list-head">
        <div className="quickforge-providers-list-title">
          {t('providersListTitle')}
          <span className="quickforge-providers-list-count">{t('providersCount', { count: rows.length })}</span>
        </div>
        <div className="quickforge-providers-add-anchor" ref={addAnchorRef}>
          <button
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            type="button"
            aria-haspopup="menu"
            aria-expanded={addOpen ? 'true' : 'false'}
            onClick={() => setAddOpen(!addOpen)}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t('addProvider')}
          </button>
          {addOpen
            ? isMobileViewport
              ? (
                <MobileBottomSheet open title={t('addProvider')} ariaLabel={t('addProvider')} onClose={() => setAddOpen(false)}>
                  <div className="flex flex-col gap-1.5 py-1" role="menu" aria-label={t('addProvider')}>
                    <div className="quickforge-providers-popover-label">{t('presetGroupQuick')}</div>
                    {PRESET_KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        role="menuitem"
                        className="quickforge-mobile-sheet-action flex min-h-12 w-full flex-col items-start justify-center gap-0.5 px-3.5 py-2 text-left"
                        onClick={() => pickPreset(key)}
                      >
                        <span className="text-sm font-medium text-foreground">{presetLabel(key)}</span>
                        <span className="w-full truncate font-mono text-xs text-muted-foreground">{PROVIDER_PRESETS[key].baseUrl}</span>
                      </button>
                    ))}
                    <div className="quickforge-mobile-sheet-sep" />
                    <div className="quickforge-providers-popover-label">{t('presetGroupCustom')}</div>
                    <button
                      type="button"
                      role="menuitem"
                      className="quickforge-mobile-sheet-action flex min-h-12 w-full flex-col items-start justify-center gap-0.5 px-3.5 py-2 text-left"
                      onClick={() => pickPreset('custom')}
                    >
                      <span className="text-sm font-medium text-foreground">{t('presetManual')}</span>
                      <span className="w-full truncate text-xs text-muted-foreground">{t('presetManualSub')}</span>
                    </button>
                  </div>
                </MobileBottomSheet>
              )
              : (
                <div className="quickforge-providers-popover" role="menu" aria-label={t('addProvider')}>
                  <div className="quickforge-providers-popover-label">{t('presetGroupQuick')}</div>
                  {PRESET_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitem"
                      className="quickforge-providers-popover-item"
                      onClick={() => pickPreset(key)}
                    >
                      <span className="quickforge-providers-popover-item-title">{presetLabel(key)}</span>
                      <span className="quickforge-providers-popover-item-sub">{PROVIDER_PRESETS[key].baseUrl}</span>
                    </button>
                  ))}
                  <div className="quickforge-providers-popover-sep" />
                  <div className="quickforge-providers-popover-label">{t('presetGroupCustom')}</div>
                  <button
                    type="button"
                    role="menuitem"
                    className="quickforge-providers-popover-item"
                    onClick={() => pickPreset('custom')}
                  >
                    <span className="quickforge-providers-popover-item-title">{t('presetManual')}</span>
                    <span className="quickforge-providers-popover-item-sub">{t('presetManualSub')}</span>
                  </button>
                </div>
              )
            : null}
        </div>
      </div>
      <div className="quickforge-providers-rows">
        {loading
          ? <div className="quickforge-settings-empty-row">{t('loading')}</div>
          : rows.length === 0
            ? <div className="quickforge-settings-empty-row">{t('noProviders')}</div>
            : rows.map((row) => (
              <ProviderRow
                key={row.id}
                provider={row.provider}
                isDraft={row.isDraft}
                selected={selectedId === row.id}
                keyConfigured={row.isDraft ? false : keyConfigured[row.id] === true}
                onSelect={() => onSelect(row.id)}
                onDelete={() => onDelete(row.provider)}
              />
            ))}
      </div>
    </nav>
  )
}
