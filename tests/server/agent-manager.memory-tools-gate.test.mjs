import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-memory-tools-gate-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
})

afterEach(async () => {
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
})

const NOTE_TOOL_NAMES = ['list_memory_notes', 'read_memory_note', 'write_memory_note', 'move_memory_note']

async function buildToolNames() {
  const { createServerTools } = await import('../../server/agent-manager.mjs')
  const tools = await createServerTools(
    null,
    null,
    { globalSkillNames: [], projectSkillNames: [] },
    false,
    {},
    { includeMcpTools: false, includePluginTools: false, includeSkillTools: false },
  )
  return tools.map((tool) => tool.name)
}

describe('agent tool registration and the working-memory switch', () => {
  it('registers no note tools while working memory is disabled', async () => {
    const { saveWorkingMemorySettings } = await import('../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: false })

    const names = await buildToolNames()

    for (const toolName of NOTE_TOOL_NAMES) expect(names).not.toContain(toolName)
  })

  it('hands the main agent all note tools once working memory is enabled and passes custom note style to write_memory_note', async () => {
    const { saveWorkingMemorySettings } = await import('../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: true, prompt: 'Keep each note under 5 lines.' })

    const { createServerTools } = await import('../../server/agent-manager.mjs')
    const tools = await createServerTools(
      null,
      null,
      { globalSkillNames: [], projectSkillNames: [] },
      false,
      {},
      { includeMcpTools: false, includePluginTools: false, includeSkillTools: false },
    )
    const names = tools.map((tool) => tool.name)

    for (const toolName of NOTE_TOOL_NAMES) expect(names).toContain(toolName)
    const writeTool = tools.find((tool) => tool.name === 'write_memory_note')
    expect(writeTool.description).toContain('Keep each note under 5 lines.')
  })

  it('still mounts read-only note tools when working memory is disabled but experiences exist', async () => {
    const { saveWorkingMemorySettings } = await import('../../server/working-memory.mjs')
    const { writeExperience } = await import('../../server/experiences.mjs')
    await saveWorkingMemorySettings({ enabled: false })
    await writeExperience({}, '复用构建缓存排查', '# 复用构建缓存排查\n\n- 怎么做：清缓存\n')

    const names = await buildToolNames()

    expect(names).toContain('list_memory_notes')
    expect(names).toContain('read_memory_note')
    expect(names).not.toContain('write_memory_note')
    expect(names).not.toContain('move_memory_note')
  })
})
