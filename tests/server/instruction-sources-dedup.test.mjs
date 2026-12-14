import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-instruction-dedup-'))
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

async function registerProject(id, workspace) {
  const { writeProjectConfigData } = await import('../../server/storage.mjs')
  await writeProjectConfigData({
    activeProjectId: id,
    globalSkills: [],
    projects: [{ id, name: 'dedup-proj', path: workspace, skills: [], commandDir: '' }],
  })
}

describe('instruction file deduplication', () => {
  it('injects AGENTS.md only once even when candidates list both AGENTS.md and agents.md', async () => {
    const workspace = path.join(tmpDir, 'ws')
    await mkdir(workspace, { recursive: true })
    await writeFile(path.join(workspace, 'AGENTS.md'), '# Project Rules\n\nUNIQUE_RULE_MARKER_1234\n', 'utf8')
    await registerProject('proj-1', workspace)

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const { composeSystemPrompt } = await import('../../server/system-prompt.mjs')
    const payload = await buildInstructionsPayload('proj-1')
    const prompt = composeSystemPrompt(payload)

    const agentSources = payload.projectSources.filter((item) => item.content.includes('UNIQUE_RULE_MARKER_1234'))
    expect(agentSources).toHaveLength(1)
    expect(agentSources[0].source).toBe('AGENTS.md')
    expect(prompt.match(/UNIQUE_RULE_MARKER_1234/g)).toHaveLength(1)
  })

  it('keeps distinct instruction files while deduplicating global AGENTS.md candidates', async () => {
    const workspace = path.join(tmpDir, 'ws-multi')
    await mkdir(workspace, { recursive: true })
    await mkdir(process.env.QUICKFORGE_DATA_DIR, { recursive: true })
    await writeFile(path.join(workspace, 'CLAUDE.md'), 'CLAUDE_SPECIFIC_RULE\n', 'utf8')
    await writeFile(path.join(workspace, 'AGENTS.md'), 'AGENTS_SPECIFIC_RULE\n', 'utf8')
    await writeFile(path.join(process.env.QUICKFORGE_DATA_DIR, 'AGENTS.md'), 'GLOBAL_QF_RULE_999\n', 'utf8')
    await registerProject('proj-2', workspace)

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const payload = await buildInstructionsPayload('proj-2')

    expect(payload.projectSources.map((item) => item.source)).toEqual(['CLAUDE.md', 'AGENTS.md'])
    const globalQf = payload.globalSources.filter((item) => item.content.includes('GLOBAL_QF_RULE_999'))
    expect(globalQf).toHaveLength(1)
    expect(globalQf[0].source).toBe('~/.quickforge/AGENTS.md')
  })

  it('deduplicates hardlinked instruction files pointing to the same physical file', async () => {
    const workspace = path.join(tmpDir, 'ws-link')
    await mkdir(workspace, { recursive: true })
    const agentsPath = path.join(workspace, 'AGENTS.md')
    const claudePath = path.join(workspace, 'CLAUDE.md')
    await writeFile(agentsPath, 'SHARED_HARDLINK_RULE\n', 'utf8')
    await link(agentsPath, claudePath)

    await registerProject('proj-3', workspace)
    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const payload = await buildInstructionsPayload('proj-3')

    const matches = payload.projectSources.filter((item) => item.content.includes('SHARED_HARDLINK_RULE'))
    expect(matches).toHaveLength(1)
  })

  it('deduplicates copied instruction files that have identical trimmed content', async () => {
    const workspace = path.join(tmpDir, 'ws-copy')
    await mkdir(workspace, { recursive: true })
    await writeFile(path.join(workspace, 'CLAUDE.md'), '# Shared Rules\n\nEXACT_COPY_RULE\n', 'utf8')
    await writeFile(path.join(workspace, 'AGENTS.md'), '  # Shared Rules\n\nEXACT_COPY_RULE  \n', 'utf8')
    await registerProject('proj-4', workspace)

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const payload = await buildInstructionsPayload('proj-4')

    const matches = payload.projectSources.filter((item) => item.content.includes('EXACT_COPY_RULE'))
    expect(matches).toHaveLength(1)
  })
})
