import { useState } from 'react'
import { Download, Loader2, Plus, Search, X } from 'lucide-react'
import type { CustomProvider } from '@/storage'
import { t } from '@/lib/i18n'
import { emptyModelDraft, type AnyModel, type ModelDraft } from './shared'
import { ModelEditBody, ModelRow, type ModelTestOutcome, type QuickTestState } from './model-row'

export { ModelRow, type ModelTestOutcome, type QuickTestState }

export type ModelListSectionProps = {
  provider: CustomProvider
  notice: string
  discovering: boolean
  canDiscover: boolean
  quickTestStates?: Record<string, QuickTestState>
  onSaveModel: (index: number | 'new', draft: ModelDraft) => Promise<boolean>
  onRemoveModel: (index: number) => void
  onToggleVisible: (index: number) => void
  onBatchSetVisible?: (indices: number[], visible: boolean) => void
  onTestModel: (index: number | 'new', draft: ModelDraft) => Promise<ModelTestOutcome>
  onQuickTest: (index: number) => Promise<ModelTestOutcome>
  onDismissQuickTest?: (modelId: string) => void
  onRequestEditConnection?: () => void
  onDiscover: () => void
}

type ModelVisibilityFilter = 'all' | 'visible' | 'hidden'

export function ModelListSection(props: ModelListSectionProps) {
  const {
    provider,
    notice,
    discovering,
    canDiscover,
    quickTestStates,
    onSaveModel,
    onRemoveModel,
    onToggleVisible,
    onBatchSetVisible,
    onTestModel,
    onQuickTest,
    onDismissQuickTest,
    onRequestEditConnection,
    onDiscover,
  } = props
  const models = provider.models ?? []
  const [newDraft, setNewDraft] = useState<ModelDraft | null>(null)
  const [newTesting, setNewTesting] = useState(false)
  const [newTestOutcome, setNewTestOutcome] = useState<ModelTestOutcome | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [filter, setFilter] = useState<ModelVisibilityFilter>('all')

  const visibleCount = models.filter((model) => (model as AnyModel).quickforgeHidden !== true).length
  const hiddenCount = models.length - visibleCount
  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredEntries = models
    .map((model, index) => ({ model: model as AnyModel, index }))
    .filter(({ model }) => {
      const visible = model.quickforgeHidden !== true
      if (filter === 'visible' && !visible) return false
      if (filter === 'hidden' && visible) return false
      if (normalizedQuery && !model.id.toLowerCase().includes(normalizedQuery)) return false
      return true
    })

  const saveNew = async () => {
    if (!newDraft) return
    const ok = await onSaveModel('new', newDraft)
    if (ok) {
      setNewDraft(null)
      setNewTestOutcome(null)
    }
  }

  const testNew = async () => {
    if (!newDraft) return
    setNewTesting(true)
    setNewTestOutcome(null)
    try {
      setNewTestOutcome(await onTestModel('new', newDraft))
    } finally {
      setNewTesting(false)
    }
  }

  return (
    <section className="quickforge-providers-section" aria-label={t('modelsList')}>
      <div className="quickforge-providers-section-head">
        <div className="quickforge-providers-section-heading">
          <div className="quickforge-providers-section-title">{t('modelsList')}</div>
          <span className="quickforge-providers-section-hint">
            {t('modelsVisibleCount', { visible: visibleCount, count: models.length })}
          </span>
        </div>
        <div className="quickforge-providers-section-actions">
          <button
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            type="button"
            disabled={!canDiscover || discovering}
            title={!canDiscover ? t('saveConnectionToFetch') : t('fetchModels')}
            onClick={onDiscover}
          >
            {discovering
              ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              : <Download className="size-3.5" aria-hidden="true" />}
            {discovering ? t('discoveringModels') : t('fetchModels')}
          </button>
          <button
            className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
            type="button"
            onClick={() => setNewDraft(emptyModelDraft())}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t('addModel')}
          </button>
        </div>
      </div>

      {notice ? <div className="quickforge-settings-note quickforge-providers-notice" role="status">{notice}</div> : null}

      {newDraft
        ? (
          <div className="quickforge-providers-model-new-card">
            <div className="quickforge-providers-model-new-title">{t('newModelBadge')}</div>
            <ModelEditBody
              draft={newDraft}
              testing={newTesting}
              testOutcome={newTestOutcome}
              isNew
              onUpdate={(patch) => setNewDraft({ ...newDraft, ...patch })}
              onTest={() => void testNew()}
              onCancel={() => { setNewDraft(null); setNewTestOutcome(null) }}
              onSave={() => void saveNew()}
              saveLabel={t('addModel')}
            />
          </div>
        )
        : null}

      {models.length > 0
        ? (
          <div className="quickforge-providers-model-toolbar">
            <div className="quickforge-providers-model-toolbar-left">
              <div className="quickforge-providers-model-search">
                <Search className="quickforge-providers-model-search-icon size-3.5" aria-hidden="true" />
                <input
                  className="quickforge-providers-model-search-input"
                  type="text"
                  value={searchQuery}
                  placeholder={t('searchModelsPlaceholder')}
                  aria-label={t('searchModelsPlaceholder')}
                  onChange={(event) => setSearchQuery(event.currentTarget.value)}
                />
                {searchQuery
                  ? (
                    <button
                      type="button"
                      className="quickforge-providers-model-search-clear"
                      aria-label={t('clearSearch')}
                      onClick={() => setSearchQuery('')}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  )
                  : null}
              </div>

              <div className="quickforge-settings-segmented quickforge-providers-filter-seg" role="tablist" aria-label={t('modelsList')}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === 'all'}
                  className={`quickforge-settings-segmented-option${filter === 'all' ? ' quickforge-settings-segmented-option-active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  {t('filterAllModels')}
                  <span className="quickforge-providers-seg-count">{models.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === 'visible'}
                  className={`quickforge-settings-segmented-option${filter === 'visible' ? ' quickforge-settings-segmented-option-active' : ''}`}
                  onClick={() => setFilter('visible')}
                >
                  {t('filterVisibleModels')}
                  <span className="quickforge-providers-seg-count">{visibleCount}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === 'hidden'}
                  className={`quickforge-settings-segmented-option${filter === 'hidden' ? ' quickforge-settings-segmented-option-active' : ''}`}
                  onClick={() => setFilter('hidden')}
                >
                  {t('filterHiddenModels')}
                  <span className="quickforge-providers-seg-count">{hiddenCount}</span>
                </button>
              </div>
            </div>

            {onBatchSetVisible && filteredEntries.length > 1
              ? (
                <div className="quickforge-providers-batch-actions">
                  <button
                    type="button"
                    className="quickforge-providers-batch-btn"
                    onClick={() => onBatchSetVisible(filteredEntries.map((entry) => entry.index), true)}
                  >
                    {t('showAllModels')}
                  </button>
                  <button
                    type="button"
                    className="quickforge-providers-batch-btn"
                    onClick={() => onBatchSetVisible(filteredEntries.map((entry) => entry.index), false)}
                  >
                    {t('hideAllModels')}
                  </button>
                </div>
              )
              : null}
          </div>
        )
        : null}

      {models.length === 0 && !newDraft
        ? <div className="quickforge-settings-empty-row">{t('noModelAdded')}</div>
        : filteredEntries.length === 0 && !newDraft
          ? <div className="quickforge-settings-empty-row">{t('noMatchingModels')}</div>
          : (
            <div className="quickforge-providers-model-list">
              {filteredEntries.map(({ model, index }) => (
                <ModelRow
                  key={model.id}
                  model={model}
                  index={index}
                  canDelete
                  externalQuickState={quickTestStates?.[model.id]}
                  onSave={onSaveModel}
                  onRemove={onRemoveModel}
                  onToggleVisible={onToggleVisible}
                  onTest={onTestModel}
                  onQuickTest={onQuickTest}
                  onDismissExternalQuick={onDismissQuickTest ? () => onDismissQuickTest(model.id) : undefined}
                  onRequestEditConnection={onRequestEditConnection}
                />
              ))}
            </div>
          )}
    </section>
  )
}
