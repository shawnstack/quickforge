import { promises as fs } from 'node:fs'
import path from 'node:path'
import { dataDir, memoryDirOf } from './storage.mjs'
import {
  ARCHIVE_DIR_NAME,
  MAX_PROMPT_HIGHLIGHTS,
  NoteStoreError,
  buildNoteHighlights,
  getNoteDirRevision,
  listArchivedNoteFiles,
  listNoteFiles,
  moveNoteFile,
  normalizeNoteName,
  noteActivityAt,
  noteProjectOf,
  noteTitleOfName,
  parseRecallMeta,
  queryNoteFiles,
  readArchivedNoteFile,
  readNoteFile,
  recordNoteRecall,
  revealNoteFile,
  writeNoteFile,
} from './note-store.mjs'
import { firstString, parseFrontmatter } from './frontmatter.mjs'
import { openPathInFileManager } from './utils/platform.mjs'

export const EXPERIENCES_DIR_NAME = 'experiences'
export const EXPERIENCE_INDEX_FILE_NAME = 'index.md'
export const EXPERIENCES_DISPLAY_PATH = '~/.quickforge/memory/experiences'
export const MAX_EXPERIENCE_INDEX_LINES = 200
export const MAX_EXPERIENCE_INDEX_CHARS = 24000
export const EXPERIENCE_INDEX_HEADER = `# 经验库索引

<!-- 这个文件由程序扫描目录生成，手工修改会在下次生成时被覆盖。 -->
<!-- 一条一行，只放文件名：★ = 够格升级成技能；「（特殊）」= 只对某个项目或场景成立。 -->
`

const LEGACY_CANDIDATE_SKILL_PATTERN = /^\s*[-*]\s*(?:候选技能|candidate skill)\s*[:：]\s*(?:是|yes|true)/im

const NEGATIVE_FLAG = /^(?:false|no|off|0|否|不是)$/i
const POSITIVE_FLAG = /^(?:true|yes|on|1|是)$/i

function flagOf(...values) {
  for (const value of values) {
    if (value === true || value === false) return value
    if (typeof value !== 'string') continue
    const normalized = value.trim()
    if (NEGATIVE_FLAG.test(normalized)) return false
    if (POSITIVE_FLAG.test(normalized)) return true
  }
  return undefined
}

/**
 * The machine-readable header of one experience.
 *
 * `general` is the axis that decides whether a reader may follow the note as
 * written or has to swap parts of it out first. The default is `true` because
 * notes written before the field existed are mostly general, and because `true` is
 * the value the index does not have to print: only `（特殊）` earns characters.
 *
 * `candidateSkill` cannot be true without `general`: a skill is loaded into every
 * project, so promoting a special experience would bake one project's details into
 * everyone's defaults. `candidateSkillClaimed` is the value the file actually asks
 * for, so the writer can refuse the contradiction instead of quietly dropping half
 * of what the file says.
 */
export function experienceMetaOf(content) {
  const { metadata } = parseFrontmatter(content)
  const general = flagOf(metadata.general, metadata['通用'])
  const declared = flagOf(
    metadata.candidate_skill,
    metadata.candidateSkill,
    metadata['候选技能'],
  )
  const resolvedGeneral = general === undefined ? true : general
  const legacyCandidate = LEGACY_CANDIDATE_SKILL_PATTERN.test(String(content ?? ''))
  const candidateSkillClaimed = declared === true || legacyCandidate
  return {
    description: firstString(metadata.description, metadata.summary, metadata['描述']) || '',
    general: resolvedGeneral,
    candidateSkillClaimed,
    candidateSkill: candidateSkillClaimed && resolvedGeneral,
  }
}

export function experiencesDir(options = {}) {
  return path.join(memoryDirOf(options.dataDir || dataDir), EXPERIENCES_DIR_NAME)
}

export async function ensureExperiencesDir(options = {}) {
  const dir = experiencesDir(options)
  await fs.mkdir(path.join(dir, ARCHIVE_DIR_NAME), { recursive: true })
  return dir
}

/** Enough of a note to build one index line and to render a list in Settings. */
export function experienceEntryOf(note) {
  const meta = experienceMetaOf(note.content || '')
  return {
    name: note.name,
    title: note.heading || noteTitleOfName(note.name),
    description: meta.description || note.whenToUse || '',
    project: note.project || noteProjectOf(note.content || ''),
    general: meta.general,
    candidateSkill: meta.candidateSkill,
    chars: note.chars,
    updatedAt: note.updatedAt,
    recall: note.recall || parseRecallMeta(note.content || ''),
  }
}

