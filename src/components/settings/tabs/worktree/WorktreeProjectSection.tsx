import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import type { ProjectInfo, ProjectWorktreeDefaultMode } from '@/lib/types'
import { SettingsSelect } from '../shared'

export type ProjectWorktreeStats = {
  loading: boolean
  isGitRepository: boolean
  extraCount: number
  prunableCount: number
}

export type WorktreeProjectSectionProps = {
  projects: ProjectInfo[]
  selectedProject?: ProjectInfo
  defaultMode: ProjectWorktreeDefaultMode
  defaultBaseBranchDraft: string
  copyIgnoredFilesDraft: string
  setupCommandDraft: string
  stats: ProjectWorktreeStats
  pruning: boolean
  onSelectProject: (projectId: string) => void
  onChangeDefaultMode: (next: ProjectWorktreeDefaultMode) => void
  onChangeBaseBranchDraft: (next: string) => void
  onChangeCopyIgnoredDraft: (next: string) => void
  onChangeSetupCommandDraft: (next: string) => void
  onCommitProjectDraft: () => void
  onPruneWorktrees: () => void
}

/** 渲染 Git Worktree 项目级覆盖配置与维护状态分区。 */
export function WorktreeProjectSection({
  projects,
  selectedProject,
  defaultMode,
  defaultBaseBranchDraft,
  copyIgnoredFilesDraft,
  setupCommandDraft,
  stats,
  pruning,
  onSelectProject,
  onChangeDefaultMode,
  onChangeBaseBranchDraft,
  onChangeCopyIgnoredDraft,
  onChangeSetupCommandDraft,
  onCommitProjectDraft,
  onPruneWorktrees,
}: WorktreeProjectSectionProps) {
  const handleEnterCommit = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      onCommitProjectDraft()
    }
  }

  return (
    <div className="quickforge-settings-group">
      <h3 className="quickforge-settings-group-title">{t('worktreeSettingsGroupProject')}</h3>
      <section className="quickforge-settings-section" aria-label={t('worktreeSettingsGroupProject')}>
        {projects.length === 0 ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-description">{t('worktreeSettingsNoProjects')}</div>
            </div>
          </div>
        ) : (
          <>
            <div className="quickforge-settings-row">
              <div className="quickforge-settings-row-main">
                <div className="quickforge-settings-row-title">{t('project')}</div>
                <div className="quickforge-settings-row-description">
                  {selectedProject?.path || t('worktreeSettingsProjectDescription')}
                </div>
              </div>
              <div className="quickforge-settings-row-control">
                <select
                  className="quickforge-settings-select"
                  aria-label={t('project')}
                  value={selectedProject?.id ?? ''}
                  onChange={(event) => onSelectProject(event.currentTarget.value)}
                >
                  {projects.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {!stats.loading && !stats.isGitRepository ? (
              <div className="quickforge-settings-row">
                <div className="quickforge-settings-row-main">
                  <div className="quickforge-settings-row-description">{t('worktreeSettingsNotGitRepo')}</div>
                </div>
              </div>
            ) : null}

            <div className="quickforge-settings-row">
              <div className="quickforge-settings-row-main">
                <div className="quickforge-settings-row-title">{t('worktreeSettingsProjectModeTitle')}</div>
                <div className="quickforge-settings-row-description">{t('worktreeSettingsProjectModeDescription')}</div>
              </div>
              <div className="quickforge-settings-row-control">
                <SettingsSelect
                  value={defaultMode}
                  label={t('worktreeSettingsProjectModeTitle')}
                  options={[
                    { value: 'inherit', label: t('worktreeSettingsModeInherit') },
                    { value: 'main', label: t('worktreeSettingsModeMain') },
                    { value: 'new', label: t('worktreeSettingsModeNew') },
                  ]}
                  onChange={(value) => onChangeDefaultMode(
                    value === 'main' || value === 'new' ? value : 'inherit',
                  )}
                />
              </div>
            </div>

            <div className="quickforge-settings-row">
              <div className="quickforge-settings-row-main">
                <div className="quickforge-settings-row-title">{t('worktreeSettingsProjectBaseBranchTitle')}</div>
                <div className="quickforge-settings-row-description">{t('worktreeSettingsProjectBaseBranchDescription')}</div>
              </div>
              <div className="quickforge-settings-row-control">
                <input
                  type="text"
                  className="quickforge-settings-input quickforge-settings-mono"
                  value={defaultBaseBranchDraft}
                  aria-label={t('worktreeSettingsProjectBaseBranchTitle')}
                  placeholder={t('worktreeSettingsProjectBaseBranchPlaceholder')}
                  onChange={(event) => onChangeBaseBranchDraft(event.currentTarget.value)}
                  onBlur={onCommitProjectDraft}
                  onKeyDown={handleEnterCommit}
                />
              </div>
            </div>

            <div className="quickforge-settings-row quickforge-settings-row-align-start">
              <div className="quickforge-settings-row-main">
                <div className="quickforge-settings-row-title">
                  {t('worktreeSettingsCopyIgnoredTitle')}
                  <InfoTip label={t('worktreeSettingsCopyIgnoredTip')} />
                </div>
              </div>
              <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
                <textarea
                  className="quickforge-settings-textarea quickforge-settings-mono"
                  rows={3}
                  value={copyIgnoredFilesDraft}
                  aria-label={t('worktreeSettingsCopyIgnoredTitle')}
                  placeholder={t('worktreeSettingsCopyIgnoredPlaceholder')}
                  onChange={(event) => onChangeCopyIgnoredDraft(event.currentTarget.value)}
                  onBlur={onCommitProjectDraft}
                />
              </div>
            </div>

            <div className="quickforge-settings-row">
              <div className="quickforge-settings-row-main">
                <div className="quickforge-settings-row-title">
                  {t('worktreeSettingsSetupCommandTitle')}
                  <InfoTip label={t('worktreeSettingsSetupCommandTip')} />
                </div>
              </div>
              <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
                <input
                  type="text"
                  className="quickforge-settings-input quickforge-settings-mono"
                  value={setupCommandDraft}
                  aria-label={t('worktreeSettingsSetupCommandTitle')}
                  placeholder={t('worktreeSettingsSetupCommandPlaceholder')}
                  onChange={(event) => onChangeSetupCommandDraft(event.currentTarget.value)}
                  onBlur={onCommitProjectDraft}
                  onKeyDown={handleEnterCommit}
                />
              </div>
            </div>

            {stats.isGitRepository ? (
              <div className="quickforge-settings-row">
                <div className="quickforge-settings-row-main">
                  <div className="quickforge-settings-row-title">{t('worktreeSettingsMaintenanceTitle')}</div>
                  <div className="quickforge-settings-row-description">
                    {stats.loading
                      ? t('loading')
                      : stats.extraCount === 0 && stats.prunableCount === 0
                        ? t('worktreeSettingsMaintenanceClean')
                        : t('worktreeSettingsMaintenanceSummary', {
                            count: stats.extraCount,
                            prunable: stats.prunableCount,
                          })}
                  </div>
                </div>
                <div className="quickforge-settings-row-control">
                  <button
                    type="button"
                    className="quickforge-settings-button"
                    disabled={pruning || stats.loading}
                    onClick={onPruneWorktrees}
                  >
                    {t('gitWorktreePrune')}
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  )
}
