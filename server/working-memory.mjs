import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { atomicUpdate, dataDir, memoryDirOf, readStore } from './storage.mjs'
import {
  ARCHIVE_DIR_NAME,
  MAX_PROMPT_HIGHLIGHTS,
  buildNoteHighlights,
  copyNoteDir,
  getNoteDirRevision,
  listArchivedNoteFiles,
  listNoteFiles,
  listNotePage,
  moveNoteFile,
  queryNoteFiles,
  readArchivedNoteFile,
  readNoteFile,
  recordNoteRecall,
  revealNoteFile,
  writeNoteFile,
} from './note-store.mjs'
import { openPathInFileManager } from './utils/platform.mjs'

export const NOTES_SETTINGS_KEY = 'notes-settings'
export const WORKING_MEMORY_DIR_NAME = 'notes'
export const WORKING_MEMORY_DISPLAY_PATH = '~/.quickforge/memory/notes'
export const MAX_WORKING_MEMORY_PROMPT_CHARS = 4000

export const DEFAULT_WORKING_MEMORY_PROMPT = `Write it the way you would explain it to a colleague later: plain words, short lines, no jargon.

One note per topic, not one big catch-all. The first line is the summary and also the file name, so rename the file when that summary changes. Keep notes current — rewrite what is out of date, and fold notes that say the same thing into one instead of piling new ones on top.`

export const DEFAULT_WORKING_MEMORY_SETTINGS = {
  enabled: true,
  prompt: DEFAULT_WORKING_MEMORY_PROMPT,
}

function normalizePrompt(value) {
  if (typeof value !== 'string') return DEFAULT_WORKING_MEMORY_PROMPT
  const trimmed = value.trim()
  if (!trimmed) return DEFAULT_WORKING_MEMORY_PROMPT
  return trimmed.slice(0, MAX_WORKING_MEMORY_PROMPT_CHARS)
}

export function normalizeWorkingMemorySettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_WORKING_MEMORY_SETTINGS }
  }
  return {
    enabled: value.enabled === undefined ? DEFAULT_WORKING_MEMORY_SETTINGS.enabled : value.enabled === true,
    prompt: normalizePrompt(value.prompt),
  }
}

/**
 * Move the notes settings off the old storage key once, then drop that key.
 *
 * No read-side fallback: one key is the current design, and leaving the old one
 * readable is how two spellings survive for years.
 */
export async function migrateNotesSettingsKey({
  readSettings = () => readStore('settings'),
  writeSettings = (updater) => atomicUpdate('settings', updater),
} = {}) {
  const settings = await readSettings()
  const previous = settings?.['working-memory-settings']
  if (previous === undefined) return false
  await writeSettings((data) => {
    const next = { ...data, [NOTES_SETTINGS_KEY]: previous }
    delete next['working-memory-settings']
    return next
  })
  return true
}

export async function readWorkingMemorySettings() {
  const settings = await readStore('settings')
  return normalizeWorkingMemorySettings(settings?.[NOTES_SETTINGS_KEY])
}

export async function isWorkingMemoryEnabled() {
  return (await readWorkingMemorySettings()).enabled
}

export function workingMemoryDir(options = {}) {
  return path.join(memoryDirOf(options.dataDir || dataDir), WORKING_MEMORY_DIR_NAME)
}

