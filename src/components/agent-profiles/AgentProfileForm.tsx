import type { MouseEvent as ReactMouseEvent } from 'react'
import { ArrowLeft, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import { AgentProfileCapabilitiesSection } from './AgentProfileCapabilitiesSection'
import {
  type AgentFormState,
  type AgentProfile,
  type AnyModel,
  type AvailableTool,
} from './agent-profile-helpers'

type AgentProfileFormProps = {
  editingAgent: AgentProfile | null
  agentForm: AgentFormState
  availableTools: AvailableTool[]
  agentLoading: boolean
  aiFillInstruction: string
  aiFillLoading: boolean
  error: string
  definitionReadonly: boolean
  modelReadonly: boolean
  capabilityReadonly: boolean
  fixedModelSelectValue: string
  fixedModelOptions: AnyModel[]
  selectedFixedModel?: AnyModel
  fixedModelDisablesThinking: boolean
  onClose: () => void
  onAiFillInstructionChange: (value: string) => void
  onAiFillAgent: () => void
  onUpdateAgentForm: <K extends keyof AgentFormState>(key: K, value: AgentFormState[K]) => void
  onOpenFixedModelSheet: (event: ReactMouseEvent<HTMLButtonElement>) => void
  onToggleAgentTool: (toolName: string) => void
  onSaveAgent: () => void
}

export function AgentProfileForm({
  editingAgent,
  agentForm,
  availableTools,
  agentLoading,
  aiFillInstruction,
  aiFillLoading,
  error,
  definitionReadonly,
  modelReadonly,
  capabilityReadonly,
  fixedModelSelectValue,
  fixedModelOptions,
  selectedFixedModel,
  fixedModelDisablesThinking,
  onClose,
  onAiFillInstructionChange,
  onAiFillAgent,
  onUpdateAgentForm,
  onOpenFixedModelSheet,
  onToggleAgentTool,
  onSaveAgent,
}: AgentProfileFormProps) {
  return (
    <div className="quickforge-settings-stack">
      <div className="quickforge-settings-heading">
        <h3 className="quickforge-settings-title">
          {editingAgent?.builtin ? t('builtinAgentModelSettings') : editingAgent ? t('editAgent') : t('createAgent')}
          <InfoTip label={editingAgent?.builtin ? t('builtinAgentModelOnly') : editingAgent?.readonly ? t('readonlyAgentDescription') : t('agentsDescription')} />
        </h3>
      </div>

      <section className="quickforge-settings-section" aria-label={editingAgent ? t('editAgent') : t('createAgent')}>
        <div className="quickforge-settings-toolbar">
          <button className="quickforge-settings-button quickforge-settings-button-secondary" type="button" onClick={onClose} disabled={agentLoading || aiFillLoading}>
            <ArrowLeft className="mr-2 size-4" />
            {t('back')}
          </button>
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {editingAgent?.builtin ? t('builtinAgentModelSettings') : editingAgent ? t('editAgent') : t('createAgent')}
            </div>
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="space-y-4">
            <div className="rounded-2xl border border-border p-3">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-foreground">
                <Sparkles className="size-4 text-primary" />
                {t('aiFillAgent')}
                <InfoTip label={t('aiFillAgentDescription')} />
              </div>
              <textarea
                className="min-h-20 w-full resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring transition-colors disabled:opacity-60"
                value={aiFillInstruction}
                disabled={definitionReadonly || aiFillLoading}
                onChange={(event) => onAiFillInstructionChange(event.target.value)}
                placeholder={t('aiFillAgentPlaceholder')}
                aria-label={t('aiFillAgent')}
              />
              <div className="mt-2 flex justify-end">
                <Button variant="outline" size="sm" onClick={onAiFillAgent} disabled={definitionReadonly || aiFillLoading || !aiFillInstruction.trim()}>
                  <Sparkles className="mr-1 size-3.5" />{aiFillLoading ? t('aiFillAgentLoading') : t('aiFillAgent')}
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-foreground">
                {t('agentName')} <span className="text-destructive">*</span>
                <input className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={agentForm.name} disabled={definitionReadonly} onChange={(event) => onUpdateAgentForm('name', event.target.value)} placeholder="reviewer" />
                <span className="mt-1 block text-xs font-normal text-muted-foreground">{t('agentNameHelp')}</span>
              </label>
              <label className="block text-sm font-medium text-foreground">
                {t('agentLabel')} <span className="text-destructive">*</span>
                <input className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={agentForm.label} disabled={definitionReadonly} onChange={(event) => onUpdateAgentForm('label', event.target.value)} placeholder={t('agentLabelPlaceholder')} />
              </label>
            </div>
            {editingAgent ? (
              <div className="rounded-xl border border-border px-3 py-2 text-sm">
                <div className="text-xs font-medium text-muted-foreground">{t('agentSourcePath')}</div>
                <div className="mt-1 truncate font-mono text-xs text-foreground" title={editingAgent.source ? `${editingAgent.source}${editingAgent.relativePath ? ` · ${editingAgent.relativePath}` : ''}` : undefined}>
                  {editingAgent.source ? `${editingAgent.source}${editingAgent.relativePath ? ` · ${editingAgent.relativePath}` : ''}` : editingAgent.builtin ? t('builtinAgent') : '-'}
                </div>
              </div>
            ) : null}
            <label className="block text-sm font-medium text-foreground">
              {t('agentDescription')}
              <input className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={agentForm.description} disabled={definitionReadonly} onChange={(event) => onUpdateAgentForm('description', event.target.value)} />
            </label>
            <label className="block text-sm font-medium text-foreground">
              {t('agentSystemPrompt')}
              <textarea className="mt-1 min-h-36 w-full resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={agentForm.systemPrompt} disabled={definitionReadonly} onChange={(event) => onUpdateAgentForm('systemPrompt', event.target.value)} />
            </label>

            <AgentProfileCapabilitiesSection
              agentForm={agentForm}
              availableTools={availableTools}
              definitionReadonly={definitionReadonly}
              modelReadonly={modelReadonly}
              capabilityReadonly={capabilityReadonly}
              fixedModelSelectValue={fixedModelSelectValue}
              fixedModelOptions={fixedModelOptions}
              selectedFixedModel={selectedFixedModel}
              fixedModelDisablesThinking={fixedModelDisablesThinking}
              onUpdateAgentForm={onUpdateAgentForm}
              onOpenFixedModelSheet={onOpenFixedModelSheet}
              onToggleAgentTool={onToggleAgentTool}
            />

            {error ? <div className="rounded-md border bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div> : null}
          </div>
        </div>

        <div className="quickforge-settings-divider flex justify-end gap-2 px-5 py-4">
          <Button variant="outline" onClick={onClose} disabled={agentLoading || aiFillLoading}>{t('cancel')}</Button>
          <Button onClick={onSaveAgent} disabled={agentLoading || aiFillLoading || modelReadonly}>{t('save')}</Button>
        </div>
      </section>
    </div>
  )
}
