import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_WORKING_MEMORY_PROMPT,
  DEFAULT_WORKING_MEMORY_SETTINGS,
  MAX_WORKING_MEMORY_PROMPT_CHARS,
  WORKING_MEMORY_DISPLAY_PATH,
  NOTES_SETTINGS_KEY,
  ensureWorkingMemoryDir,
  getWorkingMemoryRevision,
  migrateNotesSettingsKey,
  normalizeWorkingMemorySettings,
  readWorkingMemoryDocument,
  readWorkingMemoryPrompt,
  saveWorkingMemorySettings,
  workingMemoryDir,
} from '../../server/working-memory.mjs'

const tempDirs = []

async function createTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-working-memory-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('working memory settings', () => {
  it('is on by default and ships the plain-language note prompt', () => {
    expect(DEFAULT_WORKING_MEMORY_SETTINGS.enabled).toBe(true)
    expect(normalizeWorkingMemorySettings(undefined)).toEqual({
      enabled: true,
      prompt: DEFAULT_WORKING_MEMORY_PROMPT,
    })
    expect(DEFAULT_WORKING_MEMORY_PROMPT).toContain('plain words, short lines')
    expect(DEFAULT_WORKING_MEMORY_PROMPT).toContain('One note per topic')
    expect(DEFAULT_WORKING_MEMORY_PROMPT).toContain('The first line is the summary and also the file name')
    expect(DEFAULT_WORKING_MEMORY_PROMPT).not.toContain('Compact Conversation Summary')
    expect(DEFAULT_WORKING_MEMORY_PROMPT).not.toContain('## 下一步')
  })

  it('defaults missing switches on while respecting opt-outs and rejecting non-boolean switches', () => {
    expect(normalizeWorkingMemorySettings({ prompt: '自定义' })).toEqual({ enabled: true, prompt: '自定义' })
    expect(normalizeWorkingMemorySettings({ enabled: true }).enabled).toBe(true)
    expect(normalizeWorkingMemorySettings({ enabled: 'true' }).enabled).toBe(false)
    expect(normalizeWorkingMemorySettings({ enabled: false }).enabled).toBe(false)
    expect(normalizeWorkingMemorySettings([])).toEqual(DEFAULT_WORKING_MEMORY_SETTINGS)
  })

  it('trims and caps the editable prompt, falling back to the default when empty', () => {
    expect(normalizeWorkingMemorySettings({ enabled: true, prompt: '  写短点  ' }).prompt).toBe('写短点')
    expect(normalizeWorkingMemorySettings({ enabled: true, prompt: '   ' }).prompt).toBe(DEFAULT_WORKING_MEMORY_PROMPT)
    expect(normalizeWorkingMemorySettings({ enabled: true, prompt: 42 }).prompt).toBe(DEFAULT_WORKING_MEMORY_PROMPT)
    const long = 'A'.repeat(MAX_WORKING_MEMORY_PROMPT_CHARS + 50)
    expect(normalizeWorkingMemorySettings({ enabled: true, prompt: long }).prompt).toHaveLength(MAX_WORKING_MEMORY_PROMPT_CHARS)
  })

  it('exposes the shared settings key and display path used by the settings tab', () => {
    expect(NOTES_SETTINGS_KEY).toBe('notes-settings')
    expect(WORKING_MEMORY_DISPLAY_PATH).toBe('~/.quickforge/memory/notes')
  })

  it('moves the settings off the old key once and removes it', async () => {
    let store = { 'working-memory-settings': { enabled: true, prompt: '写短点' }, unrelated: 1 }
    const writeSettings = async (updater) => { store = updater(store) }

    expect(await migrateNotesSettingsKey({ readSettings: async () => store, writeSettings })).toBe(true)
    expect(store).toEqual({ 'notes-settings': { enabled: true, prompt: '写短点' }, unrelated: 1 })
    expect(await migrateNotesSettingsKey({ readSettings: async () => store, writeSettings })).toBe(false)
  })
})

describe('working memory prompt payload', () => {
  it('returns null while disabled', async () => {
    await expect(readWorkingMemoryPrompt({ settings: { enabled: false, prompt: 'x' } })).resolves.toBeNull()
  })

  it('returns the absolute folder plus the editable rules when enabled', async () => {
    const dataDir = await createTempDir()
    const payload = await readWorkingMemoryPrompt({
      dataDir,
      settings: { enabled: true, prompt: '一个文件一件事' },
    })

    expect(payload).toEqual({
      enabled: true,
      path: workingMemoryDir({ dataDir }),
      displayPath: WORKING_MEMORY_DISPLAY_PATH,
      prompt: '一个文件一件事',
    })
    expect(path.isAbsolute(payload.path)).toBe(true)
  })

  it('keeps the note prompt out of the settings payload', async () => {
    const document = await readWorkingMemoryDocument({ settings: { enabled: true, prompt: '自定义' } })
    expect(document).toEqual({ enabled: true, path: WORKING_MEMORY_DISPLAY_PATH })
    expect(document).not.toHaveProperty('prompt')
    expect(document).not.toHaveProperty('defaultPrompt')
  })

  it('saves the switch while preserving the engineer-only prompt override', async () => {
    const dataDir = await createTempDir()
    let written = null
    const saved = await saveWorkingMemorySettings({ enabled: true }, {
      dataDir,
      settings: { enabled: false, prompt: '自定义' },
      writeSettings: async (next) => { written = next },
    })

    expect(saved).toEqual({ enabled: true, prompt: '自定义' })
    expect(written).toEqual({ enabled: true, prompt: '自定义' })
    await expect(fs.stat(workingMemoryDir({ dataDir }))).resolves.toBeDefined()
  })

  it('changes the revision when the switch or the prompt changes', async () => {
    const dataDir = await createTempDir()
    const base = await getWorkingMemoryRevision({ dataDir, settings: { enabled: true, prompt: 'a' } })
    const same = await getWorkingMemoryRevision({ dataDir, settings: { enabled: true, prompt: 'a' } })
    const otherPrompt = await getWorkingMemoryRevision({ dataDir, settings: { enabled: true, prompt: 'b' } })
    const disabled = await getWorkingMemoryRevision({ dataDir, settings: { enabled: false, prompt: 'a' } })

    expect(base).toBe(same)
    expect(otherPrompt).not.toBe(base)
    expect(disabled).not.toBe(base)

    const { writeWorkingMemoryNote } = await import('../../server/working-memory.mjs')
    await writeWorkingMemoryNote({ dataDir }, '新笔记', '# 新笔记\n\n内容。')
    const afterNote = await getWorkingMemoryRevision({ dataDir, settings: { enabled: true, prompt: 'a' } })
    expect(afterNote).not.toBe(base)

    const withHighlights = await readWorkingMemoryPrompt({
      dataDir,
      settings: { enabled: true, prompt: 'a' },
    })
    expect(withHighlights.count).toBe(1)
    expect(withHighlights.highlights).toEqual(['新笔记'])
  })
})

describe('working memory folder', () => {
  it('creates the folder lazily under the QuickForge data directory', async () => {
    const dataDir = await createTempDir()
    const dir = await ensureWorkingMemoryDir({ dataDir })

    expect(dir).toBe(path.join(dataDir, 'memory', 'notes'))
    await expect(fs.stat(dir)).resolves.toMatchObject({ isDirectory: expect.any(Function) })
  })
})
