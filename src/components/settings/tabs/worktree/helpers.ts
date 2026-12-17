import { t } from '@/lib/i18n'
import type { ProjectInfo, ProjectWorktreeDefaultMode } from '@/lib/types'
import {
  normalizeProjectWorktreeConfig,
  type NormalizedProjectWorktreeConfig,
  type WorktreeSettings,
} from '@/lib/worktree-settings'

export type ProjectWorktreeDraft = {
  defaultMode: ProjectWorktreeDefaultMode
  defaultBaseBranch: string
  copyIgnoredFilesText: string
  setupCommand: string
}

export type GlobalWorktreeTextDraft = {
  rootDir: string
  branchPrefix: string
  subagentBranchPrefix: string
}

export async function requestWorktreeJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : undefined),
      ...init?.headers,
    },
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new Error(payload?.error || t('requestFailed'))
  return payload as T
}

export function projectDraftFromProject(project?: ProjectInfo): ProjectWorktreeDraft {
  const normalized = normalizeProjectWorktreeConfig(project?.worktree)
  return {
    defaultMode: normalized.defaultMode,
    defaultBaseBranch: normalized.defaultBaseBranch,
    copyIgnoredFilesText: normalized.copyIgnoredFiles.join('\n'),
    setupCommand: normalized.setupCommand,
  }
}

export function projectConfigFromDraft(draft: ProjectWorktreeDraft): NormalizedProjectWorktreeConfig {
  const lines = draft.copyIgnoredFilesText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return normalizeProjectWorktreeConfig({
    defaultMode: draft.defaultMode,
    defaultBaseBranch: draft.defaultBaseBranch,
    copyIgnoredFiles: lines,
    setupCommand: draft.setupCommand,
  })
}

export function projectConfigsEqual(a: NormalizedProjectWorktreeConfig, b: NormalizedProjectWorktreeConfig): boolean {
  if (a.defaultMode !== b.defaultMode) return false
  if (a.defaultBaseBranch !== b.defaultBaseBranch) return false
  if (a.setupCommand !== b.setupCommand) return false
  if (a.copyIgnoredFiles.length !== b.copyIgnoredFiles.length) return false
  return a.copyIgnoredFiles.every((item, index) => item === b.copyIgnoredFiles[index])
}

export function globalSettingsEqual(a: WorktreeSettings, b: WorktreeSettings): boolean {
  return a.enabled === b.enabled
    && a.defaultModeForNewSession === b.defaultModeForNewSession
    && a.allowSubagentIsolation === b.allowSubagentIsolation
    && a.rootDir === b.rootDir
    && a.branchPrefix === b.branchPrefix
    && a.subagentBranchPrefix === b.subagentBranchPrefix
    && a.defaultMergeStrategy === b.defaultMergeStrategy
    && a.removeAfterMerge === b.removeAfterMerge
    && a.deleteBranchAfterMerge === b.deleteBranchAfterMerge
    && a.subagentCleanup === b.subagentCleanup
}

export function visibleNonBotProjects(projects: ProjectInfo[]): ProjectInfo[] {
  return projects.filter((item) => item.kind !== 'bot')
}
