import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { firstString, parseFrontmatter, setFrontmatterScalar } from './frontmatter.mjs'
import { openPathInFileManager } from './utils/platform.mjs'
import {
  MAX_RECENT_RECALLS,
  filterNotes,
  formatLocalDateTime,
  hasRecallMeta,
  mergeRecallMeta,
  parseLocalDateTimeMs,
  parseRecallMeta,
  sortNotes,
  stripRecallMeta,
  withRecallMeta,
} from './note-recall.mjs'

export {
  MAX_PROMPT_HIGHLIGHTS,
  MAX_PROMPT_HIGHLIGHTS_CHARS,
  MAX_RECENT_RECALLS,
  NOTE_SORT_MODES,
  buildNoteHighlights,
  formatLocalDate,
  formatLocalDateTime,
  formatRecallMeta,
  hasRecallMeta,
  noteActivityAt,
  noteMatchesProject,
  parseLocalDateTimeMs,
  parseRecallMeta,
  stripRecallMeta,
  withRecallMeta,
} from './note-recall.mjs'

export const NOTE_FILE_EXTENSION = '.md'
export const ARCHIVE_DIR_NAME = '_archive'
export const MAX_NOTE_NAME_CHARS = 100
export const MAX_NOTES_PER_SCOPE = 200

const ILLEGAL_NAME_CHARS = /[<>:"/\\|?*]/
const CONTROL_CHARS = /[\p{Cc}]/u
const noteFileLocks = new Map()

const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin'

function noteLockKey(file) {
  const resolved = path.resolve(file)
  return CASE_INSENSITIVE_FS ? resolved.toLowerCase() : resolved
}

/** Serialize mutations on the same note file so concurrent reads and writes do not drop recall metadata. */
async function withNoteFileLock(file, operation) {
  const key = noteLockKey(file)
  const previous = noteFileLocks.get(key) || Promise.resolve()
  let release
  const current = new Promise((resolve) => {
    release = resolve
  })
  const tail = previous.catch(() => {}).then(() => current)
  noteFileLocks.set(key, tail)
  await previous.catch(() => {})
  try {
    return await operation()
  } finally {
    release()
    if (noteFileLocks.get(key) === tail) noteFileLocks.delete(key)
  }
}

/** Acquire per-file locks in sorted key order so renames never deadlock or race concurrent writes. */
async function withNoteFileLocks(files, operation) {
  const keys = [...new Set(files.map(noteLockKey))].sort()
  const acquire = (index) => (index >= keys.length
    ? operation()
    : withNoteFileLock(keys[index], () => acquire(index + 1)))
  return acquire(0)
}

/** Extract optional project tag declared in note front matter. */
export function noteProjectOf(content) {
  const { metadata } = parseFrontmatter(content)
  return firstString(metadata.project, metadata['项目']) || ''
}

/** Lightweight folder fingerprint (file names + second-level mtime) so recall-footer writes do not bust prompt cache. */
export async function getNoteDirRevision(dir, { excludeNames = [] } = {}) {
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  const excluded = new Set(excludeNames)
  const items = []
  for (const entry of entries) {
    if (!entry.isFile() || !isNoteFileName(entry.name) || excluded.has(entry.name)) continue
    try {
      const stat = await fs.stat(path.join(dir, entry.name))
      items.push(`${entry.name}:${Math.trunc(stat.mtimeMs / 1000)}`)
    } catch {
      continue
    }
  }
  if (items.length === 0) return null
  items.sort()
  return createHash('sha256').update(items.join('\n')).digest('hex')
}

export class NoteStoreError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.name = 'NoteStoreError'
    this.statusCode = statusCode
  }
}

/**
 * Normalize a user/model supplied note name into a safe `*.md` file name.
 *
 * The `.md` suffix is optional on input: the model writes "构建失败先清 dist",
 * and forcing it to remember the extension produced names that differed only by
 * the suffix. Everything else is rejected rather than repaired — silently
 * rewriting a name would make the note harder to find than refusing the write.
 */
