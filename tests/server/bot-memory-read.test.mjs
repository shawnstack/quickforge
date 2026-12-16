import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-bot-memory-read-'))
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

async function registerProjects(projects) {
  const { writeProjectConfigData } = await import('../../server/storage.mjs')
  await writeProjectConfigData({ activeProjectId: null, globalSkills: [], projects })
}

async function seedGlobalMemory(markdown) {
  const { globalMemoryFilePath } = await import('../../server/global-memory.mjs')
  const file = globalMemoryFilePath()
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, markdown, 'utf8')
}

function botProject(id, workspace) {
  return { id, name: 'bot', path: workspace, skills: [], commandDir: '', kind: 'bot' }
}

describe('bot memory is readable by the session that owns it', () => {
  it('injects the bot own MEMORY.md into its system prompt', async () => {
    const workspace = path.join(tmpDir, 'bot-ws')
    await mkdir(workspace, { recursive: true })
    await writeFile(path.join(workspace, 'MEMORY.md'), '# 我的记忆\n\n独特串-BOT-ONLY-7f3a\n', 'utf8')
    await registerProjects([botProject('bot-p', workspace)])

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const payload = await buildInstructionsPayload('bot-p')

    expect(payload.globalMemory).toMatchObject({ enabled: true })
    expect(payload.globalMemory.content).toContain('BOT-ONLY-7f3a')

    const { composeSystemPrompt } = await import('../../server/system-prompt.mjs')
    const prompt = composeSystemPrompt(payload)
    expect(prompt).toContain('<bot_memory_policy>')
    expect(prompt).toContain('<bot_memory')
    expect(prompt).toContain('BOT-ONLY-7f3a')
    expect(prompt).not.toContain('<memory_policy>')
    expect(prompt).not.toContain('<global_user_memory')
  })

  it('never borrows the user global memory for a bot that has no memory file yet', async () => {
    const workspace = path.join(tmpDir, 'fresh-bot-ws')
    await mkdir(workspace, { recursive: true })
    await seedGlobalMemory('# 用户偏好\n\nGL0BAL-USER-9c1 用中文交互。\n')
    await registerProjects([botProject('bot-fresh', workspace)])

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const payload = await buildInstructionsPayload('bot-fresh')
    const { composeSystemPrompt } = await import('../../server/system-prompt.mjs')
    const prompt = composeSystemPrompt(payload)

    expect(prompt).not.toContain('GL0BAL-USER-9c1')
    expect(payload.globalMemory).toMatchObject({ enabled: true, content: null })
    expect(prompt).toContain('<bot_memory_policy>')
    expect(prompt).not.toContain('<memory_policy>')
  })

  it('keeps bot workspace MEMORY.md active even when global user memory is disabled in settings', async () => {
    const botWorkspace = path.join(tmpDir, 'bot-disabled-global')
    const userWorkspace = path.join(tmpDir, 'user-disabled-global')
    await mkdir(botWorkspace, { recursive: true })
    await mkdir(userWorkspace, { recursive: true })
    await writeFile(path.join(botWorkspace, 'MEMORY.md'), '# Bot Memory\n\nBOT-STILL-ON\n', 'utf8')
    await seedGlobalMemory('# User Memory\n\nUSER-GLOBAL-OFF\n')
    const { writeStore } = await import('../../server/storage.mjs')
    await writeStore('settings', { 'memory-settings': { enabled: false } })
    await registerProjects([
      botProject('bot-p-off', botWorkspace),
      { id: 'user-p-off', name: 'user', path: userWorkspace, skills: [], commandDir: '' },
    ])

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const { composeSystemPrompt } = await import('../../server/system-prompt.mjs')
    const botPayload = await buildInstructionsPayload('bot-p-off')
    const userPayload = await buildInstructionsPayload('user-p-off')

    expect(botPayload.globalMemory).toMatchObject({ enabled: true })
    expect(composeSystemPrompt(botPayload)).toContain('BOT-STILL-ON')
    expect(userPayload.globalMemory).toBeNull()
    expect(composeSystemPrompt(userPayload)).not.toContain('USER-GLOBAL-OFF')

    const { toolManageGlobalMemory } = await import('../../server/tools/global-memory.mjs')
    const saved = await toolManageGlobalMemory(
      { markdown: '# Bot Memory\n\nUPDATED-WHILE-GLOBAL-OFF\n' },
      { project: botProject('bot-p-off', botWorkspace), workspaceRoot: botWorkspace, scope: 'project', projectId: 'bot-p-off' },
    )
    expect(saved.content).toBe('Bot workspace memory saved.')
  })

  it('keeps ordinary project sessions on the user global memory', async () => {
    const workspace = path.join(tmpDir, 'user-project')
    await mkdir(workspace, { recursive: true })
    await seedGlobalMemory('# 用户偏好\n\nGL0BAL-USER-9c1 用中文交互。\n')
    await registerProjects([{ id: 'user-p', name: 'user', path: workspace, skills: [], commandDir: '' }])

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const payload = await buildInstructionsPayload('user-p')

    expect(payload.globalMemory).toMatchObject({ enabled: true })
    expect(payload.globalMemory.content).toContain('GL0BAL-USER-9c1')
    expect(payload.globalMemory.source).toBe('~/.quickforge/memory/MEMORY.md')
  })

  it('marks only the bot session with botIdentity, and the required skill makes the block render', async () => {
    const botWorkspace = path.join(tmpDir, 'bot-identity-ws')
    const userWorkspace = path.join(tmpDir, 'user-identity-ws')
    await mkdir(botWorkspace, { recursive: true })
    await mkdir(userWorkspace, { recursive: true })
    await registerProjects([
      botProject('bot-identity', botWorkspace),
      { id: 'user-identity', name: 'user', path: userWorkspace, skills: [], commandDir: '' },
    ])

    const { buildInstructionsPayload } = await import('../../server/project-config.mjs')
    const botPayload = await buildInstructionsPayload('bot-identity')
    const userPayload = await buildInstructionsPayload('user-identity')

    expect(botPayload.botIdentity).toBe(true)
    expect(userPayload.botIdentity).toBe(false)

    expect(botPayload.skills.map((skill) => skill.name)).toContain('quickforge-api')
    const { composeSystemPrompt } = await import('../../server/system-prompt.mjs')
    expect(composeSystemPrompt(botPayload)).toContain('<bot_identity>')
    expect(composeSystemPrompt({ ...userPayload })).not.toContain('<bot_identity>')
  })
})
