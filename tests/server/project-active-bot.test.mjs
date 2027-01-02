import { describe, expect, it } from 'vitest'
import { getActiveProject } from '../../server/project-config.mjs'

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
})
