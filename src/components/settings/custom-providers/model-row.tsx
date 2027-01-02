import { useRef, useState } from 'react'
import { ChevronRight, Loader2, Trash2, X, Zap } from 'lucide-react'
import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import { formatTokenCount, modelDraftOf, type AnyModel, type ModelDraft } from './shared'

export type ModelTestOutcome = { ok: boolean; error?: string; durationMs?: number }

export type QuickTestState = {
  status: 'testing' | 'ok' | 'fail'
  error?: string
  durationMs?: number
}

function ModelCaps({ model }: { model: AnyModel }) {
  return (
    <span className="quickforge-settings-meta">
      {model.reasoning === true ? <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('reasoning')}</span> : null}
      {model.input?.includes('image') === true ? <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('modelVisionCapability')}</span> : null}
      {model.quickforgeHidden === true ? <span className="quickforge-settings-badge quickforge-settings-badge-warning">{t('modelHiddenBadge')}</span> : null}
    </span>
  )
}

export function ModelEditBody(props: {
  draft: ModelDraft
  testing: boolean
  testOutcome: ModelTestOutcome | null
  isNew?: boolean
  onUpdate: (patch: Partial<ModelDraft>) => void
  onTest: () => void
  onCancel: () => void
  onSave: () => void
  saveLabel: string
}) {
  const { draft, testing, testOutcome, isNew = false, onUpdate, onTest, onCancel, onSave, saveLabel } = props
  return (
    <div className="quickforge-providers-model-edit">
      <div className="quickforge-providers-model-edit-grid">
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('modelId')}</span>
          <input
            className="quickforge-settings-input quickforge-settings-mono"
            value={draft.modelId}
            placeholder={t('modelIdPlaceholder')}
            onChange={(event) => onUpdate({ modelId: event.currentTarget.value })}
          />
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('contextWindow')}</span>
          <input
            className="quickforge-settings-input quickforge-settings-mono"
            value={String(draft.contextWindow)}
            type="number"
            onChange={(event) => onUpdate({ contextWindow: Number(event.currentTarget.value) })}
          />
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('maxTokens')}</span>
          <input
            className="quickforge-settings-input quickforge-settings-mono"
            value={String(draft.maxTokens)}
            type="number"
            onChange={(event) => onUpdate({ maxTokens: Number(event.currentTarget.value) })}
          />
        </label>
      </div>

      <div className="quickforge-providers-model-toggles">
        <label className="quickforge-providers-toggle-item">
          <span className="quickforge-settings-switch quickforge-providers-switch-sm">
            <input
              type="checkbox"
              checked={draft.reasoning}
              onChange={(event) => onUpdate({ reasoning: event.currentTarget.checked })}
            />
            <span aria-hidden="true" />
          </span>
          <span>{t('reasoningModel')}</span>
        </label>
        <label className="quickforge-providers-toggle-item">
          <span className="quickforge-settings-switch quickforge-providers-switch-sm">
            <input
              type="checkbox"
              checked={draft.supportsImages}
              onChange={(event) => onUpdate({ supportsImages: event.currentTarget.checked })}
            />
            <span aria-hidden="true" />
          </span>
          <span className="quickforge-providers-toggle-label">
            {t('imageInputModel')}
            <InfoTip label={t('imageInputModelHelp')} />
          </span>
        </label>
      </div>

      <div className="quickforge-providers-model-edit-foot">
        <div className="quickforge-providers-model-edit-status">
          {testing
            ? <span className="quickforge-settings-status">{t('testingConnection')}</span>
            : testOutcome
              ? testOutcome.ok
                ? (
                  <span className="quickforge-settings-badge quickforge-settings-badge-success">
                    ✓ {testOutcome.durationMs !== undefined ? t('connectionOkMs', { ms: testOutcome.durationMs }) : t('connectionOk')}
                  </span>
                )
                : (
                  <span className="quickforge-providers-inline-error" role="alert">
                    ✗ {testOutcome.error || t('connectionFailed')}
                  </span>
                )
              : isNew
                ? <span className="quickforge-providers-key-hint">{t('newModelHint')}</span>
                : null}
        </div>
        <div className="quickforge-providers-model-edit-actions">
          <button
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            type="button"
            disabled={testing}
            onClick={onTest}
          >
            <Zap className="size-3.5" aria-hidden="true" />
            {t('testThisModel')}
          </button>
          <button
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            type="button"
            onClick={onCancel}
          >
            {t('cancel')}
          </button>
          <button
            className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
            type="button"
            onClick={onSave}
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ModelRow(props: {
  model: AnyModel
  index: number
  canDelete: boolean
  externalQuickState?: QuickTestState
  onSave: (index: number, draft: ModelDraft) => Promise<boolean>
  onRemove: (index: number) => void
  onToggleVisible: (index: number) => void
  onTest: (index: number, draft: ModelDraft) => Promise<ModelTestOutcome>
  onQuickTest: (index: number) => Promise<ModelTestOutcome>
  onDismissExternalQuick?: () => void
  onRequestEditConnection?: () => void
}) {
  const {
    model,
    index,
    canDelete,
    externalQuickState,
    onSave,
    onRemove,
    onToggleVisible,
    onTest,
    onQuickTest,
    onDismissExternalQuick,
    onRequestEditConnection,
  } = props
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<ModelDraft>(() => modelDraftOf(model))
  const [testing, setTesting] = useState(false)
  const [testOutcome, setTestOutcome] = useState<ModelTestOutcome | null>(null)
  const [localQuick, setLocalQuick] = useState<QuickTestState | null>(null)
  const quickSeqRef = useRef(0)

  const quickState = externalQuickState ?? localQuick

  const update = (patch: Partial<ModelDraft>) => setDraft((current) => ({ ...current, ...patch }))

  const save = async () => {
    const ok = await onSave(index, draft)
    if (ok) {
      setOpen(false)
      setTestOutcome(null)
    }
  }

  const test = async () => {
    setTesting(true)
    setTestOutcome(null)
    try {
      setTestOutcome(await onTest(index, draft))
    } finally {
      setTesting(false)
    }
  }

  const quickTest = async () => {
    const seq = ++quickSeqRef.current
    setLocalQuick({ status: 'testing' })
    try {
      const outcome = await onQuickTest(index)
      // 忽略早发晚到的测试结果，避免旧响应覆盖最新测试态
      if (quickSeqRef.current !== seq) return
      setLocalQuick(outcome.ok
        ? { status: 'ok', durationMs: outcome.durationMs }
        : { status: 'fail', error: outcome.error || '' })
    } catch (error) {
      if (quickSeqRef.current !== seq) return
      setLocalQuick({ status: 'fail', error: (error as Error)?.message || '' })
    }
  }

  const dismissQuick = () => {
    setLocalQuick(null)
    onDismissExternalQuick?.()
  }

  const hidden = model.quickforgeHidden === true
  const isQuickTesting = quickState?.status === 'testing'

  return (
    <div className={`quickforge-providers-model${open ? ' quickforge-providers-model-open' : ''}${hidden ? ' quickforge-providers-model-hidden' : ''}`}>
      <div className="quickforge-providers-model-main">
        <button
          className="quickforge-providers-model-trigger"
          type="button"
          aria-label={t('expandModel')}
          aria-expanded={open ? 'true' : 'false'}
          onClick={() => {
            setOpen(!open)
            setTestOutcome(null)
            if (!open) {
              setDraft(modelDraftOf(model))
            }
          }}
        >
          <ChevronRight
            className="quickforge-providers-model-chevron size-3.5 transition-transform duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)"
            style={{ transform: open ? 'rotate(90deg)' : undefined }}
            aria-hidden="true"
          />
          <span className="quickforge-providers-model-id" title={model.id}>{model.id}</span>
          <ModelCaps model={model} />
        </button>

        <span
          className="quickforge-providers-model-spec"
          title={`${(model.contextWindow ?? 0).toLocaleString()} ctx · ${(model.maxTokens ?? 0).toLocaleString()} out`}
        >
          {formatTokenCount(model.contextWindow)} ctx · {formatTokenCount(model.maxTokens)} out
        </span>

        <div className="quickforge-providers-model-actions">
          <button
            className="quickforge-settings-icon-action"
            type="button"
            title={t('testThisModel')}
            aria-label={t('testThisModel')}
            disabled={isQuickTesting}
            onClick={() => void quickTest()}
          >
            {isQuickTesting
              ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              : <Zap className="size-3.5" aria-hidden="true" />}
          </button>
          <label className="quickforge-settings-switch" title={t('showModelInSelectorsHelp')}>
            <input
              type="checkbox"
              checked={!hidden}
              aria-label={t('showModelInSelectors')}
              onChange={() => onToggleVisible(index)}
            />
            <span aria-hidden="true" />
          </label>
          {canDelete
            ? (
              <button
                className="quickforge-settings-icon-action quickforge-settings-icon-action-danger quickforge-providers-model-delete"
                type="button"
                title={t('delete')}
                aria-label={t('delete')}
                onClick={() => onRemove(index)}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </button>
            )
            : null}
        </div>
      </div>

      {quickState?.status === 'ok'
        ? (
          <div className="quickforge-providers-test-banner quickforge-providers-test-banner-ok" role="status" title={t('connectionOk')}>
            <span>
              ✓ {quickState.durationMs !== undefined ? t('connectionOkMs', { ms: quickState.durationMs }) : t('connectionOk')}
            </span>
            <button
              className="quickforge-providers-test-dismiss"
              type="button"
              aria-label={t('dismiss')}
              onClick={dismissQuick}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        )
        : null}

      {quickState?.status === 'fail'
        ? (
          <div
            className="quickforge-providers-test-banner quickforge-providers-test-banner-fail"
            role="alert"
            title={quickState.error || t('connectionFailed')}
          >
            <span className="quickforge-providers-test-banner-msg">✗ {quickState.error || t('connectionFailed')}</span>
            <div className="quickforge-providers-test-banner-actions">
              {onRequestEditConnection
                ? (
                  <button
                    className="quickforge-providers-test-link"
                    type="button"
                    onClick={onRequestEditConnection}
                  >
                    {t('configureConnection')}
                  </button>
                )
                : null}
              <button
                className="quickforge-providers-test-dismiss"
                type="button"
                aria-label={t('dismiss')}
                onClick={dismissQuick}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )
        : null}

      {open
        ? (
          <ModelEditBody
            draft={draft}
            testing={testing}
            testOutcome={testOutcome}
            onUpdate={update}
            onTest={() => void test()}
            onCancel={() => setOpen(false)}
            onSave={() => void save()}
            saveLabel={t('saveModel')}
          />
        )
        : null}
    </div>
  )
}
