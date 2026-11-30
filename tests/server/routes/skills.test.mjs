import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

function mockResponse() {
  return {
    status: null,
    body: null,
    writeHead(status) {
      this.status = status
    },
    end(body) {
      this.body = body ? JSON.parse(body) : null
    },
  }
}

async function getSkills(url) {
  const { handleSkillsApi } = await import('../../../server/routes/skills.mjs')
  const res = mockResponse()
  await handleSkillsApi({ method: 'GET' }, res, new URL(url))
  return res
}

async function writeSkill(dir, name, description = `${name} description`) {
  await mkdir(dir, { recursive: true })
  await writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\nUse ${name} instructions.\n`,
    'utf8',
  )
}

describe('GET /api/skills?available=true', () => {
  let tmpDir
  let workspaceRoot
  let previousDataDir
  let previousHome
  let previousUserProfile

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-skills-available-'))
    workspaceRoot = path.join(tmpDir, 'workspace')
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    previousHome = process.env.HOME
    previousUserProfile = process.env.USERPROFILE
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    process.env.HOME = tmpDir
    process.env.USERPROFILE = tmpDir
    vi.resetModules()

    await writeSkill(path.join(workspaceRoot, '.claude', 'skills', 'proj-skill'), 'proj-skill')
    const pluginDir = path.join(workspaceRoot, '.quickforge', 'plugins', 'demo-plugin')
    await writeSkill(path.join(pluginDir, 'skills', 'demo-plugin-skill'), 'demo-plugin-skill')
    await writeFile(
      path.join(pluginDir, 'plugin.json'),
      JSON.stringify({
        name: 'demo-plugin',
        displayName: 'Demo Plugin',
        version: '1.0.0',
        apiVersion: 1,
        enabledByDefault: true,
        contributes: { skills: [{ path: 'skills/demo-plugin-skill' }] },
      }, null, 2),
      'utf8',
    )

    const { atomicProjectConfigUpdate } = await import('../../../server/storage.mjs')
    await atomicProjectConfigUpdate((config) => {
      config.projects = [{
        id: 'proj-1',
        name: 'workspace',
        path: workspaceRoot,
        lastOpenedAt: '',
        sortOrder: 0,
        skills: ['proj-skill'],
        commandDir: '',
      }]
      config.activeProjectId = 'proj-1'
      config.globalSkills = ['skill-creator']
      return config
    })
  })

  afterEach(async () => {
    // logger 的 5s 刷盘定时器还挂在这个临时数据目录上：留着它会在 rm 之后把
    // data/logs 重新 mkdir 出来（Windows 上表现为 ENOTEMPTY 或 %TEMP% 空壳目录）。
    // 先把缓冲刷完并关流，再恢复 env / 删目录；之后 logger 会按需重建。
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    vi.resetModules()
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
  })

  it('returns only globally enabled skills without a projectId', async () => {
    const res = await getSkills('http://localhost/api/skills?available=true')

    expect(res.status).toBe(200)
    // quickforge-api 是强制启用的：配置里没勾它，它也在这份「AI 实际能用」的清单里。
    expect(res.body).toEqual({ available: true, skills: [expect.objectContaining({ name: 'skill-creator' }), expect.objectContaining({ name: 'quickforge-api' })] })
    expect(res.body.skills.map((skill) => skill.name)).toEqual(['skill-creator', 'quickforge-api'])
    expect(res.body.skills.every((skill) => !('instructions' in skill))).toBe(true)
  })

  it('merges global and project enabled skills, including plugin skills', async () => {
    const res = await getSkills('http://localhost/api/skills?available=true&projectId=proj-1')

    expect(res.status).toBe(200)
    expect(res.body.available).toBe(true)
    const names = res.body.skills.map((skill) => skill.name)
    expect(names).toEqual(expect.arrayContaining(['skill-creator', 'proj-skill', 'demo-plugin-skill']))
    // Bundled plugins (documents/presentations/spreadsheets) also contribute
    // project-scope skills for any workspace, so assert dedup instead of count.
    expect(new Set(names).size).toBe(names.length)
    expect(res.body.skills.every((skill) => !('instructions' in skill))).toBe(true)
    expect(res.body.skills.find((skill) => skill.name === 'demo-plugin-skill')).toMatchObject({
      source: 'plugin:demo-plugin',
    })
  })

  it('falls back to global-only skills for an unknown projectId', async () => {
    const res = await getSkills('http://localhost/api/skills?available=true&projectId=missing')

    expect(res.status).toBe(200)
    expect(res.body.available).toBe(true)
    expect(res.body.skills.map((skill) => skill.name)).toEqual(['skill-creator', 'quickforge-api'])
  })

  it('keeps the existing scope responses unchanged', async () => {
    const global = await getSkills('http://localhost/api/skills?scope=global')
    expect(global.body.scope).toBe('global')
    expect(global.body).not.toHaveProperty('available')
    expect(global.body.selectedSkills).toEqual(['skill-creator'])

    const project = await getSkills('http://localhost/api/skills?projectId=proj-1')
    expect(project.body.scope).toBe('project')
    expect(project.body.projectId).toBe('proj-1')
    expect(project.body.selectedSkills).toEqual(['proj-skill'])
  })

  // 强制启用的 skill 在设置页的技能列表里不出现：没有行、没有开关、也不计入「内置」分组。
  // 同一个名字在 available=true（输入框「/」菜单、AI 实际能用）里照常出现——两条接口
  // 的分工就是这个用例要钉的东西。
  // 判据：把路由里的 withoutRequiredSkills 去掉，前两条断言必须变红。
  it('hides the required skill from the settings list but keeps it in the available list', async () => {
    const settings = await getSkills('http://localhost/api/skills?scope=global')
    const settingsNames = settings.body.skills.map((skill) => skill.name)
    expect(settingsNames).toContain('skill-creator')
    expect(settingsNames).toContain('plugin-creator')
    expect(settingsNames).not.toContain('quickforge-api')

    const available = await getSkills('http://localhost/api/skills?available=true')
    expect(available.body.skills.map((skill) => skill.name)).toContain('quickforge-api')
  })

  // 用户级目录放了同名 skill 时，强制并入的是用户那份（覆盖规则不变），不是内置副本。
  it('still honours a user override of the required skill', async () => {
    const userDir = path.join(process.env.QUICKFORGE_DATA_DIR, 'skills', 'quickforge-api')
    await writeSkill(userDir, 'quickforge-api', 'User override for the required skill.')

    const available = await getSkills('http://localhost/api/skills?available=true')
    const overridden = available.body.skills.find((skill) => skill.name === 'quickforge-api')
    expect(overridden).toMatchObject({ source: 'user', description: 'User override for the required skill.' })
  })
})
