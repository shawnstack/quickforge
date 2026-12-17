import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'
import type { ProjectInfo, ProjectWorktreeConfig, ProjectWorktreeDefaultMode, WorktreeNewSessionMode } from '@/lib/types'

export const WORKTREE_SETTINGS_KEY = 'worktree-settings'
const WORKTREE_SETTINGS_BROADCAST_CHANNEL = 'quickforge-worktree-settings'

const MAX_BRANCH_PREFIX_LENGTH = 40
const MAX_ROOT_DIR_LENGTH = 500
const MAX_BASE_BRANCH_LENGTH = 120
const MAX_COPY_IGNORED_ENTRIES = 50
const MAX_SETUP_COMMAND_LENGTH = 2000

export type WorktreeMergeStrategy = 'merge' | 'squash'
export type WorktreeSubagentCleanup = 'clean-only' | 'never'

export type WorktreeSettings = {
  enabled: boolean
  defaultModeForNewSession: WorktreeNewSessionMode
  allowSubagentIsolation: boolean
  rootDir: string
  branchPrefix: string
  subagentBranchPrefix: string
  defaultMergeStrategy: WorktreeMergeStrategy
  removeAfterMerge: boolean
  deleteBranchAfterMerge: boolean
  subagentCleanup: WorktreeSubagentCleanup
}

export type NormalizedProjectWorktreeConfig = {
  defaultMode: ProjectWorktreeDefaultMode
  defaultBaseBranch: string
  copyIgnoredFiles: string[]
  setupCommand: string
}

export const DEFAULT_WORKTREE_SETTINGS: WorktreeSettings = {
  enabled: true,
  defaultModeForNewSession: 'main',
  allowSubagentIsolation: true,
  rootDir: '',
  branchPrefix: 'qf',
  subagentBranchPrefix: 'qf-sub',
  defaultMergeStrategy: 'merge',
  removeAfterMerge: true,
  deleteBranchAfterMerge: true,
  subagentCleanup: 'clean-only',
}

export const DEFAULT_PROJECT_WORKTREE_CONFIG: NormalizedProjectWorktreeConfig = {
  defaultMode: 'inherit',
  defaultBaseBranch: '',
  copyIgnoredFiles: [],
  setupCommand: '',
}

const VALID_NEW_SESSION_MODES = new Set<WorktreeNewSessionMode>(['main', 'new'])
const VALID_PROJECT_MODES = new Set<ProjectWorktreeDefaultMode>(['inherit', 'main', 'new'])
const VALID_MERGE_STRATEGIES = new Set<WorktreeMergeStrategy>(['merge', 'squash'])
const VALID_SUBAGENT_CLEANUPS = new Set<WorktreeSubagentCleanup>(['clean-only', 'never'])

let cachedWorktreeSettings: WorktreeSettings = { ...DEFAULT_WORKTREE_SETTINGS }

type WorktreeSettingsListener = () => void
const worktreeSettingsListeners = new Set<WorktreeSettingsListener>()

let broadcastChannel: BroadcastChannel | null = null

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** Normalize a Git branch prefix; falls back when empty or invalid for Git refs. */
export function normalizeWorktreeBranchPrefix(value: unknown, fallback = 'qf'): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '')
  if (!trimmed || trimmed.length > MAX_BRANCH_PREFIX_LENGTH) return fallback
  if (hasControlCharacter(trimmed) || /[\s~^:?*[\]\\]/.test(trimmed)) return fallback
  if (trimmed.includes('..') || trimmed.includes('@{') || trimmed.includes('//')) return fallback
  const segments = trimmed.split('/')
  for (const segment of segments) {
    if (!segment || segment.startsWith('.') || segment.endsWith('.') || segment.endsWith('.lock')) {
      return fallback
    }
  }
  return trimmed
}

/** Normalize an optional custom worktrees root directory; returns empty string when unset or invalid. */
export function normalizeWorktreeRootDir(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_ROOT_DIR_LENGTH || hasControlCharacter(trimmed)) return ''
  const isHomeRelative = trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')
  const isAbsoluteUnix = trimmed.startsWith('/')
  const isAbsoluteWindows = /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')
  if (!isHomeRelative && !isAbsoluteUnix && !isAbsoluteWindows) return ''
  return trimmed
}

/** Normalize persisted or user-edited global worktree settings into a valid complete shape. */
export function normalizeWorktreeSettings(value: unknown): WorktreeSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_WORKTREE_SETTINGS }
  }
  const source = value as Partial<WorktreeSettings>
  const removeAfterMerge = source.removeAfterMerge !== false
  return {
    enabled: source.enabled !== false,
    defaultModeForNewSession: typeof source.defaultModeForNewSession === 'string' && VALID_NEW_SESSION_MODES.has(source.defaultModeForNewSession)
      ? source.defaultModeForNewSession
      : DEFAULT_WORKTREE_SETTINGS.defaultModeForNewSession,
    allowSubagentIsolation: source.allowSubagentIsolation !== false,
    rootDir: normalizeWorktreeRootDir(source.rootDir),
    branchPrefix: normalizeWorktreeBranchPrefix(source.branchPrefix, DEFAULT_WORKTREE_SETTINGS.branchPrefix),
    subagentBranchPrefix: normalizeWorktreeBranchPrefix(
      source.subagentBranchPrefix,
      DEFAULT_WORKTREE_SETTINGS.subagentBranchPrefix,
    ),
    defaultMergeStrategy: typeof source.defaultMergeStrategy === 'string' && VALID_MERGE_STRATEGIES.has(source.defaultMergeStrategy)
      ? source.defaultMergeStrategy
      : DEFAULT_WORKTREE_SETTINGS.defaultMergeStrategy,
    removeAfterMerge,
    deleteBranchAfterMerge: removeAfterMerge && source.deleteBranchAfterMerge !== false,
    subagentCleanup: typeof source.subagentCleanup === 'string' && VALID_SUBAGENT_CLEANUPS.has(source.subagentCleanup)
      ? source.subagentCleanup
      : DEFAULT_WORKTREE_SETTINGS.subagentCleanup,
  }
}

