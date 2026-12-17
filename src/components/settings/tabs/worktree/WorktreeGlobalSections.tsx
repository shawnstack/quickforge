import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import {
  normalizeWorktreeBranchPrefix,
  type WorktreeMergeStrategy,
  type WorktreeSettings,
  type WorktreeSubagentCleanup,
} from '@/lib/worktree-settings'
import type { WorktreeNewSessionMode } from '@/lib/types'
import { SettingsSelect, SettingsSwitch } from '../shared'

export type WorktreeGlobalSectionsProps = {
  settings: WorktreeSettings
  rootDirDraft: string
  branchPrefixDraft: string
  subagentBranchPrefixDraft: string
  defaultRoot: string
  effectiveRoot: string
  isLocalRequest: boolean
  openingRoot: boolean
  onToggleEnabled: (next: boolean) => void
  onChangeDefaultMode: (next: WorktreeNewSessionMode) => void
  onToggleSubagentIsolation: (next: boolean) => void
  onChangeRootDirDraft: (next: string) => void
  onCommitGlobalDraft: () => void
  onResetRootDir: () => void
  onOpenRootFolder: () => void
  onChangeBranchPrefixDraft: (next: string) => void
  onChangeSubagentBranchPrefixDraft: (next: string) => void
  onChangeDefaultMergeStrategy: (next: WorktreeMergeStrategy) => void
  onToggleRemoveAfterMerge: (next: boolean) => void
  onToggleDeleteBranchAfterMerge: (next: boolean) => void
  onChangeSubagentCleanup: (next: WorktreeSubagentCleanup) => void
}