export function normalizeNoteName(value, { enforceMaxLength = true } = {}) {
  const raw = String(value ?? '').trim()
  if (!raw) throw new NoteStoreError('Note name is required.')
  if (ILLEGAL_NAME_CHARS.test(raw) || CONTROL_CHARS.test(raw)) {
    throw new NoteStoreError('Note name cannot contain any of < > : " / \\ | ? * or control characters.')
  }
  if (raw.startsWith('.')) throw new NoteStoreError('Note name cannot start with a dot.')
  if (raw.includes('..')) throw new NoteStoreError('Note name cannot contain "..".')
  const name = raw.toLowerCase().endsWith(NOTE_FILE_EXTENSION) ? raw : `${raw}${NOTE_FILE_EXTENSION}`
  if (enforceMaxLength && name.length > MAX_NOTE_NAME_CHARS + NOTE_FILE_EXTENSION.length) {
    throw new NoteStoreError(`Note name is longer than ${MAX_NOTE_NAME_CHARS} characters.`)
  }
  return name
}

/** Strip the extension for display and for matching what the user sees. */
export function noteTitleOfName(name) {
  const value = String(name ?? '')
  return value.toLowerCase().endsWith(NOTE_FILE_EXTENSION)
    ? value.slice(0, -NOTE_FILE_EXTENSION.length)
    : value
}

/** Front matter `title` of a note, or an empty string when there is none. */
export function noteFrontmatterTitleOf(content) {
  const { metadata } = parseFrontmatter(content)
  return firstString(metadata.title, metadata['标题']) || ''
}

/**
 * The display title of a note: front matter first, then the first `# heading`, then
 * the file name.
 *
 * The two spellings coexist on purpose — notes are written as plain
 * markdown with a heading, experiences carry the title in front matter — and both
 * fall back to the file name, which is the one value that always exists.
 */
export function noteHeadingOf(content, fallback = '') {
  const fromFrontmatter = noteFrontmatterTitleOf(content)
  if (fromFrontmatter) return fromFrontmatter
  for (const line of String(content ?? '').split('\n')) {
    const match = /^#\s+(.+?)\s*$/.exec(line)
    if (match) return match[1]
  }
  return fallback
}

/**
 * The one-line "when to use this" summary.
 *
 * The experience format carries it as front matter `description`; older notes used
 * a `- 何时用：` / `- When to use:` bullet. Both are read, front matter first, so a
 * library does not have to be migrated in one go. The index no longer prints this
 * line, but Settings does.
 */
export function noteWhenToUseOf(content) {
  const { metadata } = parseFrontmatter(content)
  const fromFrontmatter = firstString(metadata.description, metadata.summary, metadata['描述'])
  if (fromFrontmatter) return fromFrontmatter
  for (const line of String(content ?? '').split('\n')) {
    const match = /^\s*[-*]\s*(?:何时用|什么时候用|when to use)\s*[:：]\s*(.+?)\s*$/i.exec(line)
    if (match) return match[1]
  }
  return ''
}

function isNoteFileName(name) {
  return typeof name === 'string' && name.toLowerCase().endsWith(NOTE_FILE_EXTENSION) && !name.startsWith('.')
}

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true })
  return dir
}