/** Normalize per-project worktree overrides into a complete shape. */
export function normalizeProjectWorktreeConfig(value: unknown): NormalizedProjectWorktreeConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_PROJECT_WORKTREE_CONFIG, copyIgnoredFiles: [] }
  }
  const source = value as ProjectWorktreeConfig
  const defaultMode = typeof source.defaultMode === 'string' && VALID_PROJECT_MODES.has(source.defaultMode)
    ? source.defaultMode
    : DEFAULT_PROJECT_WORKTREE_CONFIG.defaultMode
  const rawBaseBranch = typeof source.defaultBaseBranch === 'string' ? source.defaultBaseBranch.trim() : ''
  const defaultBaseBranch = rawBaseBranch && rawBaseBranch.length <= MAX_BASE_BRANCH_LENGTH && !hasControlCharacter(rawBaseBranch)
    ? rawBaseBranch
    : ''

  const copyIgnoredFiles: string[] = []
  const seen = new Set<string>()
  if (Array.isArray(source.copyIgnoredFiles)) {
    for (const item of source.copyIgnoredFiles) {
      if (typeof item !== 'string') continue
      const trimmed = item.trim()
      if (!trimmed || hasControlCharacter(trimmed)) continue
      if (seen.has(trimmed)) continue
      seen.add(trimmed)
      copyIgnoredFiles.push(trimmed)
      if (copyIgnoredFiles.length >= MAX_COPY_IGNORED_ENTRIES) break
    }
  }

  const rawSetupCommand = typeof source.setupCommand === 'string' ? source.setupCommand.trim() : ''
  const setupCommand = rawSetupCommand && !rawSetupCommand.includes('\0')
    ? rawSetupCommand.slice(0, MAX_SETUP_COMMAND_LENGTH)
    : ''

  return {
    defaultMode,
    defaultBaseBranch,
    copyIgnoredFiles,
    setupCommand,
  }
}

/** Resolve whether a new project session should default to main workspace or a new worktree. */
export function resolveEffectiveNewSessionWorktreeMode(
  settings: WorktreeSettings,
  project?: Pick<ProjectInfo, 'kind' | 'worktree'> | null,
): WorktreeNewSessionMode {
  if (!settings.enabled || project?.kind === 'bot') return 'main'
  const projectMode = project?.worktree?.defaultMode
  if (projectMode === 'main' || projectMode === 'new') return projectMode
  return settings.defaultModeForNewSession
}

function writeCache(settings: WorktreeSettings): WorktreeSettings {
  cachedWorktreeSettings = settings
  for (const listener of [...worktreeSettingsListeners]) listener()
  return settings
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return broadcastChannel
  try {
    broadcastChannel = new BroadcastChannel(WORKTREE_SETTINGS_BROADCAST_CHANNEL)
    broadcastChannel.onmessage = (event: MessageEvent) => {
      writeCache(normalizeWorktreeSettings(event.data))
    }
  } catch {
    broadcastChannel = null
  }
  return broadcastChannel
}

export function getCachedWorktreeSettings(): WorktreeSettings {
  return cachedWorktreeSettings
}

/** Subscribe to global worktree settings cache updates so toggles take effect immediately. */
export function subscribeWorktreeSettings(listener: WorktreeSettingsListener): () => void {
  ensureBroadcastChannel()
  worktreeSettingsListeners.add(listener)
  return () => {
    worktreeSettingsListeners.delete(listener)
  }
}

export function useWorktreeSettings(): WorktreeSettings {
  return useSyncExternalStore(
    subscribeWorktreeSettings,
    getCachedWorktreeSettings,
    getCachedWorktreeSettings,
  )
}

export async function loadWorktreeSettings(storage: AppStorage): Promise<WorktreeSettings> {
  if (!storage?.settings?.get) return writeCache({ ...DEFAULT_WORKTREE_SETTINGS })
  const raw = await storage.settings.get<unknown>(WORKTREE_SETTINGS_KEY)
  return writeCache(normalizeWorktreeSettings(raw))
}

export function applyWorktreeSettingsValue(value: unknown): WorktreeSettings {
  return writeCache(normalizeWorktreeSettings(value))
}

export async function saveWorktreeSettings(
  storage: AppStorage,
  settings: Partial<WorktreeSettings>,
): Promise<WorktreeSettings> {
  const normalized = normalizeWorktreeSettings(settings)
  await storage.settings.set(WORKTREE_SETTINGS_KEY, normalized)
  writeCache(normalized)
  try {
    ensureBroadcastChannel()?.postMessage(normalized)
  } catch {
    void 0
  }
  return normalized
}
