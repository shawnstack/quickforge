import { createHash, randomUUID } from 'node:crypto'
import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { dataDir, memoryDirOf, readStore } from './storage.mjs'
import { countExperiences } from './experiences.mjs'

export const GLOBAL_MEMORY_SETTINGS_KEY = 'memory-settings'
export const GLOBAL_MEMORY_FILE_NAME = 'MEMORY.md'
export const GLOBAL_MEMORY_DISPLAY_PATH = '~/.quickforge/memory/MEMORY.md'
const WORKSPACE_MEMORY_DISPLAY_PATH = 'bot workspace MEMORY.md'
export const DEFAULT_GLOBAL_MEMORY_SETTINGS = { enabled: true }

const MAX_MEMORY_FILE_BYTES = 16 * 1024

let memoryWriteQueue = Promise.resolve()

export function normalizeGlobalMemorySettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_GLOBAL_MEMORY_SETTINGS }
  return { enabled: value.enabled !== false }
}

export async function readGlobalMemorySettings() {
  const settings = await readStore('settings')
  return normalizeGlobalMemorySettings(settings?.[GLOBAL_MEMORY_SETTINGS_KEY])
}

export async function isGlobalMemoryEnabled() {
  return (await readGlobalMemorySettings()).enabled
}

export function globalMemoryFilePath(baseDir = dataDir) {
  return path.join(memoryDirOf(baseDir), GLOBAL_MEMORY_FILE_NAME)
}

function requestError(message, statusCode = 400) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

export function containsSensitiveMemory(value) {
  const text = String(value || '')
  const patterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
    /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/,
    /\bauthorization\s*:\s*bearer\s+\S+/i,
    /\bcookie\s*:\s*\S+/i,
    /\b(?:api[ _-]?key|access[ _-]?token|refresh[ _-]?token|password|passwd|secret)\s*(?:is|是|为|:|=)\s*\S{8,}/i,
    /(?:^|\n)\s*[A-Z][A-Z0-9_]{2,}\s*=\s*[^\s]{8,}(?:\n|$)/,
  ]
  return patterns.some((pattern) => pattern.test(text))
}

function validateGlobalMemoryMarkdown(markdown) {
  if (typeof markdown !== 'string') throw requestError('Memory Markdown is required.')
  if (Buffer.byteLength(markdown, 'utf8') > MAX_MEMORY_FILE_BYTES) throw requestError('Global memory exceeds the size limit.')
  if (containsSensitiveMemory(markdown)) throw requestError('Sensitive credentials or secrets cannot be stored in global memory.')
  return markdown
}

