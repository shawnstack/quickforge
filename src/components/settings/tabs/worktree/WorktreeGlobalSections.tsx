import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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

/** 渲染 Git Worktree 全局配置卡：解释收拢进 ? 浮层，仅保留实时路径与分支预览。 */
export function WorktreeGlobalSections({
  settings,
  rootDirDraft,
  branchPrefixDraft,
  subagentBranchPrefixDraft,
  defaultRoot,
  effectiveRoot,
  isLocalRequest,
  openingRoot,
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
    <section className="quickforge-settings-section" aria-label={t('worktreeSettingsTabGlobal')}>
      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {t('worktreeSettingsDefaultModeTitle')}
            <InfoTip label={t('worktreeSettingsDefaultModeDescription')} />
          </div>
        </div>
        <div className="quickforge-settings-row-control">
          <div className="quickforge-settings-segmented" role="group" aria-label={t('worktreeSettingsDefaultModeTitle')}>
            <button
              type="button"
              aria-pressed={settings.defaultModeForNewSession === 'main'}
              className={cn(
                'quickforge-settings-segmented-option',
                settings.defaultModeForNewSession === 'main' && 'quickforge-settings-segmented-option-active',
              )}
              onClick={() => onChangeDefaultMode('main')}
            >
              {t('worktreeSettingsModeMain')}
            </button>
            <button
              type="button"
              aria-pressed={settings.defaultModeForNewSession === 'new'}
              className={cn(
                'quickforge-settings-segmented-option',
                settings.defaultModeForNewSession === 'new' && 'quickforge-settings-segmented-option-active',
              )}
              onClick={() => onChangeDefaultMode('new')}
            >
              {t('worktreeSettingsModeNew')}
            </button>
          </div>
        </div>
      </div>

      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {t('worktreeSettingsSubagentIsolationTitle')}
            <InfoTip label={t('worktreeSettingsSubagentIsolationDescription')} />
          </div>
        </div>
        <div className="quickforge-settings-row-control">
          <SettingsSwitch
            checked={settings.allowSubagentIsolation}
            label={t('worktreeSettingsSubagentIsolationTitle')}
            onChange={onToggleSubagentIsolation}
          />
        </div>
      </div>

      <div className="quickforge-settings-row quickforge-settings-row-align-start">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {t('worktreeSettingsRootDirTitle')}
            <InfoTip label={t('worktreeSettingsRootDirTip')} />
          </div>
          <div className="quickforge-settings-row-description quickforge-settings-mono">
            {effectiveRoot || defaultRoot || '~/.quickforge/worktrees'}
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
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
              onClick={onResetRootDir}
            >
              {t('worktreeSettingsRootDirReset')}
            </button>
          ) : null}
          <button
            type="button"
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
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
          <div className="quickforge-settings-row-description quickforge-settings-mono">{branchPreview}</div>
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
          <div className="quickforge-settings-row-description quickforge-settings-mono">{subagentPreview}</div>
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

      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {t('worktreeSettingsDefaultMergeStrategyTitle')}
            <InfoTip label={t('worktreeSettingsDefaultMergeStrategyDescription')} />
          </div>
        </div>
        <div className="quickforge-settings-row-control">
          <div className="quickforge-settings-segmented" role="group" aria-label={t('worktreeSettingsDefaultMergeStrategyTitle')}>
            <button
              type="button"
              aria-pressed={settings.defaultMergeStrategy === 'merge'}
              className={cn(
                'quickforge-settings-segmented-option',
                settings.defaultMergeStrategy === 'merge' && 'quickforge-settings-segmented-option-active',
              )}
              onClick={() => onChangeDefaultMergeStrategy('merge')}
            >
              {t('gitWorktreeMergeStrategyMerge')}
            </button>
            <button
              type="button"
              aria-pressed={settings.defaultMergeStrategy === 'squash'}
              className={cn(
                'quickforge-settings-segmented-option',
                settings.defaultMergeStrategy === 'squash' && 'quickforge-settings-segmented-option-active',
              )}
              onClick={() => onChangeDefaultMergeStrategy('squash')}
            >
              {t('gitWorktreeMergeStrategySquash')}
            </button>
          </div>
        </div>
      </div>

      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {t('worktreeSettingsRemoveAfterMergeTitle')}
            <InfoTip label={t('worktreeSettingsRemoveAfterMergeDescription')} />
          </div>
        </div>
        <div className="quickforge-settings-row-control">
          <SettingsSwitch
            checked={settings.removeAfterMerge}
            label={t('worktreeSettingsRemoveAfterMergeTitle')}
            onChange={onToggleRemoveAfterMerge}
          />
        </div>
      </div>

      {settings.removeAfterMerge ? (
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('worktreeSettingsDeleteBranchAfterMergeTitle')}
              <InfoTip label={t('worktreeSettingsDeleteBranchAfterMergeDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch
              checked={settings.deleteBranchAfterMerge}
              label={t('worktreeSettingsDeleteBranchAfterMergeTitle')}
              onChange={onToggleDeleteBranchAfterMerge}
            />
          </div>
        </div>
      ) : null}

      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {t('worktreeSettingsSubagentCleanupTitle')}
            <InfoTip label={t('worktreeSettingsSubagentCleanupDescription')} />
          </div>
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
  )
}
