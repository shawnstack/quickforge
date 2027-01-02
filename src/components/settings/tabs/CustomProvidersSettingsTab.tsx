import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2 } from 'lucide-react'
import { getAppStorage, type CustomProvider } from '@/storage'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import { showAlert, showConfirm } from '@/components/ui/confirm-dialog'
import { useRegisterMobileSettingsSubNav } from '@/components/settings/mobile-settings-subnav'
import { clearModelListCache } from '@/lib/model-list-cache'
import { ProviderListPane } from '@/components/settings/custom-providers/provider-list-pane'
import { ProviderDetailEmpty, ProviderDetailPane } from '@/components/settings/custom-providers/provider-detail-pane'
import { ConnectionSection } from '@/components/settings/custom-providers/connection-section'
import {
  ModelListSection,
  type ModelTestOutcome,
  type QuickTestState,
} from '@/components/settings/custom-providers/model-list-section'
import {
  discoverProviderModelIds,
  loadProvidersWithKeyStatus,
  persistProviderConnection,
  persistProviderKey,
  removeStoredProvider,
  testProviderModelConnection,
} from '@/components/settings/custom-providers/provider-api'
import {
  buildModelFromDrafts,
  buildPresetProviderDraft,
  connectionDraftOf,
  decodePresetProviderTarget,
  emptyModelDraft,
  hasSelectableSavedModels,
  headersFromRows,
  modelDraftOf,
  protocolOfProvider,
  readLastSelectedProvider,
  writeLastSelectedProvider,
  type AnyModel,
  type ConnectionDraft,
  type ModelDraft,
  type PresetKey,
} from '@/components/settings/custom-providers/shared'

export type CustomProvidersSettingsTabProps = {
  customProvider?: string
  active?: boolean
  needsModelSetup?: boolean
  onFinishModelSetup?: () => void
}

const DRAFT_ID = 'draft'

