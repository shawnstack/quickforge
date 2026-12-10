import { useEffect, useRef, useState } from 'react'
import { getAppStorage } from '@/storage'
import { t } from '@/lib/i18n'
import { showConfirm } from '@/components/ui/confirm-dialog'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import {
  loadHooksSettings,
  saveHooksSettings,
  type HookConfig,
  type HookEvent,
  type HookExecutionRecord,
  type HooksSettings,
} from '@/lib/hooks-settings'
import {
  EMPTY_DRAFT,
  EXECUTIONS_PAGE_SIZE,
  createHookId,
  draftFromHook,
  draftToHook,
  requestJson,
  validateDraft,
  type DraftErrors,
  type HookDraft,
} from './hooks/hook-helpers'
import { renderHookListSection } from './hooks/HookListSection'
import { renderHookExecutionsSection } from './hooks/HookExecutionsSection'
import { renderHookEditorDialog } from './hooks/HookEditorDialog'

/** Hooks 设置页：编排列表/执行记录/编辑器状态，持久化时恒将总开关 enabled 归置为 true。 */
export function HooksSettingsTab() {
  const [loading, setLoading] = useState(true)
  const [hooks, setHooks] = useState<HookConfig[]>([])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const [executions, setExecutions] = useState<HookExecutionRecord[]>([])
  const [executionsLoading, setExecutionsLoading] = useState(true)
  const [executionsError, setExecutionsError] = useState('')
  const [executionsPage, setExecutionsPage] = useState(0)
  const [executionsTotal, setExecutionsTotal] = useState(0)
  const [expandedExecutionId, setExpandedExecutionId] = useState<string | null>(null)

  const [editorOpen, setEditorOpen] = useState(false)
  const [editingHookId, setEditingHookId] = useState<string | null>(null)
  const [draft, setDraft] = useState<HookDraft>(EMPTY_DRAFT)
  const [draftErrors, setDraftErrors] = useState<DraftErrors>({})
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [webhookExtraOpen, setWebhookExtraOpen] = useState(false)
  const [savingHook, setSavingHook] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<HookExecutionRecord | null>(null)
  const [testError, setTestError] = useState('')
  const editorPanelRef = useRef<HTMLDivElement>(null)

  useDialogFocusTrap(editorPanelRef, { enabled: editorOpen })
  useModalIsolation(editorPanelRef, { enabled: editorOpen })

  const loadExecutions = async (page: number) => {
    setExecutionsLoading(true)
    setExecutionsError('')
    setExecutionsPage(page)
    try {
      const payload = await requestJson<{ executions?: unknown; total?: unknown }>(
        `/api/hooks/executions?limit=${EXECUTIONS_PAGE_SIZE}&offset=${page * EXECUTIONS_PAGE_SIZE}`,
      )
      const records = Array.isArray(payload?.executions)
        ? payload.executions.filter((item): item is HookExecutionRecord => Boolean(item && typeof item === 'object'))
        : []
      setExecutions(records)
      setExecutionsTotal(typeof payload?.total === 'number' && Number.isFinite(payload.total) ? payload.total : 0)
    } catch (err) {
      setExecutionsError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setExecutionsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoading(true)
      setError('')
      try {
        const [settings] = await Promise.all([
          loadHooksSettings(getAppStorage()),
          loadExecutions(0).catch(() => undefined),
        ])
        if (cancelled) return
        setHooks(settings.hooks)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t('requestFailed'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const persist = async (next: HooksSettings, successMessage: string): Promise<boolean> => {
    const previousHooks = hooks
    setHooks(next.hooks)
    setSaving(true)
    setMessage('')
    setError('')
    try {
      await saveHooksSettings(getAppStorage(), next)
      setMessage(successMessage)
      return true
    } catch (err) {
      setHooks(previousHooks)
      setError(err instanceof Error ? err.message : t('requestFailed'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateHookEnabled = (hookId: string, next: boolean) => {
    const nextHooks = hooks.map((hook) => (hook.id === hookId ? { ...hook, enabled: next } : hook))
    void persist({ enabled: true, hooks: nextHooks }, t('hooksSaved'))
  }

  const deleteHook = async (hook: HookConfig) => {
    const confirmed = await showConfirm({
      title: t('hooksDeleteTitle'),
      description: t('hooksDeleteDescription', { name: hook.name }),
      confirmLabel: t('delete'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!confirmed) return
    await persist({ enabled: true, hooks: hooks.filter((item) => item.id !== hook.id) }, t('hooksSaved'))
  }

  const resetEditorTransientState = () => {
    setDraftErrors({})
    setAdvancedOpen(false)
    setWebhookExtraOpen(false)
    setTestResult(null)
    setTestError('')
  }

  const openAddEditor = () => {
    setEditingHookId(null)
    setDraft(EMPTY_DRAFT)
    resetEditorTransientState()
    setEditorOpen(true)
  }

  const openEditEditor = (hook: HookConfig) => {
    setEditingHookId(hook.id)
    setDraft(draftFromHook(hook))
    resetEditorTransientState()
    setEditorOpen(true)
  }

  const closeEditor = () => {
    setEditorOpen(false)
  }

  const patchDraft = (patch: Partial<HookDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
  }

  const clearDraftError = (key: keyof DraftErrors) => {
    setDraftErrors((current) => (current[key] ? { ...current, [key]: undefined } : current))
  }

  const toggleDraftEvent = (event: HookEvent) => {
    setDraft((current) => ({
      ...current,
      events: current.events.includes(event)
        ? current.events.filter((item) => item !== event)
        : [...current.events, event],
    }))
    clearDraftError('events')
  }

  const insertVariable = (variable: string) => {
    setDraft((current) => ({ ...current, command: current.command + variable }))
    clearDraftError('command')
  }

  const updateDraftHeader = (index: number, field: 'name' | 'value', value: string) => {
    setDraft((current) => ({
      ...current,
      headers: current.headers.map((header, i) => (i === index ? { ...header, [field]: value } : header)),
    }))
  }

  const addDraftHeader = () => {
    setDraft((current) => ({ ...current, headers: [...current.headers, { name: '', value: '' }] }))
  }

  const removeDraftHeader = (index: number) => {
    setDraft((current) => ({ ...current, headers: current.headers.filter((_, i) => i !== index) }))
  }

  const submitDraft = async () => {
    if (savingHook || testing) return
    const errors = validateDraft(draft)
    setDraftErrors(errors)
    if (errors.name || errors.events || errors.command || errors.url) return
    const nextHook = draftToHook(draft, editingHookId ?? createHookId(), true)
    const nextHooks = editingHookId
      ? hooks.map((hook) => (hook.id === editingHookId ? { ...hook, ...nextHook, enabled: hook.enabled } : hook))
      : [...hooks, nextHook]
    setSavingHook(true)
    try {
      const saved = await persist({ enabled: true, hooks: nextHooks }, t('hooksSaved'))
      if (saved) closeEditor()
    } finally {
      setSavingHook(false)
    }
  }

  const runTest = async () => {
    if (testing || savingHook) return
    setTesting(true)
    setTestError('')
    setTestResult(null)
    try {
      const hook = draftToHook(draft, editingHookId ?? 'test', true)
      const payload = await requestJson<{ execution?: HookExecutionRecord }>('/api/hooks/test', {
        method: 'POST',
        body: JSON.stringify({ hook }),
      })
      if (!payload?.execution || typeof payload.execution !== 'object') {
        throw new Error(t('requestFailed'))
      }
      setTestResult(payload.execution)
    } catch (err) {
      setTestError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setTesting(false)
    }
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground">{t('loading')}</div>
  }

  const modalTitle = editingHookId ? t('hooksEdit') : t('hooksAdd')
  const modalDescription = editingHookId ? t('hooksEditDescription') : t('hooksAddDescription')

  return (
    <div className="quickforge-settings-stack">
      {renderHookListSection({
        hooks,
        saving,
        onToggleEnabled: updateHookEnabled,
        onEdit: openEditEditor,
        onDelete: (hook) => void deleteHook(hook),
        onAdd: openAddEditor,
      })}

      {renderHookExecutionsSection({
        executions,
        loading: executionsLoading,
        error: executionsError,
        page: executionsPage,
        total: executionsTotal,
        expandedExecutionId,
        onRetry: () => void loadExecutions(executionsPage),
        onToggleExpanded: setExpandedExecutionId,
        onChangePage: (page) => void loadExecutions(page),
      })}

      {message ? <div className="quickforge-settings-message" role="status">{message}</div> : null}
      {error ? <div className="quickforge-settings-alert">{error}</div> : null}

      {renderHookEditorDialog({
        open: editorOpen,
        panelRef: editorPanelRef,
        modalTitle,
        modalDescription,
        draft,
        draftErrors,
        advancedOpen,
        webhookExtraOpen,
        savingHook,
        testing,
        testResult,
        testError,
        onClose: closeEditor,
        onSubmit: () => void submitDraft(),
        onRunTest: () => void runTest(),
        onPatchDraft: patchDraft,
        onClearDraftError: clearDraftError,
        onToggleEvent: toggleDraftEvent,
        onInsertVariable: insertVariable,
        onToggleWebhookExtra: () => setWebhookExtraOpen(!webhookExtraOpen),
        onUpdateHeader: updateDraftHeader,
        onAddHeader: addDraftHeader,
        onRemoveHeader: removeDraftHeader,
        onToggleAdvanced: () => setAdvancedOpen(!advancedOpen),
      })}
    </div>
  )
}