/** Read and filter every note in a folder, returning total count and truncation state alongside the page. */
export async function queryNoteFiles(dir, {
  query = '',
  project = '',
  preferredProject = '',
  sort = 'activity',
  offset = 0,
  limit = MAX_NOTES_PER_SCOPE,
  excludeNames = [],
  archived = false,
} = {}) {
  const targetDir = archived ? path.join(dir, ARCHIVE_DIR_NAME) : dir
  let entries
  try {
    entries = await fs.readdir(targetDir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { notes: [], total: 0, offset: 0, limit, truncated: false }
    throw error
  }
  const excluded = new Set(excludeNames)
  const notes = []
  for (const entry of entries) {
    if (!entry.isFile() || !isNoteFileName(entry.name) || excluded.has(entry.name)) continue
    const file = path.join(targetDir, entry.name)
    try {
      const stat = await fs.stat(file)
      const content = await fs.readFile(file, 'utf8')
      const recall = parseRecallMeta(content)
      notes.push({
        name: entry.name,
        title: noteTitleOfName(entry.name),
        heading: noteHeadingOf(content, noteTitleOfName(entry.name)),
        whenToUse: noteWhenToUseOf(content),
        project: noteProjectOf(content),
        content,
        chars: content.length,
        updatedAt: stat.mtimeMs,
        recall,
        activityAt: Math.max(stat.mtimeMs, parseLocalDateTimeMs(recall.lastRecalled)),
      })
    } catch {
      continue
    }
  }

  const filtered = sortNotes(filterNotes(notes, { query, project }), { sort, preferredProject })

  const total = filtered.length
  const start = Math.max(0, Math.trunc(Number(offset) || 0))
  const resolvedLimit = limit === Infinity
    ? total
    : Math.max(1, Math.min(MAX_NOTES_PER_SCOPE, Math.trunc(Number(limit) || MAX_NOTES_PER_SCOPE)))
  const page = filtered.slice(start, start + resolvedLimit)
  return {
    notes: page,
    total,
    offset: start,
    limit: resolvedLimit,
    truncated: start + page.length < total,
  }
}

/**
 * Every note in the folder, sorted by effective activity (`max(updatedAt, lastRecalled)`).
 *
 * `_archive/` is skipped on purpose: archived notes are retired history, and
 * listing them would make the model think they are still in play.
 */
export async function listNoteFiles(dir, { limit = MAX_NOTES_PER_SCOPE, excludeNames = [], sort = 'activity' } = {}) {
  const result = await queryNoteFiles(dir, { limit, excludeNames, sort })
  return result.notes
}

/**
 * One page of note summaries: names and last-write times only, no bodies.
 *
 * `listNoteFiles` reads every file because the tool layer rebuilds its index from
 * the content. The Settings page only renders titles, so paging here skips the
 * reads on purpose: a 200-note folder costs one `stat` per file per page.
 */
export async function listNotePage(dir, { offset = 0, limit = 20 } = {}) {
  const start = Math.max(0, Math.trunc(Number(offset) || 0))
  const size = Math.max(0, Math.trunc(Number(limit) || 0))
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { notes: [], total: 0 }
    throw error
  }
  const notes = []
  for (const entry of entries) {
    if (!entry.isFile() || !isNoteFileName(entry.name)) continue
    try {
      const stat = await fs.stat(path.join(dir, entry.name))
      notes.push({
        name: entry.name,
        title: noteTitleOfName(entry.name),
        updatedAt: stat.mtimeMs,
      })
    } catch {
      // Same rule as listNoteFiles: a note that vanished mid-scan is simply not listed.
    }
  }
  notes.sort((left, right) => right.updatedAt - left.updatedAt)
  return { notes: notes.slice(start, start + size), total: notes.length }
}

export async function readNoteFile(dir, name) {
  const fileName = normalizeNoteName(name, { enforceMaxLength: false })
  try {
    const content = await fs.readFile(path.join(dir, fileName), 'utf8')
    return {
      name: fileName,
      title: noteTitleOfName(fileName),
      content,
      recall: parseRecallMeta(content),
    }
  } catch (error) {
    if (error?.code === 'ENOENT') throw new NoteStoreError(`Note "${noteTitleOfName(fileName)}" does not exist.`, 404)
    throw error
  }
}

/** Read one archived note from `_archive/` without stamping recall metadata. */
export async function readArchivedNoteFile(dir, name) {
  return readNoteFile(path.join(dir, ARCHIVE_DIR_NAME), name)
}

/**
 * Record one recall timestamp at the end of a note without moving its `mtime`,
 * so read frequency stays visible while last-edited time still reflects content edits.
 */