export function CustomProvidersSettingsTab({
  customProvider,
  active,
  needsModelSetup,
  onFinishModelSetup,
}: CustomProvidersSettingsTabProps) {
  const [providers, setProviders] = useState<CustomProvider[]>([])
  const [draftProvider, setDraftProvider] = useState<CustomProvider | null>(null)
  const [draftSeq, setDraftSeq] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [keyConfigured, setKeyConfigured] = useState<Record<string, boolean>>({})
  const [modelsNotice, setModelsNotice] = useState('')
  const [discovering, setDiscovering] = useState(false)
  const [loading, setLoading] = useState(true)
  const [detailOpen, setDetailOpen] = useState(false)
  const [expandConnectionSeq, setExpandConnectionSeq] = useState(0)
  const [quickTestMap, setQuickTestMap] = useState<Record<string, Record<string, QuickTestState>>>({})

  const providersRef = useRef(providers)
  const draftRef = useRef(draftProvider)
  const selectedIdRef = useRef(selectedId)
  const autoEditConsumedRef = useRef(false)
  const testReqSeqRef = useRef<Record<string, number>>({})
  useEffect(() => {
    providersRef.current = providers
    draftRef.current = draftProvider
    selectedIdRef.current = selectedId
  }, [providers, draftProvider, selectedId])

  const currentProvider = (): CustomProvider | null => {
    const id = selectedIdRef.current
    if (!id) return null
    if (id === DRAFT_ID) return draftRef.current
    return providersRef.current.find((provider) => provider.id === id) ?? null
  }

  const loadProviders = async () => {
    setLoading(true)
    try {
      const { providers: next, keyConfigured: keyMap } = await loadProvidersWithKeyStatus()
      providersRef.current = next
      setProviders(next)
      setKeyConfigured(keyMap)
    } catch (error) {
      logger.error('Failed to load custom providers:', error)
      providersRef.current = []
      setProviders([])
    } finally {
      setLoading(false)
    }
  }

  /** reveal=false 供恢复上次选中使用：不自动打开窄屏抽屉。草稿不写入记忆。 */
  const selectProvider = (id: string, options?: { reveal?: boolean }) => {
    setSelectedId(id)
    selectedIdRef.current = id
    setModelsNotice('')
    if (options?.reveal !== false) {
      setDetailOpen(true)
    }
    if (id !== DRAFT_ID) {
      const provider = providersRef.current.find((candidate) => candidate.id === id)
      if (provider) {
        writeLastSelectedProvider({ id: provider.id, name: provider.name })
      }
    }
  }

  const addPreset = (presetKey: PresetKey) => {
    const draft = buildPresetProviderDraft(presetKey, DRAFT_ID)
    setDraftProvider(draft)
    draftRef.current = draft
    setDraftSeq((seq) => seq + 1)
    selectProvider(DRAFT_ID)
  }

  /** 同步本地列表状态（供已经完成存储写入的路径复用）。 */
  const syncProviderInList = (provider: CustomProvider) => {
    const next = providersRef.current.some((existing) => existing.id === provider.id)
      ? providersRef.current.map((existing) => (existing.id === provider.id ? provider : existing))
      : [...providersRef.current, provider]
    providersRef.current = next
    setProviders(next)
  }

  // 写回已持久化的提供商并同步本地列表。
  const applyProvider = async (provider: CustomProvider) => {
    await getAppStorage().customProviders.set(provider)
    clearModelListCache()
    syncProviderInList(provider)
  }

  const updateDraft = (next: CustomProvider) => {
    setDraftProvider(next)
    draftRef.current = next
  }

  /** L2：保存连接层（名称/地址/协议/请求头）；草稿态首次落库并携带密钥。 */
  const saveConnection = async (draft: ConnectionDraft, apiKey: string): Promise<boolean> => {
    if (!draft.name.trim() || !draft.baseUrl.trim()) {
      void showAlert(t('fillProviderBaseUrlModel'))
      return false
    }
    const current = currentProvider()
    if (!current) return false
    const isDraftProvider = current.id === DRAFT_ID
    try {
      const { provider, hasKey } = await persistProviderConnection(current, isDraftProvider, draft, apiKey)
      if (isDraftProvider) {
        setDraftProvider(null)
        draftRef.current = null
        setSelectedId(provider.id)
        selectedIdRef.current = provider.id
      }
      syncProviderInList(provider)
      setKeyConfigured((map) => ({ ...map, [provider.id]: hasKey }))
      return true
    } catch (error) {
      logger.error('Failed to save provider connection:', error)
      void showAlert(t('saveCustomModelFailed'))
      return false
    }
  }

  /** L2：按需读取已存密钥明文，供「查看 API Key」回显（不落库、不进脏状态）。 */
  const revealKey = async (): Promise<string> => {
    const current = currentProvider()
    if (!current || current.id === DRAFT_ID) return ''
    try {
      const stored = await getAppStorage().providerKeys.get(current.name)
      return stored || current.apiKey || ''
    } catch (error) {
      logger.error('Failed to read provider key:', error)
      return current.apiKey || ''
    }
  }

  /** L2：单独更换/清除密钥，只写 provider-keys 与 apiKey 镜像，不触碰模型。 */
  const saveKey = async (value: string): Promise<boolean> => {
    const current = currentProvider()
    if (!current || current.id === DRAFT_ID) return false
    try {
      const { provider, hasKey } = await persistProviderKey(current, value)
      syncProviderInList(provider)
      setKeyConfigured((map) => ({ ...map, [provider.id]: hasKey }))
      return true
    } catch (error) {
      logger.error('Failed to save provider key:', error)
      void showAlert(t('saveCustomModelFailed'))
      return false
    }
  }

  /** L3：保存单个模型行（新增或就地更新）；草稿态只更新本地草稿。 */
  const saveModel = async (index: number | 'new', draft: ModelDraft): Promise<boolean> => {
    const current = currentProvider()
    if (!current) return false
    const modelId = draft.modelId.trim()
    if (!modelId) {
      void showAlert(t('modelIdRequired'))
      return false
    }
    const models = current.models ?? []
    if (models.some((model, i) => model.id === modelId && i !== index)) {
      void showAlert(t('duplicateModelId'))
      return false
    }
    const built = buildModelFromDrafts(
      { name: current.name, baseUrl: current.baseUrl, protocol: protocolOfProvider(current) },
      draft,
      headersFromRows(connectionDraftOf(current).headerRows),
    )
    const nextModels = index === 'new'
      ? [...models, built]
      : models.map((model, i) => (i === index ? built : model))
    try {
      if (current.id === DRAFT_ID) {
        updateDraft({ ...current, models: nextModels })
      } else {
        await applyProvider({ ...current, models: nextModels })
      }
      return true
    } catch (error) {
      logger.error('Failed to save model:', error)
      void showAlert(t('saveCustomModelFailed'))
      return false
    }
  }

  const mutateModels = (
    transform: (models: NonNullable<CustomProvider['models']>) => NonNullable<CustomProvider['models']>,
    logLabel: string,
  ) => {
    const current = currentProvider()
    if (!current) return
    const models = transform(current.models ?? [])
    if (current.id === DRAFT_ID) {
      updateDraft({ ...current, models })
    } else {
      applyProvider({ ...current, models }).catch((error: unknown) => {
        logger.error(logLabel, error)
        void showAlert(t('saveCustomModelFailed'))
      })
    }
  }

  const removeModel = (index: number) =>
    mutateModels((models) => models.filter((_, i) => i !== index), 'Failed to remove model:')

  /** L3：可见性行内开关，即时写回。 */
  const toggleVisible = (index: number) =>
    mutateModels(
      (models) => models.map((model, i) => (
        i === index ? { ...model, quickforgeHidden: (model as AnyModel).quickforgeHidden === true ? undefined : true } : model
      )),
      'Failed to toggle model visibility:',
    )

  /** L3：批量显隐，单次原子写回避免连续写丢更新。 */
  const batchSetVisible = (indices: number[], visible: boolean) => {
    if (indices.length === 0) return
    const targetSet = new Set(indices)
    mutateModels(
      (models) => models.map((model, i) => (
        targetSet.has(i) ? { ...model, quickforgeHidden: visible ? undefined : true } : model
      )),
      'Failed to batch update model visibility:',
    )
  }

  /** L3：模型级测试，复用 /api/models/test-connection。 */
  const testModel = async (_index: number | 'new', draft: ModelDraft): Promise<ModelTestOutcome> => {
    const current = currentProvider()
    if (!current) return { ok: false, error: t('connectionFailed') }
    const apiKey = current.id === DRAFT_ID
      ? ''
      : (await getAppStorage().providerKeys.get(current.name)) ?? current.apiKey ?? ''
    return testProviderModelConnection(current, draft, apiKey)
  }

  const updateQuickTestState = (providerId: string, modelId: string, next: QuickTestState | null) => {
    setQuickTestMap((prev) => {
      const group = { ...(prev[providerId] ?? {}) }
      if (next === null) {
        delete group[modelId]
      } else {
        group[modelId] = next
      }
      return { ...prev, [providerId]: group }
    })
  }

  /** L3：模型行内一键连通性测试——直接用已保存的模型配置，不需要展开编辑。 */
  const quickTestModel = async (index: number): Promise<ModelTestOutcome> => {
    const current = currentProvider()
    const model = current?.models?.[index]
    if (!current || !model) {
      return { ok: false, error: t('connectionFailed') }
    }
    const key = `${current.id}:${model.id}`
    const seq = (testReqSeqRef.current[key] ?? 0) + 1
    testReqSeqRef.current[key] = seq
    updateQuickTestState(current.id, model.id, { status: 'testing' })
    const outcome = await testModel(index, modelDraftOf(model as AnyModel))
    if (testReqSeqRef.current[key] === seq) {
      updateQuickTestState(
        current.id,
        model.id,
        outcome.ok
          ? { status: 'ok', durationMs: outcome.durationMs }
          : { status: 'fail', error: outcome.error },
      )
    }
    return outcome
  }

  /** 顶栏「更多」菜单：批量测试当前提供商下所有在选择器中可见的模型。 */
  const testVisibleModels = () => {
    const current = currentProvider()
    if (!current || current.id === DRAFT_ID) return
    const models = current.models ?? []
    models.forEach((model, index) => {
      if ((model as AnyModel).quickforgeHidden !== true) {
        void quickTestModel(index)
      }
    })
  }

  /** L3：从服务器拉取模型列表，合并为新的模型行。 */
  const discoverModels = async () => {
    const current = currentProvider()
    if (!current || current.id === DRAFT_ID) return
    setDiscovering(true)
    setModelsNotice('')
    try {
      const apiKey = (await getAppStorage().providerKeys.get(current.name)) ?? current.apiKey ?? ''
      const result = await discoverProviderModelIds(current, apiKey)
      if (!result.ok) {
        setModelsNotice(result.error)
        return
      }
      const existing = new Set((current.models ?? []).map((model) => model.id))
      const fresh = result.models.filter((id) => !existing.has(id))
      if (fresh.length === 0) {
        setModelsNotice(t('noNewModels'))
        return
      }
      const headers = headersFromRows(connectionDraftOf(current).headerRows)
      const added = fresh.map((id) => buildModelFromDrafts(
        { name: current.name, baseUrl: current.baseUrl, protocol: protocolOfProvider(current) },
        { ...emptyModelDraft(), modelId: id },
        headers,
      ))
      await applyProvider({ ...current, models: [...(current.models ?? []), ...added] })
      setModelsNotice(t('fetchedModels', { count: fresh.length }))
    } finally {
      setDiscovering(false)
    }
  }

  const deleteProvider = async (provider: CustomProvider) => {
    const isDraftTarget = provider.id === DRAFT_ID
    const confirmed = await showConfirm({
      description: isDraftTarget
        ? t('confirmDiscardDraft', { name: provider.name.trim() || t('newProviderFallback') })
        : t('confirmDeleteProvider', { name: provider.name }),
      confirmLabel: isDraftTarget ? t('discard') : t('confirmDelete'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!confirmed) return
    if (isDraftTarget) {
      setDraftProvider(null)
      draftRef.current = null
      if (selectedIdRef.current === DRAFT_ID) {
        const fallback = providersRef.current[0]?.id ?? null
        setSelectedId(fallback)
        selectedIdRef.current = fallback
      }
      return
    }
    try {
      await removeStoredProvider(provider)
      const next = providersRef.current.filter((existing) => existing.id !== provider.id)
      providersRef.current = next
      setProviders(next)
      if (selectedIdRef.current === provider.id) {
        const fallback = next[0]?.id ?? null
        setSelectedId(fallback)
        selectedIdRef.current = fallback
      }
    } catch (error) {
      logger.error('Failed to delete custom provider:', error)
      void showAlert(t('deleteFailed'))
    }
  }

  useEffect(() => {
    if (active === false) return
    let cancelled = false
    void (async () => {
      await loadProviders()
      if (cancelled) return
      if (customProvider && !autoEditConsumedRef.current) {
        autoEditConsumedRef.current = true
        const presetTarget = decodePresetProviderTarget(customProvider)
        if (presetTarget) {
          addPreset(presetTarget)
        } else {
          const provider = providersRef.current.find((candidate) => candidate.name === customProvider)
          if (provider) {
            selectProvider(provider.id)
          }
        }
      } else if (selectedIdRef.current === null) {
        const last = readLastSelectedProvider()
        const restored = last
          ? providersRef.current.find((candidate) => candidate.id === last.id)
            ?? providersRef.current.find((candidate) => candidate.name === last.name)
          : undefined
        if (restored) {
          selectProvider(restored.id, { reveal: false })
        }
      }
    })()
    return () => {
      cancelled = true
    }
    // 首次激活与每次重新激活时重新加载列表；选中项与各层编辑草稿不会被 loadProviders 重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  const selectedProvider = selectedId === DRAFT_ID ? draftProvider : providers.find((provider) => provider.id === selectedId) ?? null
  const isDraft = selectedId === DRAFT_ID && draftProvider !== null
  const showMobileSubNav = active !== false && detailOpen && selectedProvider !== null
  useRegisterMobileSettingsSubNav(
    showMobileSubNav ? (selectedProvider.name.trim() || t('newProviderFallback')) : null,
    showMobileSubNav ? () => setDetailOpen(false) : null,
  )
  const detailKey = isDraft ? `${DRAFT_ID}:${draftSeq}` : selectedProvider?.id ?? 'none'
  const hasSelectableSavedModel = hasSelectableSavedModels(providers)
  const hasVisibleSelectedModels = Boolean(
    selectedProvider?.models?.some((model) => (model as AnyModel).quickforgeHidden !== true),
  )

  return (
    <div className="quickforge-settings-stack quickforge-settings-stack-wide">
      {needsModelSetup && hasSelectableSavedModel && onFinishModelSetup ? (
        <div className="quickforge-providers-ready-banner" role="status">
          <div className="quickforge-providers-ready-copy">
            <CheckCircle2 className="quickforge-providers-ready-icon size-4 shrink-0" aria-hidden="true" />
            <div className="quickforge-providers-ready-text">
              <div className="quickforge-providers-ready-title">{t('modelSetupReadyTitle')}</div>
              <div className="quickforge-providers-ready-desc">{t('modelSetupReadyDescription')}</div>
            </div>
          </div>
          <button
            type="button"
            className="quickforge-settings-button quickforge-settings-button-primary quickforge-providers-ready-action"
            onClick={onFinishModelSetup}
          >
            {t('modelSetupStartChat')}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <section
        className={`quickforge-providers-card${detailOpen && selectedProvider ? ' quickforge-providers-card-open' : ''}`}
        aria-label={t('customModelsTitle')}
      >
        <ProviderListPane
          providers={providers}
          draftProvider={draftProvider}
          selectedId={selectedId}
          keyConfigured={keyConfigured}
          loading={loading}
          onSelect={selectProvider}
          onAddPreset={addPreset}
          onDelete={(provider) => void deleteProvider(provider)}
        />
        {selectedProvider
          ? (
            <ProviderDetailPane
              provider={selectedProvider}
              isDraft={isDraft}
              hasVisibleModels={hasVisibleSelectedModels}
              onTestVisible={testVisibleModels}
              onDelete={() => void deleteProvider(selectedProvider)}
              onBack={() => setDetailOpen(false)}
            >
              <ConnectionSection
                key={`connection:${detailKey}`}
                provider={selectedProvider}
                isDraft={isDraft}
                keyConfigured={isDraft ? false : keyConfigured[selectedProvider.id] === true}
                expandSignal={expandConnectionSeq}
                onRevealKey={revealKey}
                onSaveConnection={saveConnection}
                onSaveKey={saveKey}
              />
              <ModelListSection
                key={`models:${detailKey}`}
                provider={selectedProvider}
                notice={modelsNotice}
                discovering={discovering}
                canDiscover={!isDraft}
                quickTestStates={quickTestMap[selectedProvider.id]}
                onSaveModel={saveModel}
                onRemoveModel={removeModel}
                onToggleVisible={toggleVisible}
                onBatchSetVisible={batchSetVisible}
                onTestModel={testModel}
                onQuickTest={quickTestModel}
                onDismissQuickTest={(modelId) => updateQuickTestState(selectedProvider.id, modelId, null)}
                onRequestEditConnection={() => setExpandConnectionSeq((seq) => seq + 1)}
                onDiscover={() => void discoverModels()}
              />
            </ProviderDetailPane>
          )
          : (
            <ProviderDetailEmpty
              hasProviders={providers.length > 0 || draftProvider !== null}
              onAddPreset={addPreset}
            />
          )}
        <button type="button" className="quickforge-providers-backdrop" aria-label={t('back')} tabIndex={-1} onClick={() => setDetailOpen(false)} />
      </section>
    </div>
  )
}