export async function ensureWorkingMemoryDir(options = {}) {
  const dir = workingMemoryDir(options)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

export async function saveWorkingMemorySettings(patch = {}, options = {}) {
  const current = options.settings || await readWorkingMemorySettings()
  const next = normalizeWorkingMemorySettings({
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled === true,
    prompt: patch.prompt === undefined ? current.prompt : patch.prompt,
  })
  if (typeof options.writeSettings === 'function') {
    await options.writeSettings(next)
  } else {
    await atomicUpdate('settings', (data) => ({ ...data, [NOTES_SETTINGS_KEY]: next }))
  }
  if (next.enabled) await ensureWorkingMemoryDir(options)
  return next
}

export async function getWorkingMemoryRevision(options = {}) {
  const settings = options.settings || await readWorkingMemorySettings()
  const dirRevision = settings.enabled
    ? await getNoteDirRevision(workingMemoryDir(options)).catch(() => null)
    : null
  return createHash('sha256')
    .update(`${settings.enabled ? 1 : 0}\n${settings.prompt}\n${dirRevision || ''}`)
    .digest('hex')
}

export async function readWorkingMemoryPrompt(options = {}) {
  const settings = options.settings || await readWorkingMemorySettings()
  if (!settings.enabled) return null
  const page = await queryNoteFiles(workingMemoryDir(options), {
    preferredProject: options.preferredProject || '',
    sort: 'activity',
    limit: MAX_PROMPT_HIGHLIGHTS,
  }).catch(() => ({ notes: [], total: 0 }))
  const highlights = buildNoteHighlights(page.notes, {
    format: (note) => (note.project ? `[${note.project}] ${note.title}` : note.title),
  })
  return {
    enabled: true,
    path: workingMemoryDir(options),
    displayPath: WORKING_MEMORY_DISPLAY_PATH,
    prompt: settings.prompt,
    ...(highlights.length > 0 ? { count: page.total, highlights } : {}),
  }
}

// Settings-page payload: deliberately excludes the note-writing prompt so the
// internal contract never leaks into the UI.
export async function readWorkingMemoryDocument(options = {}) {
  const settings = options.settings || await readWorkingMemorySettings()
  return {
    enabled: settings.enabled,
    path: WORKING_MEMORY_DISPLAY_PATH,
  }
}

/**
 * Note operations.
 *
 * These are thin wrappers so the tool layer never has to know where the folder
 * is. Validation (name, size, "no empty writes") lives in `note-store.mjs` and is
 * shared with the experience library on purpose: both folders obey the same rules.
 */
export async function listWorkingMemoryNotes(options = {}) {
  return listNoteFiles(workingMemoryDir(options))
}

/** Query working-memory notes with keyword, project, sort, pagination, and optional archive listing. */
export async function queryWorkingMemoryNotes(options = {}, queryOptions = {}) {
  return queryNoteFiles(workingMemoryDir(options), queryOptions)
}

/**
 * Read-only listing for the Settings page: newest-first, one page at a time.
 *
 * Unlike the tool-facing list above this never exposes note bodies, so the page
 * cannot accidentally become a place to edit notes.
 */
export async function listWorkingMemoryNotePage(options = {}, { offset = 0, limit = 20 } = {}) {
  return listNotePage(workingMemoryDir(options), { offset, limit })
}

/**
 * Reveal one note in the system file manager.
 *
 * The name/path rules live in `note-store.mjs` and are shared with the experience
 * library, so both folders answer "open" the same way.
 */
export async function openWorkingMemoryNote(options = {}, name) {
  return revealNoteFile(workingMemoryDir(options), name, options)
}

/**
 * Reveal the notes folder itself.
 *
 * Created first, for the same reason as the experience library: "open the folder"
 * has to work before the first note exists.
 */
export async function openWorkingMemoryFolder(options = {}) {
  const dir = await ensureWorkingMemoryDir(options)
  const reveal = options.openPath || openPathInFileManager
  await reveal(dir)
  return { ok: true, path: WORKING_MEMORY_DISPLAY_PATH }
}

export async function readWorkingMemoryNote(options = {}, name) {
  return readNoteFile(workingMemoryDir(options), name)
}

/** Read a retired working-memory note from `_archive/` without recording a recall. */
export async function readArchivedWorkingMemoryNote(options = {}, name) {
  return readArchivedNoteFile(workingMemoryDir(options), name)
}

/** Record one real session recall on a working-memory note while preserving its content mtime. */
export async function recordWorkingMemoryRecall(options = {}, name, recallOptions = {}) {
  return recordNoteRecall(workingMemoryDir(options), name, recallOptions)
}

export async function writeWorkingMemoryNote(options = {}, name, content) {
  return writeNoteFile(workingMemoryDir(options), name, content)
}

export async function moveWorkingMemoryNote(options = {}, from, to) {
  return moveNoteFile(workingMemoryDir(options), from, to)
}

export async function listArchivedWorkingMemoryNotes(options = {}) {
  return listArchivedNoteFiles(workingMemoryDir(options))
}

export async function snapshotWorkingMemory(options = {}, target) {
  return copyNoteDir(workingMemoryDir(options), target)
}

export { ARCHIVE_DIR_NAME }
