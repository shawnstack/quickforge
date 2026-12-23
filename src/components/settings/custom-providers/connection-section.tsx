import { useState } from 'react'
import { Eye, EyeOff, SlidersHorizontal } from 'lucide-react'
import type { CustomProvider } from '@/storage'
import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsSelect } from '@/components/settings/SettingsSelect'
import {
  connectionDraftOf,
  type ConnectionDraft,
  type HeaderRow,
  type ProviderProtocol,
} from './shared'

export type ConnectionSectionProps = {
  provider: CustomProvider
  isDraft: boolean
  keyConfigured: boolean
  onRevealKey: () => Promise<string>
  onSaveConnection: (draft: ConnectionDraft, apiKey: string) => boolean | Promise<boolean>
  onSaveKey: (value: string) => boolean | Promise<boolean>
}

const sameDraft = (a: ConnectionDraft, b: ConnectionDraft) =>
  a.name === b.name && a.baseUrl === b.baseUrl && a.protocol === b.protocol
  && a.headerRows.length === b.headerRows.length
  && a.headerRows.every((row, index) => row.key === b.headerRows[index].key && row.value === b.headerRows[index].value)

const PROTOCOL_OPTIONS: { value: ProviderProtocol; labelKey: 'apiFormatChatCompletions' | 'apiFormatAnthropicMessages' }[] = [
  { value: 'openai-completions', labelKey: 'apiFormatChatCompletions' },
  { value: 'anthropic-messages', labelKey: 'apiFormatAnthropicMessages' },
]