export async function recordNoteRecall(dir, name, { recalledAt = Date.now() } = {}) {
  const fileName = normalizeNoteName(name, { enforceMaxLength: false })
  const file = path.join(dir, fileName)
  return withNoteFileLock(file, async () => {
    let stat
    let content
    try {
      stat = await fs.stat(file)
      content = await fs.readFile(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') throw new NoteStoreError(`Note "${noteTitleOfName(fileName)}" does not exist.`, 404)
      throw error
    }

    const timestamp = formatLocalDateTime(recalledAt) || formatLocalDateTime(Date.now())
    const current = parseRecallMeta(content)
    const nextRecall = {
      calls: current.calls + 1,
      lastRecalled: timestamp,
      recentRecalls: [...current.recentRecalls, timestamp].slice(-MAX_RECENT_RECALLS),
    }
    const updatedBody = withRecallMeta(content, nextRecall)
    const updatedContent = `${updatedBody}\n`
    await replaceNoteFileContent(file, updatedContent)
    await fs.utimes(file, stat.atime, stat.mtime).catch(() => {})
    return {
      name: fileName,
      title: noteTitleOfName(fileName),
      content: updatedContent,
      recall: nextRecall,
    }
  })
}

/**
 * Reveal one note in the system file manager.
 *
 * Shared by both folders: "open" means the same thing in Settings whether the row
 * is a working note or an experience. The name goes through the same validation as
 * a write and the path is built from the folder here, never accepted from the
 * caller, so this cannot be used to open arbitrary files.
 */
export async function revealNoteFile(dir, name, options = {}) {
  const fileName = normalizeNoteName(name, { enforceMaxLength: false })
  const file = path.join(dir, fileName)
  try {
    await fs.access(file)
  } catch {
    throw new NoteStoreError(`Note "${noteTitleOfName(fileName)}" does not exist.`, 404)
  }
  const reveal = options.openPath || openPathInFileManager
  await reveal(file)
  return { ok: true, name: fileName }
}

/**
 * Write a note, creating or replacing it.
 *
 * Empty content is rejected: "delete by writing nothing" is the one destructive
 * operation this layer refuses to offer, because a truncated model reply would
 * otherwise silently erase a note.
 *
 * There is deliberately no length cap: a note's body is never injected into a
 * prompt, so its length only costs the one read that opens it.
 */
export async function writeNoteFile(dir, name, content) {
  const fileName = normalizeNoteName(name)
  const text = String(content ?? '').replace(/\r\n/g, '\n').trim()
  const bodyWithoutRecall = stripRecallMeta(text).trim()
  if (!bodyWithoutRecall) throw new NoteStoreError('Note content is required; writing an empty note would erase it.')
  if (!/^#\s+\S+/m.test(bodyWithoutRecall) && !noteFrontmatterTitleOf(bodyWithoutRecall)) {
    throw new NoteStoreError(
      'Note content must carry a title: a "# title" line or a front matter `title:`. The title is the file name in one sentence.',
    )
  }
  const declaredTitle = noteFrontmatterTitleOf(bodyWithoutRecall)
  if (declaredTitle && declaredTitle !== noteTitleOfName(fileName)) {
    throw new NoteStoreError(
      `Front matter title "${declaredTitle}" must equal the note name "${noteTitleOfName(fileName)}"; use move_memory_note to rename instead.`,
    )
  }
  await ensureDir(dir)
  const file = path.join(dir, fileName)
  return withNoteFileLock(file, async () => {
    let finalText = text
    try {
      const existing = await fs.readFile(file, 'utf8')
      const existingRecall = parseRecallMeta(existing)
      const incomingRecall = hasRecallMeta(text) ? parseRecallMeta(text) : null
      const merged = mergeRecallMeta(existingRecall, incomingRecall)
      if (merged) finalText = withRecallMeta(text, merged)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await replaceNoteFileContent(file, finalText)
    return {
      name: fileName,
      title: noteTitleOfName(fileName),
      heading: noteHeadingOf(finalText, noteTitleOfName(fileName)),
      chars: finalText.length,
    }
  })
}

/**
 * What a note's content should become after being renamed.
 *
 * Three outcomes, because two of them used to look identical from the outside:
 * `skip` = nothing to rewrite (no front matter title, or it already matches);
 * `unsafe` = the title needs to change but `setFrontmatterScalar` refused to touch
 * it (a block scalar keeps its value on the following lines, so editing the key
 * line would leave the old title behind); `ok` = the rewritten content.
 *
 * The file name is the one title that always exists; the front matter `title` is its
 * copy, which is why `writeNoteFile` refuses a mismatch. Moving the file alone would
 * leave the copy behind, and the note would be unwritable from then on — and renaming
 * is normally the first half of "rename it, then update it".
 */
async function retitledNoteContent(file, toName) {
  const targetTitle = noteTitleOfName(toName)
  let content
  try {
    content = await fs.readFile(file, 'utf8')
  } catch {
    return { status: 'skip' }
  }
  const declaredTitle = noteFrontmatterTitleOf(content)
  if (!declaredTitle || declaredTitle === targetTitle) return { status: 'skip' }
  const updated = setFrontmatterScalar(content, ['title', '标题'], targetTitle)
  if (updated === null) return { status: 'unsafe' }
  return { status: 'ok', content: updated }
}

/** Atomically replace an existing note's content, preserving its trailing newline. */
async function replaceNoteFileContent(file, text) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporary, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Rename a note, or retire it by moving it into `_archive/`.
 *
 * This is the only way a note can leave the folder, and it never destroys text:
 * the worst case is a file sitting in `_archive/`, which is still readable.
 *
 * `titleSynced` reports whether the front matter `title` had to be rewritten to
 * follow the file name: `null` = nothing to do, `false` = the rename happened but
 * the copy could not be updated (a block scalar title, or a failed write), so the
 * note is left exactly as it was before this fix — callers have to surface it,
 * because the note cannot be written again until that header is fixed.
 */
function parseMoveSpec(value, label, { enforceMaxLength = true } = {}) {
  const raw = String(value ?? '').trim()
  if (!raw) throw new NoteStoreError(`${label} is required.`)
  const archived = raw.startsWith(`${ARCHIVE_DIR_NAME}/`) || raw.startsWith(`${ARCHIVE_DIR_NAME}\\`)
  const name = normalizeNoteName(archived ? raw.slice(ARCHIVE_DIR_NAME.length + 1) : raw, { enforceMaxLength })
  return { name, archived }
}

export async function moveNoteFile(dir, from, to) {
  const source = parseMoveSpec(from, 'Source name', { enforceMaxLength: false })
  const rawTarget = parseMoveSpec(to, 'Destination name', { enforceMaxLength: false })
  const target = rawTarget.archived && rawTarget.name === source.name ? rawTarget : parseMoveSpec(to, 'Destination name')
  if (source.name === target.name && source.archived === target.archived) {
    return { changed: false, name: source.name, archived: target.archived, restored: false, titleSynced: null }
  }

  const sourceDir = source.archived ? path.join(dir, ARCHIVE_DIR_NAME) : dir
  const targetDir = target.archived ? path.join(dir, ARCHIVE_DIR_NAME) : dir
  const sourceFile = path.join(sourceDir, source.name)
  const targetFile = path.join(targetDir, target.name)
  const caseOnlyRename = sourceDir === targetDir && source.name.toLowerCase() === target.name.toLowerCase()
  const restored = source.archived && !target.archived

  return withNoteFileLocks([sourceFile, targetFile], async () => {
    try {
      await fs.access(sourceFile)
    } catch {
      throw new NoteStoreError(`Note "${noteTitleOfName(source.name)}" does not exist.`, 404)
    }
    await ensureDir(targetDir)
    if (!caseOnlyRename) {
      try {
        await fs.access(targetFile)
        throw new NoteStoreError(`Target note "${noteTitleOfName(target.name)}" already exists; merge by writing the merged note instead.`)
      } catch (error) {
        if (error instanceof NoteStoreError) throw error
        if (error?.code !== 'ENOENT') throw error
      }
    }
    const retitled = await retitledNoteContent(sourceFile, target.name)
    await fs.rename(sourceFile, targetFile)
    if (retitled.status === 'skip') {
      return { changed: true, name: target.name, archived: target.archived, restored, titleSynced: null }
    }
    if (retitled.status === 'unsafe') {
      return { changed: true, name: target.name, archived: target.archived, restored, titleSynced: false }
    }
    const titleSynced = await replaceNoteFileContent(targetFile, retitled.content).then(() => true).catch(() => false)
    return { changed: true, name: target.name, archived: target.archived, restored, titleSynced }
  })
}

/** Archived notes, newest first. Used by the settings page to show what was retired. */
export async function listArchivedNoteFiles(dir, { limit = 50 } = {}) {
  return listNoteFiles(path.join(dir, ARCHIVE_DIR_NAME), { limit })
}

/** Copy a whole folder into a snapshot directory; used before a Dreaming run. */
export async function copyNoteDir(source, target) {
  try {
    await fs.access(source)
  } catch {
    return { copied: 0, skipped: true }
  }
  await fs.mkdir(target, { recursive: true })
  let copied = 0
  const walk = async (from, to) => {
    const entries = await fs.readdir(from, { withFileTypes: true })
    for (const entry of entries) {
      const sourcePath = path.join(from, entry.name)
      const targetPath = path.join(to, entry.name)
      if (entry.isDirectory()) {
        await fs.mkdir(targetPath, { recursive: true })
        await walk(sourcePath, targetPath)
        continue
      }
      if (!entry.isFile()) continue
      await fs.copyFile(sourcePath, targetPath)
      copied += 1
    }
  }
  await walk(source, target)
  return { copied, skipped: false }
}

/**
 * The scratch path a restore builds in and parks the old folder under.
 *
 * Same shape as the note writes above (`<path>.<pid>.<uuid>.<suffix>`): a random
 * suffix can never collide with a real folder, and a leftover one is recognisably
 * ours. Both live next to the target, on the same volume, because the swap is two
 * `rename` calls and a rename across volumes is a copy.
 */
function restoreScratchPath(target, suffix) {
  return `${target}.${process.pid}.${randomUUID()}.${suffix}`
}

/**
 * A restore failure that carries what happened to the folder on disk.
 *
 * The message is deliberately free of paths and of the underlying `fs` text: it can
 * reach an HTTP response, and a Node `fs` error message contains the absolute path
 * of the file it was working on. The cause is attached instead, so whoever logs the
 * failure still gets the original error and its stack.
 *
 * `targetPreserved` is the fact the caller needs: `true` = the target folder is
 * still exactly what it was before this call, so retrying cannot lose anything.
 */
function restoreFailed(step, cause, targetPreserved) {
  const error = new NoteStoreError(`Restoring memory from the snapshot failed: ${step}.`, 500)
  error.cause = cause
  error.targetPreserved = targetPreserved
  return error
}

/**
 * Restore a folder from a snapshot, replacing whatever is there now.
 *
 * Built next to the target and swapped in with two renames, rather than the older
 * `rm` then copy in place: that order deleted the memory folder first, so one busy
 * file halfway through the copy left the user with a fraction of their notes, the
 * originals gone, and the rest of the snapshot never arriving. Now a failure while
 * copying cannot touch the target at all, and a failure while swapping puts the old
 * folder back before the error escapes.
 */
export async function replaceNoteDirFromSnapshot(snapshot, target) {
  try {
    await fs.access(snapshot)
  } catch {
    throw new NoteStoreError('Snapshot for this run is no longer on disk.', 409)
  }
  const staging = restoreScratchPath(target, 'staging')
  const previous = restoreScratchPath(target, 'previous')

  let copied
  try {
    const result = await copyNoteDir(snapshot, staging)
    if (result.skipped) throw new NoteStoreError('Snapshot for this run is no longer on disk.', 409)
    copied = result.copied
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    if (error instanceof NoteStoreError) throw error
    throw restoreFailed('the snapshot could not be copied', error, true)
  }

  let parked = false
  try {
    await fs.rename(target, previous)
    parked = true
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
      throw restoreFailed('the current folder could not be moved aside', error, true)
    }
  }

  try {
    await fs.rename(staging, target)
  } catch (error) {
    const preserved = parked
      ? await fs.rename(previous, target).then(() => true, () => false)
      : true
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    throw restoreFailed('the restored folder could not be put in place', error, preserved)
  }

  if (parked) await fs.rm(previous, { recursive: true, force: true }).catch(() => {})
  return { copied, skipped: false }
}
