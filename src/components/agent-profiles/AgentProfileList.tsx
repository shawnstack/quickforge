import type { MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Edit3, MoreHorizontal, Trash2 } from 'lucide-react'
import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import type { AgentMenuPosition, AgentProfile } from './agent-profile-helpers'

type AgentProfileListProps = {
  agentProfiles: AgentProfile[]
  error: string
  openMenuProfileId: string | null
  openMenuAgent: AgentProfile | null
  agentMenuPosition: AgentMenuPosition | null
  onCreateAgent: () => void
  onEditAgent: (agent: AgentProfile) => void
  onToggleSubagentEnabled: (agent: AgentProfile) => void
  onToggleAgentMenu: (event: ReactMouseEvent<HTMLButtonElement>, agentId: string) => void
  onCloseMenu: () => void
  onDeleteAgent: (agent: AgentProfile) => void
}

export function AgentProfileList({
  agentProfiles,
  error,
  openMenuProfileId,
  openMenuAgent,
  agentMenuPosition,
  onCreateAgent,
  onEditAgent,
  onToggleSubagentEnabled,
  onToggleAgentMenu,
  onCloseMenu,
  onDeleteAgent,
}: AgentProfileListProps) {
  return (
    <div className="quickforge-settings-stack">
      <section className="quickforge-settings-section" aria-label={t('agentsTab')}>
        <div className="quickforge-settings-toolbar">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              <Bot className="size-4 text-primary" />
              {t('agentsTab')}
              <InfoTip label={t('agentsDescription')} />
            </div>
          </div>
          <button className="quickforge-settings-button quickforge-settings-button-primary" type="button" onClick={onCreateAgent}>{t('createAgent')}</button>
        </div>

        {error ? <div className="quickforge-settings-alert quickforge-settings-warning-attached">{error}</div> : null}

        {agentProfiles.length === 0 ? (
          <div className="quickforge-settings-empty-row">{t('loading')}</div>
        ) : agentProfiles.map((agent) => (
          <div
            key={agent.id}
            className="quickforge-settings-list-item quickforge-agent-profile-row"
            role="button"
            tabIndex={0}
            onClick={() => onEditAgent(agent)}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onEditAgent(agent)
              }
            }}
          >
            <div className="quickforge-settings-list-item-main quickforge-agent-profile-row-main">
              <div className="quickforge-agent-profile-summary">
                <span className="quickforge-agent-profile-label" title={agent.label}>{agent.label}</span>
                {agent.description ? <span className="quickforge-agent-profile-description" title={agent.description}>{agent.description}</span> : null}
              </div>
            </div>
            <div className="quickforge-settings-list-item-actions" onClick={(event) => event.stopPropagation()}>
              <label className="quickforge-settings-switch" aria-disabled={agent.builtin || agent.readonly ? 'true' : 'false'} title={agent.enabledAsSubagent ? t('disableAsSubagent') : t('enableAsSubagent')}>
                <input
                  type="checkbox"
                  checked={agent.enabledAsSubagent}
                  disabled={agent.builtin || agent.readonly}
                  onChange={() => onToggleSubagentEnabled(agent)}
                />
                <span aria-hidden="true" />
              </label>
              <button
                className="quickforge-settings-icon-action"
                type="button"
                onClick={(event) => onToggleAgentMenu(event, agent.id)}
                title={t('moreActions')}
                aria-label={t('moreActions')}
                aria-haspopup="menu"
                aria-expanded={openMenuProfileId === agent.id}
              >
                <MoreHorizontal className="size-4" />
              </button>
            </div>
          </div>
        ))}
      </section>

      {openMenuAgent && agentMenuPosition ? createPortal(
        <div
          className="fixed z-50 w-36 overflow-hidden rounded-xl border border-border bg-popover py-1 text-sm shadow-quickforge"
          style={{ left: agentMenuPosition.left, top: agentMenuPosition.top }}
          role="menu"
          aria-label={t('moreActions')}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            role="menuitem"
            disabled={openMenuAgent.readonly && !openMenuAgent.builtin}
            onClick={() => {
              onCloseMenu()
              onEditAgent(openMenuAgent)
            }}
          >
            <Edit3 className="size-3.5" />{t('editTask')}
          </button>
          <button
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-destructive hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            role="menuitem"
            disabled={openMenuAgent.builtin || openMenuAgent.readonly}
            onClick={() => {
              onCloseMenu()
              onDeleteAgent(openMenuAgent)
            }}
          >
            <Trash2 className="size-3.5" />{t('delete')}
          </button>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