export function ConnectionSection(props: ConnectionSectionProps) {
  const { provider, isDraft, keyConfigured, onRevealKey, onSaveConnection, onSaveKey } = props
  const [baseline, setBaseline] = useState<ConnectionDraft>(() => connectionDraftOf(provider))
  const [draft, setDraft] = useState<ConnectionDraft>(baseline)
  const [keyValue, setKeyValue] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const [keyFromStore, setKeyFromStore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [headersOpen, setHeadersOpen] = useState(baseline.headerRows.length > 0 || baseline.protocol === 'anthropic-messages')

  const dirty = !sameDraft(draft, baseline) || (!keyFromStore && keyValue.trim() !== '')

  const update = (patch: Partial<ConnectionDraft>) => setDraft((current) => ({ ...current, ...patch }))

  /**
   * 已保存的密钥不回填输入框（避免明文常驻 DOM），但「查看」需要能看到内容：
   * 首次点击眼睛时按需拉取一次明文，只放在本地 state 里，不参与脏状态。
   */
  const toggleKeyVisible = async () => {
    if (keyVisible) {
      setKeyVisible(false)
      return
    }
    if (!keyValue && keyConfigured) {
      setRevealing(true)
      try {
        const stored = await onRevealKey()
        if (stored) {
          setKeyValue(stored)
          setKeyFromStore(true)
        }
      } finally {
        setRevealing(false)
      }
    }
    setKeyVisible(true)
  }

  const saveConnection = async () => {
    setSaving(true)
    try {
      const ok = await onSaveConnection(draft, keyFromStore ? '' : keyValue)
      if (ok) {
        setBaseline(draft)
        setKeyValue('')
        setKeyFromStore(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const updateHeaderRow = (index: number, field: keyof HeaderRow, value: string) => {
    update({ headerRows: draft.headerRows.map((row, i) => (i === index ? { ...row, [field]: value } : row)) })
  }

  return (
    <section className="quickforge-providers-section" aria-label={t('connectionSection')}>
      <div className="quickforge-providers-connection-stack">
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('providerName')}</span>
          <input
            className="quickforge-settings-input"
            value={draft.name}
            placeholder={t('providerNamePlaceholder')}
            onChange={(event) => update({ name: event.currentTarget.value })}
          />
        </label>

        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">Base URL</span>
          <input
            className="quickforge-settings-input quickforge-settings-mono"
            value={draft.baseUrl}
            placeholder={draft.protocol === 'anthropic-messages' ? 'e.g., https://api.anthropic.com' : 'e.g., http://localhost:4000/v1'}
            onChange={(event) => update({ baseUrl: event.currentTarget.value })}
          />
        </label>

        <div className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('protocolType')}<InfoTip label={t('protocolHelp')} /></span>
          <SettingsSelect
            value={draft.protocol}
            label={t('protocolType')}
            onChange={(value) => update({ protocol: value as ProviderProtocol })}
            options={PROTOCOL_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
          />
        </div>

        <div className="quickforge-settings-form-row">
          <div className="quickforge-providers-key-label">
            <span className="quickforge-settings-form-label">
              {t('apiKey')}
              <span className={`quickforge-settings-badge ${keyConfigured ? 'quickforge-settings-badge-success' : 'quickforge-settings-badge-warning'}`}>
                {keyConfigured ? t('keyConfigured') : t('keyNotConfigured')}
              </span>
            </span>
            {keyConfigured
              ? (
                <button
                  className="quickforge-providers-key-clear"
                  type="button"
                  onClick={() => void Promise.resolve(onSaveKey(''))}
                >
                  {t('clearKey')}
                </button>
              )
              : null}
          </div>
          <div className="quickforge-settings-inline-field">
            <input
              className="quickforge-settings-input quickforge-settings-mono"
              value={keyValue}
              type={keyVisible ? 'text' : 'password'}
              name="qf-provider-api-key"
              autoComplete="new-password"
              placeholder={keyConfigured && !keyValue ? t('storedKeyHiddenHint') : t('apiKeyPlaceholder')}
              aria-label={t('apiKeyPlaceholder')}
              onChange={(event) => { setKeyValue(event.currentTarget.value); setKeyFromStore(false) }}
            />
            <button
              className="quickforge-settings-inline-field-button"
              type="button"
              disabled={revealing}
              title={keyVisible ? t('hideApiKey') : t('showApiKey')}
              aria-label={keyVisible ? t('hideApiKey') : t('showApiKey')}
              aria-pressed={keyVisible ? 'true' : 'false'}
              onClick={() => void toggleKeyVisible()}
            >
              {keyVisible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
          <div className="quickforge-providers-key-hint">
            {isDraft ? t('keySavedWithConnection') : t('keyStorageHint')}
          </div>
        </div>
      </div>

      <div className="quickforge-providers-headers-row">
        <button
          className="quickforge-settings-details-toggle"
          type="button"
          aria-expanded={headersOpen ? 'true' : 'false'}
          onClick={() => setHeadersOpen(!headersOpen)}
        >
          <span>{headersOpen ? '▾' : '▸'}</span>
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          {t('customHeaders')}
          <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('headersCount', { count: draft.headerRows.length })}</span>
        </button>
      </div>
      {headersOpen
        ? (
          <div className="quickforge-providers-headers-body">
            {draft.headerRows.length === 0
              ? null
              : draft.headerRows.map((row, index) => (
                <div className="quickforge-settings-subrow" key={index}>
                  <input
                    className="quickforge-settings-input"
                    value={row.key}
                    placeholder={t('headerName')}
                    aria-label={t('headerName')}
                    onChange={(event) => updateHeaderRow(index, 'key', event.currentTarget.value)}
                  />
                  <input
                    className="quickforge-settings-input"
                    value={row.value}
                    placeholder={t('headerValue')}
                    aria-label={t('headerValue')}
                    onChange={(event) => updateHeaderRow(index, 'value', event.currentTarget.value)}
                  />
                  <button
                    className="quickforge-settings-icon-action quickforge-settings-icon-action-danger"
                    type="button"
                    title={t('removeHeader')}
                    onClick={() => update({ headerRows: draft.headerRows.filter((_, i) => i !== index) })}
                  >
                    ✕
                  </button>
                </div>
              ))}
            <button
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
              type="button"
              onClick={() => update({ headerRows: [...draft.headerRows, { key: '', value: '' }] })}
            >
              + {t('addHeader')}
            </button>
          </div>
        )
        : null}

      {dirty || isDraft
        ? (
          <div className="quickforge-providers-dirtybar">
            <span>{dirty ? t('connectionDirty') : t('providerDraftBadge')}</span>
            {dirty
              ? (
                <button
                  className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                  type="button"
                  disabled={saving}
                  onClick={() => { setDraft(baseline); setKeyValue('') }}
                >
                  {t('discard')}
                </button>
              )
              : null}
            <button
              className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
              type="button"
              disabled={saving}
              onClick={() => void saveConnection()}
            >
              {t('saveConnection')}
            </button>
          </div>
        )
        : null}
    </section>
  )
}
