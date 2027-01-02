import { useState } from 'react'
import { ChevronRight, Eye, EyeOff, Plus, SlidersHorizontal, X } from 'lucide-react'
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
  expandSignal?: number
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
  const { provider, isDraft, keyConfigured, expandSignal = 0, onRevealKey, onSaveConnection, onSaveKey } = props
  const [baseline, setBaseline] = useState<ConnectionDraft>(() => connectionDraftOf(provider))
  const [draft, setDraft] = useState<ConnectionDraft>(baseline)
  const [keyValue, setKeyValue] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const [keyFromStore, setKeyFromStore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmClearKey, setConfirmClearKey] = useState(false)
  const [expanded, setExpanded] = useState(() => isDraft || !keyConfigured)
  const [lastExpandSignal, setLastExpandSignal] = useState(expandSignal)
  const [headersOpen, setHeadersOpen] = useState(baseline.headerRows.length > 0 || baseline.protocol === 'anthropic-messages')

  const expandRequested = expandSignal !== lastExpandSignal && expandSignal > 0
  if (expandSignal !== lastExpandSignal) {
    setLastExpandSignal(expandSignal)
    if (expandSignal > 0) {
      setExpanded(true)
    }
  }

  const dirty = !sameDraft(draft, baseline) || (!keyFromStore && keyValue.trim() !== '')
  const showForm = isDraft || expanded || expandRequested || dirty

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
      const nextKey = keyFromStore ? '' : keyValue
      const ok = await onSaveConnection(draft, nextKey)
      if (ok) {
        const willHaveKey = keyConfigured || nextKey.trim() !== ''
        setBaseline(draft)
        setKeyValue('')
        setKeyVisible(false)
        setKeyFromStore(false)
        setConfirmClearKey(false)
        if (willHaveKey) {
          setExpanded(false)
        }
      }
    } finally {
      setSaving(false)
    }
  }

  const handleClearKey = async () => {
    if (!confirmClearKey) {
      setConfirmClearKey(true)
      return
    }
    setConfirmClearKey(false)
    const ok = await Promise.resolve(onSaveKey(''))
    if (ok) {
      setKeyValue('')
      setKeyVisible(false)
      setKeyFromStore(false)
    }
  }

  const updateHeaderRow = (index: number, field: keyof HeaderRow, value: string) => {
    update({ headerRows: draft.headerRows.map((row, i) => (i === index ? { ...row, [field]: value } : row)) })
  }

  const protocolSummary = baseline.protocol === 'anthropic-messages'
    ? 'Anthropic Messages'
    : 'OpenAI Compatible'

  return (
    <section
      className={`quickforge-providers-section quickforge-providers-conn-panel${showForm ? ' quickforge-providers-conn-panel-open' : ''}${isDraft ? ' quickforge-providers-conn-panel-draft' : ''}`}
      aria-label={t('connectionSection')}
    >
      {!isDraft
        ? (
          <div className="quickforge-providers-conn-summary">
            <div className="quickforge-providers-conn-summary-meta">
              <span className="quickforge-providers-conn-kv">
                <span className="quickforge-providers-conn-k">{t('apiKey')}</span>
                {keyConfigured
                  ? (
                    <>
                      <span className="quickforge-providers-conn-v quickforge-settings-mono">••••••</span>
                      <span className="quickforge-settings-badge quickforge-settings-badge-success">{t('keyConfigured')}</span>
                    </>
                  )
                  : <span className="quickforge-settings-badge quickforge-settings-badge-warning">{t('keyNotConfigured')}</span>}
              </span>
              <span className="quickforge-providers-conn-kv">
                <span className="quickforge-providers-conn-k">{t('protocolLabel')}</span>
                <span className="quickforge-providers-conn-v">{protocolSummary}</span>
              </span>
              {baseline.headerRows.length > 0
                ? (
                  <span className="quickforge-providers-conn-kv">
                    <span className="quickforge-providers-conn-k">{t('headersLabel')}</span>
                    <span className="quickforge-settings-badge quickforge-settings-badge-muted">
                      {t('headersCount', { count: baseline.headerRows.length })}
                    </span>
                  </span>
                )
                : null}
            </div>
            <button
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact quickforge-providers-conn-toggle"
              type="button"
              aria-expanded={showForm ? 'true' : 'false'}
              onClick={() => {
                setConfirmClearKey(false)
                setExpanded(!showForm)
              }}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              {showForm ? t('collapseConnection') : t('editConnection')}
            </button>
          </div>
        )
        : null}

      {showForm
        ? (
          <div className="quickforge-providers-conn-body">
            <div className="quickforge-providers-conn-grid">
              <label className="quickforge-settings-form-row">
                <span className="quickforge-settings-form-label">{t('providerName')}</span>
                <input
                  className="quickforge-settings-input"
                  value={draft.name}
                  placeholder={t('providerNamePlaceholder')}
                  onChange={(event) => update({ name: event.currentTarget.value })}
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
                <div className="quickforge-providers-key-label">
                  <span className="quickforge-settings-form-label">
                    {t('apiKey')}
                    <span className={`quickforge-settings-badge ${keyConfigured ? 'quickforge-settings-badge-success' : 'quickforge-settings-badge-warning'}`}>
                      {keyConfigured ? t('keyConfigured') : t('keyNotConfigured')}
                    </span>
                  </span>
                  {keyConfigured && !isDraft
                    ? (
                      <button
                        className={`quickforge-providers-key-clear${confirmClearKey ? ' quickforge-providers-key-clear-confirm' : ''}`}
                        type="button"
                        onClick={() => void handleClearKey()}
                      >
                        {confirmClearKey ? t('confirmClearKey') : t('clearKey')}
                      </button>
                    )
                    : null}
                </div>
                <div className="quickforge-providers-key-field">
                  <input
                    className="quickforge-settings-input quickforge-settings-mono"
                    value={keyValue}
                    type={keyVisible ? 'text' : 'password'}
                    name="qf-provider-api-key"
                    autoComplete="new-password"
                    placeholder={keyConfigured && !keyValue ? t('storedKeyHiddenHint') : t('apiKeyPlaceholder')}
                    aria-label={t('apiKeyPlaceholder')}
                    onChange={(event) => {
                      setKeyValue(event.currentTarget.value)
                      setKeyFromStore(false)
                      setConfirmClearKey(false)
                    }}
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
              </div>
            </div>

            <div className="quickforge-providers-key-hint">
              {isDraft ? t('keySavedWithConnection') : t('keyStorageHint')}
            </div>

            <div className="quickforge-providers-headers-row">
              <button
                className="quickforge-settings-details-toggle"
                type="button"
                aria-expanded={headersOpen ? 'true' : 'false'}
                onClick={() => setHeadersOpen(!headersOpen)}
              >
                <ChevronRight
                  className="size-3.5 transition-transform duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)"
                  style={{ transform: headersOpen ? 'rotate(90deg)' : undefined }}
                  aria-hidden="true"
                />
                {t('customHeaders')}
                <span className="quickforge-settings-badge quickforge-settings-badge-muted">
                  {t('headersCount', { count: draft.headerRows.length })}
                </span>
              </button>
            </div>
            {headersOpen
              ? (
                <div className="quickforge-providers-headers-body">
                  {draft.headerRows.map((row, index) => (
                    <div className="quickforge-providers-header-kv" key={index}>
                      <input
                        className="quickforge-settings-input quickforge-settings-mono"
                        value={row.key}
                        placeholder={t('headerName')}
                        aria-label={t('headerName')}
                        onChange={(event) => updateHeaderRow(index, 'key', event.currentTarget.value)}
                      />
                      <input
                        className="quickforge-settings-input quickforge-settings-mono"
                        value={row.value}
                        placeholder={t('headerValue')}
                        aria-label={t('headerValue')}
                        onChange={(event) => updateHeaderRow(index, 'value', event.currentTarget.value)}
                      />
                      <button
                        className="quickforge-settings-icon-action quickforge-settings-icon-action-danger"
                        type="button"
                        title={t('removeHeader')}
                        aria-label={t('removeHeader')}
                        onClick={() => update({ headerRows: draft.headerRows.filter((_, i) => i !== index) })}
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <div>
                    <button
                      className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                      type="button"
                      onClick={() => update({ headerRows: [...draft.headerRows, { key: '', value: '' }] })}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      {t('addHeader')}
                    </button>
                  </div>
                </div>
              )
              : null}

            {dirty || isDraft
              ? (
                <div className="quickforge-providers-dirtybar">
                  <span className="quickforge-providers-dirtybar-copy">
                    <span className={`quickforge-providers-dot ${dirty ? 'quickforge-providers-dot-warn' : 'quickforge-providers-dot-draft'}`} />
                    <span>{dirty ? t('connectionDirty') : t('providerDraftUnsavedHint')}</span>
                  </span>
                  <div className="quickforge-providers-dirtybar-actions">
                    {dirty
                      ? (
                        <button
                          className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setDraft(baseline)
                            setKeyValue('')
                            setKeyFromStore(false)
                            setConfirmClearKey(false)
                          }}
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
                </div>
              )
              : null}
          </div>
        )
        : null}
    </section>
  )
}
