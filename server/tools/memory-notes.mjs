import { Type } from 'typebox'
import {
  listArchivedExperiences,
  moveExperience,
  queryExperiences,
  readArchivedExperience,
  readExperience,
  recordExperienceRecall,
  resolveExperienceUsageRepository,
  writeExperience,
} from '../experiences.mjs'
import {
  listArchivedWorkingMemoryNotes,
  moveWorkingMemoryNote,
  queryWorkingMemoryNotes,
  readArchivedWorkingMemoryNote,
  readWorkingMemoryNote,
  recordWorkingMemoryRecall,
  writeWorkingMemoryNote,
} from '../working-memory.mjs'
import {
  NOTE_SORT_MODES,
  NoteStoreError,
  formatLocalDate,
  noteTitleOfName,
  parseRecallMeta,
} from '../note-store.mjs'

export const MEMORY_NOTE_SCOPES = Object.freeze(['working', 'experience'])

const SCOPE_DESCRIPTION = 'Which folder: "working" = the notes folder (~/.quickforge/memory/notes), "experience" = the experience library (~/.quickforge/memory/experiences). Both are shared across every project.'

function scopeLabel(scope) {
  return scope === 'experience' ? 'experience library' : 'notes'
}

function normalizeScope(value) {
  const scope = String(value ?? '').trim().toLowerCase()
  if (scope === 'experience') return 'experience'
  if (scope === 'working') return 'working'
  const error = new Error(`Unknown memory scope "${value}". Use "working" or "experience".`)
  error.statusCode = 400
  throw error
}

function assertScopeAllowed(scope, options) {
  if (scope === 'working' && options?.allowWorkingMemoryScope === false) {
    const error = new Error('Working memory is disabled; only scope "experience" is available.')
    error.statusCode = 403
    throw error
  }
}

