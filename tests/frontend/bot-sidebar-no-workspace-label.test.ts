import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(
  new URL('../../src/components/bots/BotSidebarList.tsx', import.meta.url),
  'utf8',
)

describe('bot 侧栏的行', () => {
  it('行内渲染 bot.name', () => {
    expect(source).toContain('{bot.name}')
  })

  it('不再引用 workspacePath', () => {
    expect(source).not.toContain('workspacePath')
  })

  it('不再有目录标签相关的辅助函数', () => {
    expect(source).not.toContain('botWorkspaceLabel')
    expect(source).not.toContain('shouldShowWorkspaceLabel')
  })
})
