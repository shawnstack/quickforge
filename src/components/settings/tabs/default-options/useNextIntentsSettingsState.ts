import { useEffect, useRef, useState } from 'react'
import type { Api, Model } from '@earendil-works/pi-ai'
import { getAppStorage } from '@/storage'
import {
  DEFAULT_NEXT_INTENTS_SETTINGS,
  getCachedNextIntentsSettings,
  saveNextIntentsSettings,
  type NextIntentsDisplayStyle,
  type NextIntentsMode,
  type NextIntentsSettings,
} from '@/lib/next-intents-settings'
import { loadModelCatalog, modelReferenceFromModel, type ModelReference } from '@/lib/model-reference'
import { t } from '@/lib/i18n'

type NextIntentsSettingsParams = {
  loadPendingRef: { current: boolean }
  markSaved: (message?: string) => void
  setSaved: (value: boolean) => void
  setError: (message: string) => void
}

export type NextIntentsModelOption = {
  value: string
  label: string
  ref: ModelReference | null
}

/** Build a stable string key for matching a ModelReference in a select dropdown. */
export function nextIntentsModelRefKey(ref: ModelReference | null | undefined): string {
  if (!ref) return ''
  if (ref.source === 'custom') return `custom:${ref.providerId}:${ref.modelId}`
  return `legacy:${ref.provider}:${ref.modelId}:${ref.baseUrl || ''}`
}

function formatModelLabel(model: Model<Api>): string {
  const name = (model.name || model.id || '').trim()
  const provider = (model.provider || '').trim()
  if (!provider) return name
  return name.toLowerCase().includes(provider.toLowerCase()) ? name : `${name} (${provider})`
}

function buildNextIntentsModelOptions(
  catalogModels: Model<Api>[],
  modelRef: ModelReference | null,
): NextIntentsModelOption[] {
  const list: NextIntentsModelOption[] = [
    {
      value: '',
      label: t('nextIntentsModelFollowChat'),
      ref: null,
    },
  ]
  const seen = new Set<string>()
  for (const model of catalogModels) {
    const ref = modelReferenceFromModel(model)
    const value = nextIntentsModelRefKey(ref)
    if (!value || seen.has(value)) continue
    seen.add(value)
    list.push({
      value,
      label: formatModelLabel(model),
      ref,
    })
  }
  const currentKey = nextIntentsModelRefKey(modelRef)
  if (currentKey && !seen.has(currentKey) && modelRef) {
    list.push({
      value: currentKey,
      label: `${modelRef.modelId} (${t('nextIntentsModelUnavailable')})`,
      ref: modelRef,
    })
  }
  return list
}

/** Manage next-intent suggestion settings, catalog options, load-race guard, and save rollback. */
export function useNextIntentsSettingsState({
  loadPendingRef,
  markSaved,
  setSaved,
  setError,
}: NextIntentsSettingsParams) {
  const [enabled, setEnabled] = useState(DEFAULT_NEXT_INTENTS_SETTINGS.enabled)
  const [mode, setMode] = useState<NextIntentsMode>(DEFAULT_NEXT_INTENTS_SETTINGS.mode)
  const [displayStyle, setDisplayStyle] = useState<NextIntentsDisplayStyle>(DEFAULT_NEXT_INTENTS_SETTINGS.displayStyle)
  const [modelRef, setModelRef] = useState<ModelReference | null>(DEFAULT_NEXT_INTENTS_SETTINGS.modelRef)
  const [catalogModels, setCatalogModels] = useState<Model<Api>[]>([])

  const settingsRef = useRef<NextIntentsSettings>({
    enabled,
    mode,
    displayStyle,
    modelRef,
  })
  const editedBeforeLoadRef = useRef(false)
  const catalogRequestRef = useRef(0)
  const saveSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const resetNextIntentsEditedBeforeLoad = () => {
    editedBeforeLoadRef.current = false
  }

  const applyLoadedNextIntentsSettings = (loaded: NextIntentsSettings) => {
    if (!editedBeforeLoadRef.current) {
      setEnabled(loaded.enabled)
      setMode(loaded.mode)
      setDisplayStyle(loaded.displayStyle)
      setModelRef(loaded.modelRef)
      settingsRef.current = loaded
    }
    editedBeforeLoadRef.current = false
  }

  const loadAvailableModels = async () => {
    const requestId = ++catalogRequestRef.current
    try {
      const models = await loadModelCatalog()
      if (!mountedRef.current || requestId !== catalogRequestRef.current) return
      setCatalogModels(models)
    } catch {
      if (!mountedRef.current || requestId !== catalogRequestRef.current) return
      setCatalogModels([])
    }
  }

  const markEdited = () => {
    if (loadPendingRef.current) editedBeforeLoadRef.current = true
  }

  const persistCurrent = async () => {
    const seq = ++saveSeqRef.current
    const target = settingsRef.current
    try {
      const saved = await saveNextIntentsSettings(getAppStorage(), target)
      if (!mountedRef.current || seq !== saveSeqRef.current) return
      settingsRef.current = saved
      markSaved()
    } catch (err) {
      if (!mountedRef.current || seq !== saveSeqRef.current) return
      const persisted = getCachedNextIntentsSettings()
      setEnabled(persisted.enabled)
      setMode(persisted.mode)
      setDisplayStyle(persisted.displayStyle)
      setModelRef(persisted.modelRef)
      settingsRef.current = persisted
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const updateNextIntentsEnabled = (checked: boolean) => {
    markEdited()
    setEnabled(checked)
    settingsRef.current = { ...settingsRef.current, enabled: checked }
    setSaved(false)
    void persistCurrent()
  }

  const updateNextIntentsMode = (next: NextIntentsMode) => {
    if (settingsRef.current.mode === next) return
    markEdited()
    setMode(next)
    settingsRef.current = { ...settingsRef.current, mode: next }
    setSaved(false)
    void persistCurrent()
  }

  const updateNextIntentsDisplayStyle = (next: NextIntentsDisplayStyle) => {
    if (settingsRef.current.displayStyle === next) return
    markEdited()
    setDisplayStyle(next)
    settingsRef.current = { ...settingsRef.current, displayStyle: next }
    setSaved(false)
    void persistCurrent()
  }

  const modelOptions = buildNextIntentsModelOptions(catalogModels, modelRef)

  const updateNextIntentsModelRefByKey = (key: string) => {
    const matched = modelOptions.find((option) => option.value === key)
    const nextRef = matched?.ref ?? null
    markEdited()
    setModelRef(nextRef)
    settingsRef.current = { ...settingsRef.current, modelRef: nextRef }
    setSaved(false)
    void persistCurrent()
  }

  return {
    nextIntentsEnabled: enabled,
    nextIntentsMode: mode,
    nextIntentsDisplayStyle: displayStyle,
    nextIntentsModelKey: nextIntentsModelRefKey(modelRef),
    nextIntentsModelOptions: modelOptions,
    resetNextIntentsEditedBeforeLoad,
    applyLoadedNextIntentsSettings,
    loadAvailableModels,
    updateNextIntentsEnabled,
    updateNextIntentsMode,
    updateNextIntentsDisplayStyle,
    updateNextIntentsModelRefByKey,
  }
}