export async function getGlobalMemoryRevision(options = {}) {
  const file = globalMemoryFilePath(options.dataDir)
  try {
    const content = await fs.readFile(file)
    return createHash('sha256').update(content).digest('hex')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

export async function workspaceMemoryFileExists(file) {
  try {
    const directory = await fs.lstat(path.dirname(file))
    if (!directory.isDirectory()) throw requestError('Bot memory requires a regular workspace directory.')
    const entry = await fs.lstat(file)
    if (!entry.isFile()) throw requestError('Bot memory requires a regular file.')
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

export async function readWorkspaceMemoryFile(file) {
  if (!await workspaceMemoryFileExists(file)) return { content: '', revision: null }
  try {
    const bytes = await fs.readFile(file, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) })
    return { content: bytes.toString('utf8'), revision: createHash('sha256').update(bytes).digest('hex') }
  } catch (error) {
    if (error?.code === 'ENOENT') return { content: '', revision: null }
    throw error
  }
}

/** Content revision of one bot workspace's `MEMORY.md` for turn-boundary prompt refresh. */
export async function getWorkspaceMemoryRevision(workspaceRoot) {
  if (typeof workspaceRoot !== 'string' || !workspaceRoot.trim()) return null
  return (await readWorkspaceMemoryFile(path.join(workspaceRoot, GLOBAL_MEMORY_FILE_NAME))).revision
}

export async function readGlobalMemory(options = {}) {
  const file = globalMemoryFilePath(options.dataDir)
  try {
    const markdown = await fs.readFile(file, 'utf8')
    return { file, markdown }
  } catch (error) {
    if (error?.code === 'ENOENT') return { file, markdown: '' }
    throw error
  }
}

export async function readGlobalMemoryDocument(options = {}) {
  const memory = await readGlobalMemory(options)
  const count = await countExperiences(options).catch(() => 0)
  return {
    enabled: options.enabled === undefined ? await isGlobalMemoryEnabled() : options.enabled,
    markdown: memory.markdown,
    path: GLOBAL_MEMORY_DISPLAY_PATH,
    count,
  }
}

async function checkWorkspaceMemoryRevision(file, expectedRevision) {
  if (expectedRevision === undefined) {
    await workspaceMemoryFileExists(file)
    return
  }
  if ((await readWorkspaceMemoryFile(file)).revision !== expectedRevision) {
    const error = requestError('Bot memory changed. Reload it before saving.', 409)
    error.errorCode = 'BOT_MEMORY_CONFLICT'
    throw error
  }
}

async function writeMarkdownAtomically(file, markdown, workspaceOptions) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  if (workspaceOptions) await workspaceMemoryFileExists(file)
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  const handle = await fs.open(temporary, 'wx')
  try {
    try {
      await handle.writeFile(markdown, 'utf8')
    } finally {
      await handle.close()
    }
    if (workspaceOptions) {
      await checkWorkspaceMemoryRevision(file, workspaceOptions.expectedRevision)
      workspaceOptions.beforeCommit?.()
    }
    await fs.rename(temporary, file)
    return file
  } catch (error) {
    await fs.unlink(temporary).catch(() => {})
    throw error
  }
}

export function writeWorkspaceMemoryFile(file, markdown, { expectedRevision, beforeCommit } = {}) {
  return withMemoryWriteLock(() => writeMarkdownAtomically(file, markdown, { expectedRevision, beforeCommit }))
}

function withMemoryWriteLock(operation) {
  const result = memoryWriteQueue.then(operation, operation)
  memoryWriteQueue = result.catch(() => undefined)
  return result
}

async function assertMemoryEnabled(options) {
  const enabled = options.enabled === undefined ? await isGlobalMemoryEnabled() : options.enabled
  if (!enabled) throw requestError('Global memory is disabled in Settings.', 403)
}

export async function saveGlobalMemoryDocument(markdown, options = {}) {
  await assertMemoryEnabled(options)
  const validated = validateGlobalMemoryMarkdown(markdown)
  return withMemoryWriteLock(async () => {
    const file = await writeMarkdownAtomically(globalMemoryFilePath(options.dataDir), validated)
    return {
      enabled: true,
      markdown: validated,
      path: GLOBAL_MEMORY_DISPLAY_PATH,
      file,
      chars: validated.length,
    }
  })
}

export async function readGlobalMemoryPrompt(options = {}) {
  if (options.enabled === false) return null
  if (options.enabled === undefined && !(await isGlobalMemoryEnabled())) return null
  const memory = await readGlobalMemory(options)
  return {
    source: GLOBAL_MEMORY_DISPLAY_PATH,
    content: memory.markdown.trim() || null,
    enabled: true,
  }
}

function writeResult(content, saved, target) {
  return {
    content,
    details: {
      action: 'write',
      status: 'saved',
      target,
      markdown: saved.markdown,
      chars: saved.chars,
      path: saved.path,
    },
  }
}

// Write-only: the document is already injected into the system prompt, so there is
// no read action to expose.
export async function writeGlobalMemory(params = {}, options = {}) {
  await assertMemoryEnabled(options)
  const saved = await saveGlobalMemoryDocument(params.markdown, options)
  return writeResult('Global user memory saved.', saved, 'global')
}

// The same document, for the memory file that belongs to one bot's workspace
// (`<workspaceRoot>/MEMORY.md`) — that is the file a bot session has injected into
// its own prompt, so it is the file the tool has to replace. Same validation and
// same write queue as the global file; only the target differs. The caller decides
// *which* file from the session context, and there is deliberately no fallback
// here: a fallback would turn "bot overwrites the user's memory" into a bug with a
// different trigger.
export async function writeWorkspaceMemory(params = {}, workspaceRoot, options = {}) {
  if (typeof workspaceRoot !== 'string' || !workspaceRoot.trim()) {
    throw requestError('Memory workspace root is required.')
  }
  if (options.enabled === false) {
    throw requestError('Bot workspace memory is disabled.', 403)
  }
  const validated = validateGlobalMemoryMarkdown(params.markdown)
  await writeWorkspaceMemoryFile(path.join(workspaceRoot, GLOBAL_MEMORY_FILE_NAME), validated, options)
  return writeResult('Bot workspace memory saved.', {
    markdown: validated,
    chars: validated.length,
    path: WORKSPACE_MEMORY_DISPLAY_PATH,
  }, 'workspace')
}
