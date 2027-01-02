import { describe, expect, it } from 'vitest'
import { isBotProject } from '../../src/lib/bot-project'
import type { ProjectInfo } from '../../src/lib/types'

function project(id: string, patch: Partial<ProjectInfo> = {}): ProjectInfo {
  return { id, name: id, path: `/tmp/${id}`, lastOpenedAt: '', ...patch }
}

describe('isBotProject', () => {
  it('只认 kind === "bot"', () => {
    expect(isBotProject(project('bot-1', { kind: 'bot' }))).toBe(true)
    expect(isBotProject(project('real-1'))).toBe(false)
    expect(isBotProject(undefined)).toBe(false)
  })
})
