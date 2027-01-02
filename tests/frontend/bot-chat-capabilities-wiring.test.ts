import { describe, expect, it } from 'vitest'
import { BOT_CHAT_CAPABILITIES, QUICKFORGE_CHAT_CAPABILITIES } from '../../src/lib/chat-capabilities'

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