export async function listExperiences(options = {}) {
  const dir = experiencesDir(options)
  const notes = await listNoteFiles(dir, { excludeNames: [EXPERIENCE_INDEX_FILE_NAME] })
  return notes.map(experienceEntryOf)
}

/** Query experiences with keyword, project, sort, pagination, and optional archive listing without index.md eating a slot. */
export async function queryExperiences(options = {}, queryOptions = {}) {
  const result = await queryNoteFiles(experiencesDir(options), {
    ...queryOptions,
    excludeNames: [EXPERIENCE_INDEX_FILE_NAME],
  })
  return {
    ...result,
    notes: result.notes.map(experienceEntryOf),
  }
}

/**
 * Render the index.
 *
 * Newest first, capped at `MAX_EXPERIENCE_INDEX_LINES`: the index is injected into
 * every system prompt, so its size is a permanent cost paid on every message of
 * every session. Only the title goes in — the note's own file name already is the
 * conclusion, and repeating its `description` under it would pay twice for the same
 * sentence. The one thing worth the extra characters is the `（特殊）` mark, because
 * it is the only signal that says "do not follow this as written".
 *
 * When the cap is hit the older entries fall off the index but stay on disk, which
 * is the intended failure mode — the index is a pointer, not a copy.
 */
export function buildExperienceIndex(entries) {
  const ordered = [...entries].sort((left, right) => (
    noteActivityAt(right) - noteActivityAt(left) || (right.updatedAt - left.updatedAt)
  ))
  const lines = ordered.slice(0, MAX_EXPERIENCE_INDEX_LINES).map((entry) => {
    const marker = entry.candidateSkill ? '★ ' : ''
    const scope = entry.general === false ? '（特殊）' : ''
    return `- ${marker}${entry.title}${scope}`
  })
  if (ordered.length > MAX_EXPERIENCE_INDEX_LINES) {
    lines.push(`- （还有 ${ordered.length - MAX_EXPERIENCE_INDEX_LINES} 条较旧的经验没进索引，需要时直接看目录）`)
  }
  const markdown = `${EXPERIENCE_INDEX_HEADER}\n${lines.join('\n')}\n`
  return markdown.length > MAX_EXPERIENCE_INDEX_CHARS
    ? `${markdown.slice(0, MAX_EXPERIENCE_INDEX_CHARS)}\n`
    : markdown
}

export async function readExperienceIndex(options = {}) {
  const dir = experiencesDir(options)
  const { notes: entries } = await queryExperiences(options, { limit: Infinity })
  const markdown = buildExperienceIndex(entries)
  const file = path.join(dir, EXPERIENCE_INDEX_FILE_NAME)
  let changed
  try {
    const current = await fs.readFile(file, 'utf8')
    changed = current !== markdown
  } catch {
    changed = true
  }
  if (changed) {
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(file, markdown, 'utf8')
  }
  return { markdown, entries, changed, file }
}

export async function countExperiences(options = {}) {
  return (await queryExperiences(options, { limit: Infinity })).total
}

