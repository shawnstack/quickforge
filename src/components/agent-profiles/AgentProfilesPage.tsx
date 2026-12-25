import { useEffect, useMemo, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import { t } from '@/lib/i18n'
import { loadModelCatalog, modelReferenceFromModel } from '@/lib/model-reference'
import { showConfirm } from '@/components/ui/confirm-dialog'
import { openModelSheet } from '@/lib/custom-model-selector'
import { includeCurrentModel } from '@/lib/model-identity'
import { getConfiguredModels, initializePiStorage, loadActiveThinkingLevel, loadInitialConfiguredModel, resolveNewSessionThinkingLevel } from '@/lib/pi-chat'
import { isModelSelectable } from '@/lib/model-visibility'
import { AgentProfileForm } from './AgentProfileForm'
import { AgentProfileList } from './AgentProfileList'
import {
  agentFormFromProfile,
  buildAgentPayload,
  computeAgentMenuPosition,
  defaultAgentForm,
  findSelectedFixedModel,
  modelOptionValue,
  modelRefFromOption,
  requestJson,
  validateAgentForm,
  type AgentFormState,
  type AgentMenuPosition,
  type AgentProfile,
  type AnyModel,
  type AvailableTool,
  type GeneratedAgentFields,
} from './agent-profile-helpers'

export function AgentProfilesPage() {
  const [agentProfiles, setAgentProfiles] = useState<AgentProfile[]>([])
  const [availableTools, setAvailableTools] = useState<AvailableTool[]>([])
  const [agentDialogOpen, setAgentDialogOpen] = useState(false)
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null)
  const [agentForm, setAgentForm] = useState<AgentFormState>(() => defaultAgentForm())
  const [agentLoading, setAgentLoading] = useState(false)
  const [aiFillInstruction, setAiFillInstruction] = useState('')
  const [aiFillLoading, setAiFillLoading] = useState(false)
  const [selectedModel, setSelectedModel] = useState<AnyModel>()
  const [configuredModels, setConfiguredModels] = useState<AnyModel[]>([])
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>('off')
  const [error, setError] = useState('')
  const [openMenuProfileId, setOpenMenuProfileId] = useState<string | null>(null)
  const [agentMenuPosition, setAgentMenuPosition] = useState<AgentMenuPosition | null>(null)

  async function loadAgentProfiles() {
    const [agentsPayload, toolsPayload] = await Promise.all([
      requestJson<{ agents: AgentProfile[] }>('/api/agent-profiles'),
      requestJson<{ tools: AvailableTool[] }>('/api/agent-profiles/available-tools'),
    ])
    setAgentProfiles(agentsPayload.agents)
    setAvailableTools(toolsPayload.tools)
  }

  useEffect(() => {
    let cancelled = false
    async function loadInitialAgents() {
      try {
        const [agentsPayload, toolsPayload] = await Promise.all([
          requestJson<{ agents: AgentProfile[] }>('/api/agent-profiles'),
          requestJson<{ tools: AvailableTool[] }>('/api/agent-profiles/available-tools'),
        ])
        if (cancelled) return
        setAgentProfiles(agentsPayload.agents)
        setAvailableTools(toolsPayload.tools)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t('requestFailed'))
      }
    }
    void loadInitialAgents()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadDefaultModel() {
      try {
        const storage = await initializePiStorage()
        const [configured, catalogModels] = await Promise.all([
          getConfiguredModels(storage),
          loadModelCatalog().catch(() => []),
        ])
        const mergedModels = catalogModels.length ? catalogModels : configured
        setConfiguredModels(mergedModels)
        const selectableModels = mergedModels.filter(isModelSelectable)
        const [activeModel, savedThinkingLevel] = await Promise.all([
          loadInitialConfiguredModel(storage),
          loadActiveThinkingLevel(storage),
        ])
        const nextModel = (activeModel && isModelSelectable(activeModel) ? activeModel : undefined) ?? selectableModels[0]
        if (cancelled) return
        setSelectedModel(nextModel)
        setThinkingLevel(resolveNewSessionThinkingLevel(nextModel, savedThinkingLevel))
      } catch {
        return
      }
    }
    void loadDefaultModel()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!openMenuProfileId) return
    const closeMenu = () => {
      setOpenMenuProfileId(null)
      setAgentMenuPosition(null)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('click', closeMenu)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openMenuProfileId])

  const editingAgent = useMemo(() => agentProfiles.find((agent) => agent.id === editingAgentId) ?? null, [agentProfiles, editingAgentId])
  const openMenuAgent = useMemo(() => agentProfiles.find((agent) => agent.id === openMenuProfileId) ?? null, [agentProfiles, openMenuProfileId])
  const definitionReadonly = Boolean(editingAgent?.readonly)
  const modelReadonly = Boolean(editingAgent?.readonly && !editingAgent?.builtin)
  const capabilityReadonly = Boolean(editingAgent?.readonly && !editingAgent?.builtin)
  const selectedFixedModel = useMemo(
    () => findSelectedFixedModel(agentForm.fixedModelValue, configuredModels),
    [agentForm.fixedModelValue, configuredModels],
  )
  const selectableModels = useMemo(
    () => configuredModels.filter(isModelSelectable),
    [configuredModels],
  )
  const fixedModelOptions = useMemo(
    () => includeCurrentModel(selectableModels, selectedFixedModel),
    [selectableModels, selectedFixedModel],
  )
  const fixedModelSelectValue = selectedFixedModel ? modelOptionValue(selectedFixedModel) : agentForm.fixedModelValue
  const fixedModelDisablesThinking = agentForm.modelMode === 'fixed'
    && Boolean(selectedFixedModel)
    && selectedFixedModel?.reasoning !== true

  function closeAgentMenu() {
    setOpenMenuProfileId(null)
    setAgentMenuPosition(null)
  }

  function toggleAgentMenu(event: ReactMouseEvent<HTMLButtonElement>, agentId: string) {
    event.stopPropagation()
    if (openMenuProfileId === agentId) {
      closeAgentMenu()
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    setAgentMenuPosition(computeAgentMenuPosition(rect, window.innerWidth, window.innerHeight))
    setOpenMenuProfileId(agentId)
  }

  function updateAgentForm<K extends keyof AgentFormState>(key: K, value: AgentFormState[K]) {
    setError('')
    setAgentForm((current) => ({ ...current, [key]: value }))
  }

  function openFixedModelSheet(event: ReactMouseEvent<HTMLButtonElement>) {
    openModelSheet(
      selectedFixedModel ?? null,
      fixedModelOptions,
      (model) => updateAgentForm('fixedModelValue', model ? modelOptionValue(model) : ''),
      { anchor: event.currentTarget, noneLabel: t('agentModelInherit') },
    )
  }

  function toggleAgentTool(toolName: string) {
    setError('')
    setAgentForm((current) => ({
      ...current,
      allowedTools: current.allowedTools.includes(toolName)
        ? current.allowedTools.filter((name) => name !== toolName)
        : [...current.allowedTools, toolName],
    }))
  }

  function openCreateAgentDialog() {
    setEditingAgentId(null)
    setAgentForm(defaultAgentForm())
    setAiFillInstruction('')
    setError('')
    setAgentDialogOpen(true)
  }

  function openEditAgentDialog(agent: AgentProfile) {
    setEditingAgentId(agent.id)
    setAgentForm(agentFormFromProfile(agent))
    setAiFillInstruction('')
    setError('')
    setAgentDialogOpen(true)
  }

  function closeAgentDialog() {
    if (agentLoading || aiFillLoading) return
    setAgentDialogOpen(false)
    setEditingAgentId(null)
    setAgentForm(defaultAgentForm())
    setAiFillInstruction('')
  }

  async function handleAiFillAgent() {
    const instruction = aiFillInstruction.trim()
    if (!instruction) {
      setError(t('aiFillAgentInputRequired'))
      return
    }
    if (!selectedModel) {
      setError(t('aiFillAgentNoModel'))
      return
    }
    setAiFillLoading(true)
    setError('')
    try {
      const payload = await requestJson<{ agent: GeneratedAgentFields }>('/api/agent-profiles/ai-fill', {
        method: 'POST',
        body: JSON.stringify({ instruction, modelRef: modelReferenceFromModel(selectedModel), model: selectedModel, thinkingLevel }),
      })
      setAgentForm((current) => ({
        ...current,
        name: payload.agent.name,
        label: payload.agent.label,
        description: payload.agent.description,
        systemPrompt: payload.agent.systemPrompt,
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('aiFillAgentFailed'))
    } finally {
      setAiFillLoading(false)
    }
  }

  async function handleSaveAgent() {
    const validationError = validateAgentForm(agentForm, { builtin: editingAgent?.builtin })
    if (validationError) {
      setError(t(validationError))
      return
    }
    setAgentLoading(true)
    setError('')
    const savedThinkingLevel =
      fixedModelDisablesThinking && agentForm.thinkingLevel !== 'inherit' ? 'off' : agentForm.thinkingLevel
    try {
      const payload = editingAgent?.builtin
        ? {
            model: agentForm.modelMode === 'fixed' ? modelRefFromOption(agentForm.fixedModelValue) : { mode: 'inherit' },
            thinkingLevel: savedThinkingLevel,
            allowMcpTools: agentForm.allowMcpTools,
            allowAgentSkills: agentForm.allowAgentSkills,
          }
        : buildAgentPayload({ ...agentForm, thinkingLevel: savedThinkingLevel })
      if (editingAgentId) {
        await requestJson(`/api/agent-profiles/${encodeURIComponent(editingAgentId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      } else {
        await requestJson('/api/agent-profiles', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      }
      closeAgentDialog()
      await loadAgentProfiles()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setAgentLoading(false)
    }
  }

  async function toggleSubagentEnabled(agent: AgentProfile) {
    if (agent.builtin || agent.readonly) return
    const next = !agent.enabledAsSubagent
    const previous = agent.enabledAsSubagent
    setAgentProfiles((current) => current.map((item) => (item.id === agent.id ? { ...item, enabledAsSubagent: next } : item)))
    setOpenMenuProfileId(null)
    try {
      await requestJson(`/api/agent-profiles/${encodeURIComponent(agent.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabledAsSubagent: next }),
      })
    } catch (err) {
      setAgentProfiles((current) => current.map((item) => (item.id === agent.id ? { ...item, enabledAsSubagent: previous } : item)))
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  async function deleteAgent(agent: AgentProfile) {
    if (agent.builtin || agent.readonly) return
    const confirmed = await showConfirm({
      description: t('confirmDeleteAgent'),
      confirmLabel: t('confirmDelete'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!confirmed) return
    setError('')
    try {
      await requestJson(`/api/agent-profiles/${encodeURIComponent(agent.id)}`, { method: 'DELETE' })
      await loadAgentProfiles()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  if (agentDialogOpen) {
    return (
      <AgentProfileForm
        editingAgent={editingAgent}
        agentForm={agentForm}
        availableTools={availableTools}
        agentLoading={agentLoading}
        aiFillInstruction={aiFillInstruction}
        aiFillLoading={aiFillLoading}
        error={error}
        definitionReadonly={definitionReadonly}
        modelReadonly={modelReadonly}
        capabilityReadonly={capabilityReadonly}
        fixedModelSelectValue={fixedModelSelectValue}
        fixedModelOptions={fixedModelOptions}
        selectedFixedModel={selectedFixedModel}
        fixedModelDisablesThinking={fixedModelDisablesThinking}
        onClose={closeAgentDialog}
        onAiFillInstructionChange={setAiFillInstruction}
        onAiFillAgent={() => void handleAiFillAgent()}
        onUpdateAgentForm={updateAgentForm}
        onOpenFixedModelSheet={openFixedModelSheet}
        onToggleAgentTool={toggleAgentTool}
        onSaveAgent={handleSaveAgent}
      />
    )
  }

  return (
    <AgentProfileList
      agentProfiles={agentProfiles}
      error={error}
      openMenuProfileId={openMenuProfileId}
      openMenuAgent={openMenuAgent}
      agentMenuPosition={agentMenuPosition}
      onCreateAgent={openCreateAgentDialog}
      onEditAgent={openEditAgentDialog}
      onToggleSubagentEnabled={(agent) => void toggleSubagentEnabled(agent)}
      onToggleAgentMenu={toggleAgentMenu}
      onCloseMenu={closeAgentMenu}
      onDeleteAgent={(agent) => void deleteAgent(agent)}
    />
  )
}
