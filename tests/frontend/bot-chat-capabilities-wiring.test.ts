import { readFileSync } from 'node:fs'
import { readAppSource } from './helpers/app-source'
import { describe, expect, it } from 'vitest'
import { BOT_CHAT_CAPABILITIES, QUICKFORGE_CHAT_CAPABILITIES } from '../../src/lib/chat-capabilities'

const appSource = readAppSource()
const chatActionsSource = readFileSync(new URL('../../src/hooks/useChatActions.ts', import.meta.url), 'utf8')

describe('BOT_CHAT_CAPABILITIES', () => {
  it('关掉 fork / 回滚 / 重试 / 文件变更 / Goal，保留压缩', () => {
    expect(BOT_CHAT_CAPABILITIES.forkFromMessage).toBe(false)
    expect(BOT_CHAT_CAPABILITIES.rollback).toBe(false)
    expect(BOT_CHAT_CAPABILITIES.retry).toBe(false)
    expect(BOT_CHAT_CAPABILITIES.fileChanges).toBe(false)
    expect(BOT_CHAT_CAPABILITIES.goal).toBe(false)
    expect(BOT_CHAT_CAPABILITIES.compaction).toBe(true)
  })

  it('不是只读页面：Bot 仍保持其它普通能力，但只关闭 Goal', () => {
    for (const key of Object.keys(QUICKFORGE_CHAT_CAPABILITIES) as Array<keyof typeof QUICKFORGE_CHAT_CAPABILITIES>) {
      if (key === 'forkFromMessage' || key === 'rollback' || key === 'retry' || key === 'fileChanges' || key === 'goal') continue
      expect(BOT_CHAT_CAPABILITIES[key]).toBe(QUICKFORGE_CHAT_CAPABILITIES[key])
    }
  })
})

describe('App 把 bot 档注入到对话面板', () => {
  it('bot 语境（bot 模式或会话落在 bot 项目）用 BOT_CHAT_CAPABILITIES', () => {
    expect(appSource).toContain(
      'const chatCapabilities = botMode || isBotProject(agentManager.currentToolProject)',
    )
    expect(appSource).toContain('? BOT_CHAT_CAPABILITIES')
    expect(appSource).toContain(': QUICKFORGE_CHAT_CAPABILITIES')
  })

  it('ChatPanelHost 与历史动作拿的是同一份表', () => {
    expect(appSource).toContain('capabilities={chatCapabilities}')
    expect(appSource).toContain('capabilities: chatCapabilities,')
  })
})

describe('useChatActions 的前置断言', () => {
  it.each([
    ['forkFromMessage', 'capabilities.forkFromMessage'],
    ['performRollback', 'capabilities.rollback'],
    ['retryFromMessage', 'capabilities.retry'],
  ])('%s 在能力位为 false 时直接返回', (_action, capability) => {
    expect(chatActionsSource).toContain(`if (!${capability}) {`)
  })
})
