// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appCss } from '../helpers/app-css'

import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { BotHeartbeatMessage } from '../../src/components/chat/surface/BotHeartbeatMessage'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import type { AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import {
  botHeartbeatTextOf,
  isBotHeartbeatMessage,
} from '../../src/components/chat/surface/bot-heartbeat-message'

beforeEach(() => applyAppLanguageFromSnapshot('en'))

const HEARTBEAT_TEXT = '[心跳] 你自己醒了一次，这不是用户在跟你说话。'

function markedHeartbeat() {
  return {
    role: 'user' as const,
    content: HEARTBEAT_TEXT,
    timestamp: '2026-11-11T08:00:00.000Z',
    details: { quickforgeBotHeartbeat: { version: 1 } },
  }
}

describe('isBotHeartbeatMessage', () => {
  it('recognises the details marker the server writes', () => {
    expect(isBotHeartbeatMessage(markedHeartbeat())).toBe(true)
  })

  it('recognises rows written before the marker existed', () => {
    expect(isBotHeartbeatMessage({ role: 'user', content: HEARTBEAT_TEXT, timestamp: 1 })).toBe(true)
  })

  it('leaves ordinary user text alone', () => {
    expect(isBotHeartbeatMessage({ role: 'user', content: '帮我看下这个', timestamp: 1 })).toBe(false)
    expect(isBotHeartbeatMessage({ role: 'user', content: '为什么这里会有 [心跳] 这个词？', timestamp: 1 })).toBe(false)
  })

  it('never mistakes an assistant row for a heartbeat', () => {
    expect(isBotHeartbeatMessage({ role: 'assistant', content: HEARTBEAT_TEXT, timestamp: 1 })).toBe(false)
  })
})

describe('BotHeartbeatMessage', () => {
  it('renders a labelled row instead of a user bubble', () => {
    const html = renderToStaticMarkup(
      createElement(BotHeartbeatMessage, { message: markedHeartbeat() as unknown as AgentMessage }),
    )
    expect(html).toContain('data-quickforge-bot-heartbeat="true"')
    expect(html).toContain('woke on its own')
    expect(html).not.toContain('user-message-container')
    expect(html).not.toContain('这不是用户在跟你说话')
  })

  it('keeps the entire instruction in a fixed-height scroll area below the toggle', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div')
    const root = createRoot(host)
    const content = `${HEARTBEAT_TEXT}\n\n${'检查任务进度。\n\n'.repeat(80)}末尾记录`
    const message = { ...markedHeartbeat(), content } as unknown as AgentMessage
    try {
      act(() => root.render(createElement(BotHeartbeatMessage, { message })))
      const toggle = host.querySelector('button')!
      const selector = '.quickforge-bot-heartbeat-body'
      expect(host.querySelector(selector)).toBeNull()
      act(() => toggle.click())
      const detail = host.querySelector<HTMLElement>(selector)!
      expect(detail.textContent).toContain('末尾记录')
      expect(detail.contains(toggle)).toBe(false)
      expect(detail.querySelector('time')).toBeNull()
      expect(detail.tabIndex).toBe(0)
      const rule = appCss.split(`${selector} {`)[1]?.split('}')[0] ?? ''
      expect(rule).toMatch(/\sheight: min\(14rem, 40dvh\);/)
      expect(rule).toContain('overflow: auto;')
      act(() => toggle.click())
      expect(host.querySelector(selector)).toBeNull()
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
    } finally {
      act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  })

  it('keeps the raw instruction available for the expanded body', () => {
    expect(botHeartbeatTextOf(markedHeartbeat())).toBe(HEARTBEAT_TEXT)
  })
})

describe('MessageList dispatch', () => {
  it('splits a heartbeat row from a real user row in the same list', () => {
    const messages = [
      markedHeartbeat(),
      { role: 'user', content: '帮我看下 work 项目', timestamp: '2026-11-11T08:05:00.000Z' },
    ] as unknown as AgentMessage[]
    const html = renderToStaticMarkup(createElement(MessageList, { messages }))

    expect(html).toContain('data-quickforge-bot-heartbeat="true"')
    expect(html).toContain('user-message-container')
    expect(html.match(/class="qf-user-message/g) ?? []).toHaveLength(2)
    expect(html).not.toContain('这不是用户在跟你说话')
  })
})
