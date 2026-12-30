import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { SettingsSwitch } from '../shared'

export type WorktreeSubTab = 'global' | 'project'

export type WorktreeTabHeaderProps = {
  enabled: boolean
  activeTab: WorktreeSubTab
  onToggleEnabled: (next: boolean) => void
  onSelectTab: (next: WorktreeSubTab) => void
}

/** Worktree 顶部总开关卡片与「全局配置 / 项目覆盖」分段栏。 */
export function WorktreeTabHeader({
  enabled,
  activeTab,
  onToggleEnabled,
  onSelectTab,
}: WorktreeTabHeaderProps) {
  return (
    <>
      <section className="quickforge-settings-section" aria-label={t('worktreeSettingsEnabledTitle')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('worktreeSettingsEnabledTitle')}
              <InfoTip label={t('worktreeSettingsEnabledDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch
              checked={enabled}
              label={t('worktreeSettingsEnabledTitle')}
              onChange={onToggleEnabled}
            />
          </div>
        </div>
      </section>

      {enabled ? (
        <div className="quickforge-settings-segmented self-start" role="tablist" aria-label={t('worktreeSettingsTab')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'global'}
            className={cn(
              'quickforge-settings-segmented-option',
              activeTab === 'global' && 'quickforge-settings-segmented-option-active',
            )}
            onClick={() => onSelectTab('global')}
          >
            {t('worktreeSettingsTabGlobal')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'project'}
            className={cn(
              'quickforge-settings-segmented-option',
              activeTab === 'project' && 'quickforge-settings-segmented-option-active',
            )}
            onClick={() => onSelectTab('project')}
          >
            {t('worktreeSettingsTabProject')}
          </button>
        </div>
      ) : null}
    </>
  )
}
