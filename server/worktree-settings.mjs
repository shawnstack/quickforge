import os from 'node:os'
import path from 'node:path'
import { readStore } from './storage.mjs'

export const WORKTREE_SETTINGS_KEY = 'worktree-settings'

const MAX_BRANCH_PREFIX_LENGTH = 40
const MAX_ROOT_DIR_LENGTH = 500
const MAX_BASE_BRANCH_LENGTH = 120
const MAX_COPY_IGNORED_ENTRIES = 50
const MAX_SETUP_COMMAND_LENGTH = 2000

const VALID_NEW_SESSION_MODES = new Set(['main', 'new'])
const VALID_PROJECT_MODES = new Set(['inherit', 'main', 'new'])
const VALID_MERGE_STRATEGIES = new Set(['merge', 'squash'])
const VALID_SUBAGENT_CLEANUPS = new Set(['clean-only', 'never'])

export const DEFAULT_WORKTREE_SETTINGS = Object.freeze({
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
})

export const DEFAULT_PROJECT_WORKTREE_CONFIG = Object.freeze({
  defaultMode: 'inherit',
  defaultBaseBranch: '',
  copyIgnoredFiles: [],
  setupCommand: '',
})

function hasControlCharacter(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** Normalize a Git branch prefix; falls back when empty or invalid for Git refs. */
export function normalizeBranchPrefix(value, fallback = 'qf') {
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

/** Normalize an optional custom worktrees root directory; returns empty string for default root. */
export function normalizeWorktreeRootDir(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_ROOT_DIR_LENGTH || hasControlCharacter(trimmed)) return ''
  if (trimmed === '~') return path.resolve(os.homedir())
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.resolve(path.join(os.homedir(), trimmed.slice(2)))
  }
  if (!path.isAbsolute(trimmed)) return ''
  return path.resolve(trimmed)
}

/** Normalize persisted or user-supplied global worktree settings into a complete shape. */
export function normalizeWorktreeSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_WORKTREE_SETTINGS }
  }
  const removeAfterMerge = value.removeAfterMerge !== false
  return {
    enabled: value.enabled !== false,
    defaultModeForNewSession: VALID_NEW_SESSION_MODES.has(value.defaultModeForNewSession)
      ? value.defaultModeForNewSession
      : DEFAULT_WORKTREE_SETTINGS.defaultModeForNewSession,
    allowSubagentIsolation: value.allowSubagentIsolation !== false,
    rootDir: normalizeWorktreeRootDir(value.rootDir),
    branchPrefix: normalizeBranchPrefix(value.branchPrefix, DEFAULT_WORKTREE_SETTINGS.branchPrefix),
    subagentBranchPrefix: normalizeBranchPrefix(
      value.subagentBranchPrefix,
      DEFAULT_WORKTREE_SETTINGS.subagentBranchPrefix,
    ),
    defaultMergeStrategy: VALID_MERGE_STRATEGIES.has(value.defaultMergeStrategy)
      ? value.defaultMergeStrategy
      : DEFAULT_WORKTREE_SETTINGS.defaultMergeStrategy,
    removeAfterMerge,
    deleteBranchAfterMerge: removeAfterMerge && value.deleteBranchAfterMerge !== false,
    subagentCleanup: VALID_SUBAGENT_CLEANUPS.has(value.subagentCleanup)
      ? value.subagentCleanup
      : DEFAULT_WORKTREE_SETTINGS.subagentCleanup,
  }
}

/** Normalize per-project worktree overrides stored under `project.worktree`. */
export function normalizeProjectWorktreeConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_PROJECT_WORKTREE_CONFIG, copyIgnoredFiles: [] }
  }
  const defaultMode = VALID_PROJECT_MODES.has(value.defaultMode)
    ? value.defaultMode
    : DEFAULT_PROJECT_WORKTREE_CONFIG.defaultMode
  const rawBaseBranch = typeof value.defaultBaseBranch === 'string' ? value.defaultBaseBranch.trim() : ''
  const defaultBaseBranch = rawBaseBranch && rawBaseBranch.length <= MAX_BASE_BRANCH_LENGTH && !hasControlCharacter(rawBaseBranch)
    ? rawBaseBranch
    : ''

  const copyIgnoredFiles = []
  const seen = new Set()
  if (Array.isArray(value.copyIgnoredFiles)) {
    for (const item of value.copyIgnoredFiles) {
      if (typeof item !== 'string') continue
      const trimmed = item.trim()
      if (!trimmed || hasControlCharacter(trimmed)) continue
      if (seen.has(trimmed)) continue
      seen.add(trimmed)
      copyIgnoredFiles.push(trimmed)
      if (copyIgnoredFiles.length >= MAX_COPY_IGNORED_ENTRIES) break
    }
  }

  const rawSetupCommand = typeof value.setupCommand === 'string' ? value.setupCommand.trim() : ''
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

/** Read and normalize global worktree settings from the settings store. */
export async function readWorktreeSettings(options = {}) {
  const reader = options.readStore || readStore
  try {
    const store = await reader('settings')
    return normalizeWorktreeSettings(store?.[WORKTREE_SETTINGS_KEY])
  } catch {
    return { ...DEFAULT_WORKTREE_SETTINGS }
  }
}

/** Determine whether subagents and workflow steps are allowed to request worktree isolation. */
export function isSubagentWorktreeIsolationAllowed(settings) {
  const normalized = normalizeWorktreeSettings(settings)
  return normalized.enabled === true && normalized.allowSubagentIsolation === true
}