/** 渲染 Git Worktree 全局配置分组（开关与默认模式、路径与分支、合流与清理）。 */
export function WorktreeGlobalSections({
  settings,
  rootDirDraft,
  branchPrefixDraft,
  subagentBranchPrefixDraft,
  defaultRoot,
  effectiveRoot,
  isLocalRequest,
  openingRoot,
  onToggleEnabled,
  onChangeDefaultMode,
  onToggleSubagentIsolation,
  onChangeRootDirDraft,
  onCommitGlobalDraft,
  onResetRootDir,
  onOpenRootFolder,
  onChangeBranchPrefixDraft,
  onChangeSubagentBranchPrefixDraft,
  onChangeDefaultMergeStrategy,
  onToggleRemoveAfterMerge,
  onToggleDeleteBranchAfterMerge,
  onChangeSubagentCleanup,
}: WorktreeGlobalSectionsProps) {
  const branchPreview = `${normalizeWorktreeBranchPrefix(branchPrefixDraft, settings.branchPrefix)}/wt-xxxxx`
  const subagentPreview = `${normalizeWorktreeBranchPrefix(subagentBranchPrefixDraft, settings.subagentBranchPrefix)}/wt-xxxxx`
  const handleEnterCommit = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      onCommitGlobalDraft()
    }
  }

  return (
    <>
      <div className="quickforge-settings-group">
        <h3 className="quickforge-settings-group-title">{t('worktreeSettingsGroupToggle')}</h3>
        <section className="quickforge-settings-section" aria-label={t('worktreeSettingsGroupToggle')}>
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsEnabledTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsEnabledDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={settings.enabled}
                label={t('worktreeSettingsEnabledTitle')}
                onChange={onToggleEnabled}
              />
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsDefaultModeTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsDefaultModeDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSelect
                value={settings.defaultModeForNewSession}
                disabled={!settings.enabled}
                label={t('worktreeSettingsDefaultModeTitle')}
                options={[
                  { value: 'main', label: t('worktreeSettingsModeMain') },
                  { value: 'new', label: t('worktreeSettingsModeNew') },
                ]}
                onChange={(value) => onChangeDefaultMode(value === 'new' ? 'new' : 'main')}
              />
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsSubagentIsolationTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsSubagentIsolationDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={settings.allowSubagentIsolation}
                disabled={!settings.enabled}
                label={t('worktreeSettingsSubagentIsolationTitle')}
                onChange={onToggleSubagentIsolation}
              />
            </div>
          </div>
        </section>
      </div>

      <div className="quickforge-settings-group">
        <h3 className="quickforge-settings-group-title">{t('worktreeSettingsGroupPathBranch')}</h3>
        <section className="quickforge-settings-section" aria-label={t('worktreeSettingsGroupPathBranch')}>
          <div className="quickforge-settings-row quickforge-settings-row-align-start">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('worktreeSettingsRootDirTitle')}
                <InfoTip label={t('worktreeSettingsRootDirTip')} />
              </div>
              <div className="quickforge-settings-row-description quickforge-settings-mono">
                {t('worktreeSettingsRootDirEffective', { path: effectiveRoot || defaultRoot || '~/.quickforge/worktrees' })}
              </div>
            </div>
            <div className="quickforge-settings-row-control quickforge-settings-row-control-wide quickforge-terminal-shell-command-control">
              <input
                type="text"
                className="quickforge-settings-input quickforge-settings-mono"
                value={rootDirDraft}
                aria-label={t('worktreeSettingsRootDirTitle')}
                placeholder={defaultRoot || '~/.quickforge/worktrees'}
                onChange={(event) => onChangeRootDirDraft(event.currentTarget.value)}
                onBlur={onCommitGlobalDraft}
                onKeyDown={handleEnterCommit}
              />
              {rootDirDraft.trim() ? (
                <button
                  type="button"
                  className="quickforge-settings-button"
                  onClick={onResetRootDir}
                >
                  {t('worktreeSettingsRootDirReset')}
                </button>
              ) : null}
              <button
                type="button"
                className="quickforge-settings-button"
                disabled={!isLocalRequest || openingRoot}
                title={isLocalRequest ? undefined : t('worktreeSettingsOpenRootLocalOnly')}
                onClick={onOpenRootFolder}
              >
                {t('worktreeSettingsOpenRoot')}
              </button>
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsBranchPrefixTitle')}</div>
              <div className="quickforge-settings-row-description quickforge-settings-mono">
                {t('worktreeSettingsBranchPrefixDescription', { preview: branchPreview })}
              </div>
            </div>
            <div className="quickforge-settings-row-control">
              <input
                type="text"
                className="quickforge-settings-input quickforge-settings-mono"
                value={branchPrefixDraft}
                aria-label={t('worktreeSettingsBranchPrefixTitle')}
                placeholder="qf"
                onChange={(event) => onChangeBranchPrefixDraft(event.currentTarget.value)}
                onBlur={onCommitGlobalDraft}
                onKeyDown={handleEnterCommit}
              />
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsSubagentPrefixTitle')}</div>
              <div className="quickforge-settings-row-description quickforge-settings-mono">
                {t('worktreeSettingsSubagentPrefixDescription', { preview: subagentPreview })}
              </div>
            </div>
            <div className="quickforge-settings-row-control">
              <input
                type="text"
                className="quickforge-settings-input quickforge-settings-mono"
                value={subagentBranchPrefixDraft}
                aria-label={t('worktreeSettingsSubagentPrefixTitle')}
                placeholder="qf-sub"
                onChange={(event) => onChangeSubagentBranchPrefixDraft(event.currentTarget.value)}
                onBlur={onCommitGlobalDraft}
                onKeyDown={handleEnterCommit}
              />
            </div>
          </div>
        </section>
      </div>

      <div className="quickforge-settings-group">
        <h3 className="quickforge-settings-group-title">{t('worktreeSettingsGroupMergeCleanup')}</h3>
        <section className="quickforge-settings-section" aria-label={t('worktreeSettingsGroupMergeCleanup')}>
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsDefaultMergeStrategyTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsDefaultMergeStrategyDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSelect
                value={settings.defaultMergeStrategy}
                label={t('worktreeSettingsDefaultMergeStrategyTitle')}
                options={[
                  { value: 'merge', label: t('gitWorktreeMergeStrategyMerge') },
                  { value: 'squash', label: t('gitWorktreeMergeStrategySquash') },
                ]}
                onChange={(value) => onChangeDefaultMergeStrategy(value === 'squash' ? 'squash' : 'merge')}
              />
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsRemoveAfterMergeTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsRemoveAfterMergeDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={settings.removeAfterMerge}
                label={t('worktreeSettingsRemoveAfterMergeTitle')}
                onChange={onToggleRemoveAfterMerge}
              />
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsDeleteBranchAfterMergeTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsDeleteBranchAfterMergeDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={settings.removeAfterMerge && settings.deleteBranchAfterMerge}
                disabled={!settings.removeAfterMerge}
                label={t('worktreeSettingsDeleteBranchAfterMergeTitle')}
                onChange={onToggleDeleteBranchAfterMerge}
              />
            </div>
          </div>

          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">{t('worktreeSettingsSubagentCleanupTitle')}</div>
              <div className="quickforge-settings-row-description">{t('worktreeSettingsSubagentCleanupDescription')}</div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSelect
                value={settings.subagentCleanup}
                label={t('worktreeSettingsSubagentCleanupTitle')}
                options={[
                  { value: 'clean-only', label: t('worktreeSettingsSubagentCleanupCleanOnly') },
                  { value: 'never', label: t('worktreeSettingsSubagentCleanupNever') },
                ]}
                onChange={(value) => onChangeSubagentCleanup(value === 'never' ? 'never' : 'clean-only')}
              />
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