/** Fast check for whether at least one experience file exists, without reading note bodies. */
export async function hasExperiences(options = {}) {
  try {
    const entries = await fs.readdir(experiencesDir(options), { withFileTypes: true })
    return entries.some((entry) => (
      entry.isFile()
      && entry.name.toLowerCase().endsWith('.md')
      && !entry.name.startsWith('.')
      && entry.name !== EXPERIENCE_INDEX_FILE_NAME
    ))
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

export async function readExperience(options = {}, name) {
  return readNoteFile(experiencesDir(options), name)
}

/** Read a retired experience from `_archive/` without recording a recall. */
export async function readArchivedExperience(options = {}, name) {
  return readArchivedNoteFile(experiencesDir(options), name)
}

/** Record one real session recall on an experience file, skipping the generated index. */
export async function recordExperienceRecall(options = {}, name, recallOptions = {}) {
  const dir = experiencesDir(options)
  if (normalizeNoteName(name, { enforceMaxLength: false }) === EXPERIENCE_INDEX_FILE_NAME) {
    return readNoteFile(dir, name)
  }
  return recordNoteRecall(dir, name, recallOptions)
}

/**
 * Reveal one experience in the system file manager.
 *
 * Same contract as the working memory note list: the client sends a name, the
 * server validates it and builds the path itself.
 */
export async function openExperience(options = {}, name) {
  return revealNoteFile(experiencesDir(options), name, options)
}

/**
 * Reveal the library folder itself.
 *
 * The folder (and its `_archive/`) is created first: "open the library" has to
 * work on a fresh install where the curator has not written anything yet.
 */
export async function openExperiencesFolder(options = {}) {
  const dir = await ensureExperiencesDir(options)
  const reveal = options.openPath || openPathInFileManager
  await reveal(dir)
  return { ok: true, path: EXPERIENCES_DISPLAY_PATH }
}

export async function writeExperience(options = {}, name, content) {
  const meta = experienceMetaOf(content)
  if (meta.candidateSkillClaimed && !meta.general) {
    throw new NoteStoreError(
      'An experience marked `candidate_skill: true` must also be `general: true`: a skill is loaded into every project, so a special one cannot become a skill. Describe the project-specific parts in the note instead.',
    )
  }
  const written = await writeNoteFile(experiencesDir(options), name, content)
  await readExperienceIndex(options).catch(() => null)
  return written
}

function isPathInsideDir(parentDir, targetPath) {
  const relative = path.relative(path.resolve(parentDir), path.resolve(targetPath))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** Resolve the SQLite experience usage repository only when it belongs to the target dataDir. */
export async function resolveExperienceUsageRepository(options = {}) {
  if (options?.usageRepository) return options.usageRepository
  if (options?.dataDir) {
    try {
      const { getSqliteDatabasePath } = await import('./sqlite/database.mjs')
      const dbPath = getSqliteDatabasePath()
      if (dbPath && !isPathInsideDir(options.dataDir, dbPath)) return null
    } catch {
      void 0
    }
  }
  try {
    const { createExperienceUsageRepository } = await import('./sqlite/experience-usage-repository.mjs')
    return createExperienceUsageRepository()
  } catch {
    return null
  }
}

function parseExperienceMoveSource(from) {
  const raw = String(from ?? '').trim()
  const archived = raw.startsWith(`${ARCHIVE_DIR_NAME}/`) || raw.startsWith(`${ARCHIVE_DIR_NAME}\\`)
  const name = archived
    ? normalizeNoteName(raw.slice(ARCHIVE_DIR_NAME.length + 1), { enforceMaxLength: false })
    : normalizeNoteName(raw, { enforceMaxLength: false })
  return { name, archived }
}

/** Rename, retire to `_archive/`, or restore an experience while keeping the index and SQLite usage aligned. */
export async function moveExperience(options = {}, from, to) {
  const source = parseExperienceMoveSource(from)
  const moved = await moveNoteFile(experiencesDir(options), from, to)
  if (moved.changed && !source.archived) {
    const repo = await resolveExperienceUsageRepository(options)
    if (repo) {
      if (moved.archived) {
        repo.deleteEntry?.(source.name)
      } else {
        repo.renameEntry?.(source.name, moved.name)
      }
    }
  }
  await readExperienceIndex(options).catch(() => null)
  return moved
}

export async function listArchivedExperiences(options = {}) {
  return listArchivedNoteFiles(experiencesDir(options))
}

/** Lightweight folder revision for turn-boundary detection of 0↔non-zero or updated experiences. */
export async function getExperiencesRevision(options = {}) {
  return getNoteDirRevision(experiencesDir(options), { excludeNames: [EXPERIENCE_INDEX_FILE_NAME] })
}

/**
 * The pointer injected into the system prompt, paired with a compact Top-N highlight list.
 *
 * The full index is not injected: only the most active titles (bounded by line and char caps)
 * appear as recall anchors so the model spots relevant lessons without paying for 200 lines.
 */
export async function readExperiencesPrompt(options = {}) {
  const { entries } = await readExperienceIndex(options)
  if (entries.length === 0) return null
  const preferred = String(options.preferredProject || '').trim()
  const ranked = preferred
    ? (await queryExperiences(options, {
        preferredProject: preferred,
        sort: 'activity',
        limit: MAX_PROMPT_HIGHLIGHTS,
      })).notes
    : [...entries]
        .sort((left, right) => noteActivityAt(right) - noteActivityAt(left) || (right.updatedAt - left.updatedAt))
        .slice(0, MAX_PROMPT_HIGHLIGHTS)
  const highlights = buildNoteHighlights(ranked, {
    format: (entry) => `${entry.candidateSkill ? '★ ' : ''}${entry.title}${entry.general === false ? '（特殊）' : ''}`,
  })
  return {
    path: experiencesDir(options),
    displayPath: EXPERIENCES_DISPLAY_PATH,
    count: entries.length,
    highlights,
  }
}
