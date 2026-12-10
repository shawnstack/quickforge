import { Pencil, Plus, Trash2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import { HOOK_EVENT_LABEL_KEYS, type HookConfig } from '@/lib/hooks-settings'
import { SettingsSwitch } from '../shared'
import { hookActionSummary } from './hook-helpers'

export type HookListSectionProps = {
  hooks: HookConfig[]
  saving: boolean
  onToggleEnabled: (hookId: string, enabled: boolean) => void
  onEdit: (hook: HookConfig) => void
  onDelete: (hook: HookConfig) => void
  onAdd: () => void
}

function renderHookListItem(
  hook: HookConfig,
  saving: boolean,
  onToggleEnabled: (hookId: string, enabled: boolean) => void,
  onEdit: (hook: HookConfig) => void,
  onDelete: (hook: HookConfig) => void,
) {
  return (
    <div className="quickforge-settings-row" key={hook.id}>
      <div className="shrink-0 flex items-center">
        <SettingsSwitch
          checked={hook.enabled}
          onChange={(checked) => onToggleEnabled(hook.id, checked)}
          disabled={saving}
          aria-label={t('hooksEnabled')}
        />
      </div>
      <div className="quickforge-settings-row-main">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`quickforge-settings-row-title${hook.enabled ? '' : ' opacity-60'}`}>{hook.name}</span>
          {hook.events.map((event) => (
            <span className="quickforge-settings-badge quickforge-settings-badge-muted" key={event}>
              {t(HOOK_EVENT_LABEL_KEYS[event])}
            </span>
          ))}
        </div>
        <code
          className="mt-1 block truncate font-mono text-xs text-muted-foreground"
          title={hookActionSummary(hook)}
        >{hookActionSummary(hook)}</code>
      </div>
      <div className="quickforge-settings-row-control quickforge-settings-icon-actions">
        <button
          type="button"
          className="quickforge-settings-icon-action"
          aria-label={t('hooksEditHook', { name: hook.name })}
          title={t('hooksEdit')}
          disabled={saving}
          onClick={() => onEdit(hook)}
        >
          <Pencil className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="quickforge-settings-icon-action quickforge-settings-icon-action-danger"
          aria-label={t('hooksDeleteHook', { name: hook.name })}
          title={t('delete')}
          disabled={saving}
          onClick={() => onDelete(hook)}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

/** 渲染已配置 Hook 列表与新增入口，保持扁平 JSX 以兼容浅层测试夹具。 */
export function renderHookListSection({
  hooks,
  saving,
  onToggleEnabled,
  onEdit,
  onDelete,
  onAdd,
}: HookListSectionProps) {
  return (
    <section className="quickforge-settings-section" aria-label={t('hooksTab')}>
      <div className="quickforge-settings-list-header">
        <div>
          <div className="quickforge-settings-row-title">
            {t('hooksTab')}
            <InfoTip label={t('hooksTabInfo')} />
          </div>
        </div>
        <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{t('hooksCount', { count: hooks.length })}</span>
      </div>

      {hooks.length === 0 ? (
        <div className="quickforge-settings-empty-row">{t('hooksEmpty')}</div>
      ) : hooks.map((hook) => renderHookListItem(hook, saving, onToggleEnabled, onEdit, onDelete))}

      <div className="flex items-center gap-2 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3">
        <button
          type="button"
          className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
          onClick={onAdd}
          disabled={saving}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {t('hooksAdd')}
        </button>
      </div>
    </section>
  )
}