export const listMemoryNotesTool = {
  name: 'list_memory_notes',
  label: 'List memory notes',
  description: 'List or search notes in the working memory folder or the experience library. Supports optional keyword query, project filter, sort order ("activity", "recent_edit", "recent_recall", "most_recalled", "oldest"), pagination (offset/limit), and read-only archived listing.',
  parameters: Type.Object({
    scope: Type.Union([Type.Literal('working'), Type.Literal('experience')], { description: SCOPE_DESCRIPTION }),
    query: Type.Optional(Type.String({ description: 'Optional space-separated keywords matched against title, description, project tag, and body.' })),
    project: Type.Optional(Type.String({ description: 'Optional project name filter.' })),
    sort: Type.Optional(Type.Union(
      NOTE_SORT_MODES.map((mode) => Type.Literal(mode)),
      { description: 'Sort order: "activity" (default, max of edit/recall time with current project boosted), "recent_edit", "recent_recall", "most_recalled", or "oldest".' },
    )),
    offset: Type.Optional(Type.Number({ description: 'Zero-based pagination offset.' })),
    limit: Type.Optional(Type.Number({ description: 'Maximum notes to return (1-200).' })),
    archived: Type.Optional(Type.Boolean({ description: 'When true, list retired notes in _archive/ instead of active notes.' })),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const readMemoryNoteTool = {
  name: 'read_memory_note',
  label: 'Read memory note',
  description: 'Read one note in full. Use this instead of guessing a note\'s content from its file name: names are summaries, not the text. Pass archived=true to inspect a retired note in _archive/ read-only.',
  parameters: Type.Object({
    scope: Type.Union([Type.Literal('working'), Type.Literal('experience')], { description: SCOPE_DESCRIPTION }),
    name: Type.String({ description: 'Note name, with or without the .md suffix.' }),
    archived: Type.Optional(Type.Boolean({ description: 'When true, read from _archive/ without incrementing recall metadata.' })),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const writeMemoryNoteTool = {
  name: 'write_memory_note',
  label: 'Write memory note',
  description: 'Create or replace one memory note. The file name is the note\'s one-sentence summary, so pass a name that reads like the conclusion; the content must start with a "# title" line. Writing an empty body is refused — to retire a note, move it into _archive/ instead. Never fabricate, edit, or delete the system-maintained recall footer (calls/last_recalled/recent_recalls).',
  parameters: Type.Object({
    scope: Type.Union([Type.Literal('working'), Type.Literal('experience')], { description: SCOPE_DESCRIPTION }),
    name: Type.String({ description: 'File name without the .md suffix; it must be the note\'s summary in one sentence.' }),
    content: Type.String({ description: 'Full Markdown body, starting with "# <title>".' }),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const moveMemoryNoteTool = {
  name: 'move_memory_note',
  label: 'Move memory note',
  description: 'Rename a note, retire it by moving it to "_archive/<name>", or restore a retired note from "_archive/<name>". Nothing is ever deleted, so an archived note stays readable and a bad cleanup can be undone.',
  parameters: Type.Object({
    scope: Type.Union([Type.Literal('working'), Type.Literal('experience')], { description: SCOPE_DESCRIPTION }),
    from: Type.String({ description: 'Current note name, or "_archive/<name>" to restore a retired note.' }),
    to: Type.String({ description: 'New name, or "_archive/<name>" to retire it.' }),
  }, { additionalProperties: false }),
  executionMode: 'sequential',
}

export const memoryNoteTools = [
  listMemoryNotesTool,
  readMemoryNoteTool,
  writeMemoryNoteTool,
  moveMemoryNoteTool,
]

export const MEMORY_NOTE_TOOL_NAMES = Object.freeze(memoryNoteTools.map((tool) => tool.name))

function formatEntrySummary(entry) {
  const updated = entry.updatedAt ? formatLocalDate(entry.updatedAt) : 'unknown'
  const calls = entry.recall?.calls ?? 0
  const lastRecalled = entry.recall?.lastRecalled || 'never'
  const projectTag = entry.project ? `project: ${entry.project} | ` : ''
  return `${projectTag}${entry.chars} chars | updated: ${updated} | calls: ${calls} | last_recalled: ${lastRecalled}`
}

function formatEntry(entry, scope) {
  const summary = formatEntrySummary(entry)
  if (scope !== 'experience') return `- ${entry.title} (${summary})`
  const scopeMark = entry.general === false ? '（特殊：复用前要先换掉本项目专有的名字、路径或命令）' : ''
  const when = entry.description ? ` —— ${entry.description}` : ''
  return `- ${entry.title}${scopeMark}${when} (${summary})`
}

export async function toolListMemoryNotes(params = {}, options = {}) {
  const scope = normalizeScope(params.scope)
  assertScopeAllowed(scope, options)
  const noteOptions = options.dataDir ? { dataDir: options.dataDir } : {}
  const archived = params.archived === true
  const queryOptions = {
    query: params.query,
    project: params.project,
    preferredProject: !params.project && options.projectName ? options.projectName : '',
    sort: params.sort || 'activity',
    offset: params.offset,
    limit: params.limit,
    archived,
  }
  const page = scope === 'experience'
    ? await queryExperiences(noteOptions, queryOptions)
    : await queryWorkingMemoryNotes(noteOptions, queryOptions)
  const entries = page.notes
  const label = archived ? `archived ${scopeLabel(scope)}` : scopeLabel(scope)
  if (entries.length === 0) {
    const emptyMessage = params.query || params.project
      ? `No matching notes in ${label}.`
      : `The ${label} is empty.`
    return {
      content: emptyMessage,
      details: {
        type: 'memory_notes_list',
        scope,
        archived,
        count: 0,
        total: page.total,
        offset: page.offset,
        limit: page.limit,
        truncated: false,
        notes: [],
      },
    }
  }
  const header = page.truncated || page.offset > 0
    ? `Showing ${page.offset + 1}-${page.offset + entries.length} of ${page.total} notes in ${label}:`
    : `${entries.length} note${entries.length === 1 ? '' : 's'} in ${label}:`
  const footer = page.truncated
    ? `More notes exist (${page.total} total). Pass offset: ${page.offset + entries.length}, query, project, or sort ("oldest" / "most_recalled" / "recent_recall" / "recent_edit") to inspect more.`
    : (archived
        ? 'Open one with read_memory_note (archived: true) if you need to inspect a retired note.'
        : 'Open one with read_memory_note when its name looks relevant.')
  return {
    content: [
      header,
      ...entries.map((entry) => formatEntry(entry, scope)),
      '',
      footer,
    ].join('\n'),
    details: {
      type: 'memory_notes_list',
      scope,
      archived,
      count: entries.length,
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      truncated: page.truncated,
      notes: entries,
    },
  }
}

/** Read a note and, for real session reads, stamp its recall footer and experience usage counter. */
export async function toolReadMemoryNote(params = {}, options = {}) {
  const scope = normalizeScope(params.scope)
  assertScopeAllowed(scope, options)
  const name = String(params.name ?? '').trim()
  const archived = params.archived === true
  const noteOptions = options.dataDir ? { dataDir: options.dataDir } : {}
  const recordUsage = !archived && options.countUsage !== false
  const recalledAt = options.now ?? Date.now()
  let note
  if (archived) {
    note = scope === 'experience'
      ? await readArchivedExperience(noteOptions, name)
      : await readArchivedWorkingMemoryNote(noteOptions, name)
  } else if (recordUsage) {
    try {
      note = scope === 'experience'
        ? await recordExperienceRecall(noteOptions, name, { recalledAt })
        : await recordWorkingMemoryRecall(noteOptions, name, { recalledAt })
    } catch (error) {
      if (error instanceof NoteStoreError) throw error
      note = scope === 'experience'
        ? await readExperience(noteOptions, name)
        : await readWorkingMemoryNote(noteOptions, name)
    }
  } else {
    note = scope === 'experience'
      ? await readExperience(noteOptions, name)
      : await readWorkingMemoryNote(noteOptions, name)
  }
  if (scope === 'experience' && recordUsage) {
    const repo = await resolveExperienceUsageRepository(options)
    try {
      repo?.recordRead?.(note.name, recalledAt)
    } catch {
      void 0
    }
  }
  return {
    content: note.content,
    details: {
      type: 'memory_note',
      scope,
      archived,
      name: note.name,
      title: note.title,
      chars: note.content.length,
      recall: note.recall || parseRecallMeta(note.content),
    },
  }
}

export async function toolWriteMemoryNote(params = {}, options = {}) {
  const scope = normalizeScope(params.scope)
  assertScopeAllowed(scope, options)
  const noteOptions = options.dataDir ? { dataDir: options.dataDir } : {}
  const written = scope === 'experience'
    ? await writeExperience(noteOptions, params.name, params.content)
    : await writeWorkingMemoryNote(noteOptions, params.name, params.content)
  return {
    content: `Saved "${written.title}" to the ${scopeLabel(scope)}.`,
    details: { type: 'memory_note_written', scope, ...written },
  }
}

/**
 * The message a rename hands back to whoever called it.
 *
 * `titleSynced: false` means the note is in the right place but its front matter
 * `title` still carries the old name, so the next `write_memory_note` on it is
 * rejected. A bare "Renamed." would be a half-truth nothing else can correct: the
 * file name and the header disagree, and this sentence is the only sight of it the
 * model gets — the Settings page shows just the tool's parameters.
 */
export function describeMovedNote(moved, fromTitle) {
  const base = moved.archived
    ? `Retired "${fromTitle}" into _archive/.`
    : (moved.restored
        ? `Restored "${noteTitleOfName(moved.name)}" from _archive/.`
        : `Renamed to "${noteTitleOfName(moved.name)}".`)
  if (moved.titleSynced !== false) return base
  return `${base} Its front matter title still carries the old name or spans several lines, so this note cannot be written again until that header is fixed: read it, rewrite the title as a single \`title:\` line equal to "${noteTitleOfName(moved.name)}", and save it with write_memory_note.`
}

export async function toolMoveMemoryNote(params = {}, options = {}) {
  const scope = normalizeScope(params.scope)
  assertScopeAllowed(scope, options)
  const noteOptions = {
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.usageRepository ? { usageRepository: options.usageRepository } : {}),
  }
  const from = String(params.from ?? '').trim()
  const to = String(params.to ?? '').trim()
  const moved = scope === 'experience'
    ? await moveExperience(noteOptions, from, to)
    : await moveWorkingMemoryNote(noteOptions, from, to)
  const displayFrom = from.replace(/^_archive[/\\]/, '')
  return {
    content: describeMovedNote(moved, noteTitleOfName(displayFrom)),
    details: { type: 'memory_note_moved', scope, ...moved },
  }
}

export async function listArchivedMemoryNotes(scope = 'working') {
  return normalizeScope(scope) === 'experience'
    ? listArchivedExperiences()
    : listArchivedWorkingMemoryNotes()
}
