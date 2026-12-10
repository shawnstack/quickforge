import type { MouseEvent as ReactMouseEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { t } from '@/lib/i18n'
import { modelDisplayLabel as modelLabel } from '@/lib/model-display-label'
import { MAX_RUNTIME_MINUTES, MIN_RUNTIME_MINUTES } from './agent-runtime'
import {
  modelOptionValue,
  type AgentFormState,
  type AgentThinkingLevel,
  type AnyModel,
  type AvailableTool,
} from './agent-profile-helpers'

type AgentProfileCapabilitiesSectionProps = {
  agentForm: AgentFormState
  availableTools: AvailableTool[]
  definitionReadonly: boolean
  modelReadonly: boolean
  capabilityReadonly: boolean
  fixedModelSelectValue: string
  fixedModelOptions: AnyModel[]
  selectedFixedModel?: AnyModel
  fixedModelDisablesThinking: boolean
  onUpdateAgentForm: <K extends keyof AgentFormState>(key: K, value: AgentFormState[K]) => void
  onOpenFixedModelSheet: (event: ReactMouseEvent<HTMLButtonElement>) => void
  onToggleAgentTool: (toolName: string) => void
}

export function AgentProfileCapabilitiesSection({
  agentForm,
  availableTools,
  definitionReadonly,
  modelReadonly,
  capabilityReadonly,
  fixedModelSelectValue,
  fixedModelOptions,
  selectedFixedModel,
  fixedModelDisablesThinking,
  onUpdateAgentForm,
  onOpenFixedModelSheet,
  onToggleAgentTool,
}: AgentProfileCapabilitiesSectionProps) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-foreground">
          {t('agentModelMode')}
          <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={agentForm.modelMode} disabled={modelReadonly} onChange={(event) => onUpdateAgentForm('modelMode', event.target.value as AgentFormState['modelMode'])}>
            <option value="inherit">{t('agentModelInherit')}</option>
            <option value="fixed">{t('agentModelFixed')}</option>
          </select>
        </label>
        <label className="block text-sm font-medium text-foreground">
          {t('agentFixedModel')}
          <select className="quickforge-model-select-desktop mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={fixedModelSelectValue} disabled={modelReadonly || agentForm.modelMode !== 'fixed'} onChange={(event) => onUpdateAgentForm('fixedModelValue', event.target.value)}>
            <option value="">{t('agentModelInherit')}</option>
            {fixedModelOptions.map((model) => (
              <option key={modelOptionValue(model)} value={modelOptionValue(model)}>{modelLabel(model)}</option>
            ))}
          </select>
          <button
            type="button"
            className="quickforge-model-select-mobile mt-1 flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-sm text-left outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            disabled={modelReadonly || agentForm.modelMode !== 'fixed'}
            onClick={onOpenFixedModelSheet}
          >
            <span className="truncate">{selectedFixedModel ? modelLabel(selectedFixedModel) : t('agentModelInherit')}</span>
            <ChevronDown className="ml-2 size-4 shrink-0 text-muted-foreground" />
          </button>
        </label>
      </div>
      <label className="block text-sm font-medium text-foreground">
        {t('agentThinkingLevel')}
        <select
          className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          value={fixedModelDisablesThinking && agentForm.thinkingLevel !== 'inherit' ? 'off' : agentForm.thinkingLevel}
          disabled={modelReadonly || fixedModelDisablesThinking}
          onChange={(event) => onUpdateAgentForm('thinkingLevel', event.target.value as AgentThinkingLevel)}
        >
          <option value="inherit">{t('agentThinkingInherit')}</option>
          <option value="off">{t('thinkingOff')}</option>
          <option value="low">{t('thinkingLow')}</option>
          <option value="medium">{t('thinkingMedium')}</option>
          <option value="high">{t('thinkingHigh')}</option>
          <option value="xhigh">{t('thinkingXHigh')}</option>
        </select>
        <span className="mt-1 block text-xs text-muted-foreground">
          {fixedModelDisablesThinking ? t('agentThinkingUnsupported') : t('agentThinkingDescription')}
        </span>
      </label>
      <div>
        <div className="mb-2 text-sm font-medium text-foreground">{t('allowedTools')}</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {availableTools.map((tool) => (
            <label key={tool.name} className="flex items-start gap-2 rounded-xl border border-border p-3 text-sm disabled:opacity-60">
              <input type="checkbox" className="mt-1" disabled={definitionReadonly} checked={agentForm.allowedTools.includes(tool.name)} onChange={() => onToggleAgentTool(tool.name)} />
              <span>
                <span className="font-medium text-foreground">{tool.label}</span>
                <span className="ml-2 font-mono text-xs text-muted-foreground">{tool.name}</span>
                {tool.riskLevel === 'dangerous' ? <span className="ml-2 rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700">{t('highRiskTool')}</span> : null}
                <span className="mt-1 block text-xs text-muted-foreground">{tool.description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-foreground">
          {t('maxRuntimeMinutes')}
          <input
            type="number"
            min={MIN_RUNTIME_MINUTES}
            max={MAX_RUNTIME_MINUTES}
            step="any"
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            value={agentForm.maxRuntimeMinutes}
            disabled={definitionReadonly}
            onChange={(event) => onUpdateAgentForm('maxRuntimeMinutes', event.target.value)}
          />
          <span className="mt-1 block text-xs text-muted-foreground">{t('maxRuntimeMinutesHelp')}</span>
        </label>
        <label className="block text-sm font-medium text-foreground">
          {t('maxToolCalls')}
          <input type="number" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" value={agentForm.maxToolCalls} disabled={definitionReadonly} onChange={(event) => onUpdateAgentForm('maxToolCalls', event.target.value)} />
        </label>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={agentForm.allowMcpTools} disabled={capabilityReadonly} onChange={(event) => onUpdateAgentForm('allowMcpTools', event.target.checked)} />
          {t('allowMcpTools')}
        </label>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={agentForm.allowAgentSkills} disabled={capabilityReadonly} onChange={(event) => onUpdateAgentForm('allowAgentSkills', event.target.checked)} />
          {t('allowAgentSkills')}
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={agentForm.enabledAsSubagent} disabled={definitionReadonly} onChange={(event) => onUpdateAgentForm('enabledAsSubagent', event.target.checked)} />
        {t('enabledAsSubagent')}
      </label>
    </>
  )
}
