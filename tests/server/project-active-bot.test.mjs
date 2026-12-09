import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getActiveProject } from '../../server/project-config.mjs'

const projectConfigSource = readFileSync(new URL('../../server/project-config.mjs', import.meta.url), 'utf8')
const projectRouteSource = readFileSync(new URL('../../server/routes/project.mjs', import.meta.url), 'utf8')

function project(id, patch = {}) {
  return { id, name: id, path: `/tmp/${id}`, lastOpenedAt: '', ...patch }
}

describe('bot 目录不参与「当前项目」', () => {
  it('activeProjectId 指向 bot 时返回真正的项目', () => {
    const config = {
      activeProjectId: 'bot-1',
      projects: [project('real-1'), project('bot-1', { kind: 'bot' })],
    }
    expect(getActiveProject(config)?.id).toBe('real-1')
  })

  it('activeProjectId 失效时兜底也跳过 bot', () => {
    const config = {
      activeProjectId: null,
      projects: [project('bot-1', { kind: 'bot' }), project('real-1')],
    }
    expect(getActiveProject(config)?.id).toBe('real-1')
  })

  it('只有 bot 项目时保留原来的「第一个」兜底，不返回 undefined', () => {
    const config = {
      activeProjectId: null,
      projects: [project('bot-1', { kind: 'bot' })],
    }
    expect(getActiveProject(config)?.id).toBe('bot-1')
  })

  it('getActiveProject 的兜底链明确排除 kind === "bot"', () => {
    expect(projectConfigSource).toContain("project.kind !== 'bot'")
    expect(projectConfigSource).toContain('|| config.projects[0]')
  })

  it('激活 bot 项目时不改写 activeProjectId，但把项目本身返回给调用方', () => {
    expect(projectRouteSource).toContain("if (selected.kind === 'bot') {")
    expect(projectRouteSource).toContain('project: selected, projects: config.projects')
    expect(projectConfigSource).toContain("if (project?.kind === 'bot') return config")
  })
})
