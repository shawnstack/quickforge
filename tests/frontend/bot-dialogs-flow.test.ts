// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotSettingsDialog, NewBotDialog } from '@/components/bots/BotDialogs'
import type { BotSummary } from '@/components/bots/bots-data'
import * as botsData from '@/components/bots/bots-data'
import * as confirmDialog from '@/components/ui/confirm-dialog'

function makeBot(overrides: Partial<BotSummary> = {}): BotSummary {
  return {
    id: 'bot-a',
    name: '小助手A',
    workspacePath: '/bots/bot-a',
    memoryFile: '/bots/bot-a/MEMORY.md',
    projectId: 'proj-a',
    sessionId: 'bot-a-1111',
    thinkingLevel: 'xhigh',
    accessMode: 'full-access',
    heartbeat: {
      enabled: false,
      alwaysWake: false,
      intervalMinutes: 15,
      nextRunAt: null,
      lastWakeAt: '2026-12-15T06:00:00.000Z',
      lastSessionId: 'bot-a-1111',
      lastIdleReason: 'idle',
      lastError: null,
      consecutiveFailures: 0,
    },
    mascot: {
      shape: 'mochi',
      topper: 'ahoge',
      catAccessory: 'classic',
      deskbotAccessory: 'antenna',
      body: '#0B0B0C',
      eye: '#FFFFFF',
      animated: true,
      showOnComposer: true,
    },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-15T06:00:00.000Z',
    ...overrides,
  }
}

function setControlValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Bot 对话框闭环与防误删回归', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('NewBotDialog 填写职责后自动启用心跳并随创建提交', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onCreate = vi.fn()

    await act(async () => {
      root.render(createElement(NewBotDialog, {
        open: true,
        existingBots: [],
        onCancel: () => {},
        onCreate,
      }))
    })

    const nameInput = host.querySelector<HTMLInputElement>('input')
    const goalTextarea = host.querySelector<HTMLTextAreaElement>('textarea')
    const autoSwitch = host.querySelector<HTMLButtonElement>('button[role="switch"]')
    expect(autoSwitch?.getAttribute('aria-checked')).toBe('false')

    await act(async () => {
      if (nameInput) setControlValue(nameInput, '巡检员')
      if (goalTextarea) setControlValue(goalTextarea, '每天检查测试失败项')
    })

    expect(autoSwitch?.getAttribute('aria-checked')).toBe('true')

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
    const createBtn = buttons[buttons.length - 1]
    await act(async () => {
      createBtn?.click()
    })

    expect(onCreate).toHaveBeenCalledWith(
      '巡检员',
      expect.objectContaining({ shape: expect.any(String) }),
      { goal: '每天检查测试失败项', heartbeat: { enabled: true } },
    )

    await act(async () => root.unmount())
  })

  it('BotSettingsDialog 删除需二次确认，展示单 bot 错误原文，且晚到旧响应不覆盖新 bot', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    let resolveFirstFetch: ((bot: BotSummary) => void) | null = null
    let resolveSecondFetch: ((bot: BotSummary) => void) | null = null

    vi.spyOn(botsData, 'fetchBot').mockImplementation((botId) => new Promise((resolve) => {
      if (botId === 'bot-a') resolveFirstFetch = resolve
      else resolveSecondFetch = resolve
    }))
    vi.spyOn(botsData, 'fetchBotMemory').mockResolvedValue({ content: '# mem', file: 'MEMORY.md' })
    vi.spyOn(botsData, 'fetchBotHeartbeatTemplate').mockResolvedValue({
      content: '# 我的心跳操作模板',
      file: '.bot/heartbeat.md',
      isDefault: true,
    })

    const confirmSpy = vi.spyOn(confirmDialog, 'showConfirm')
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    const onDeleted = vi.fn()

    const botA = makeBot({ id: 'bot-a', name: 'A号' })
    const botB = makeBot({ id: 'bot-b', name: 'B号' })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(createElement(BotSettingsDialog, {
        bot: botA,
        remoteClient: true,
        onClose: () => {},
        onChanged: () => {},
        onDeleted,
      }))
    })

    await act(async () => {
      root.render(createElement(BotSettingsDialog, {
        bot: botB,
        remoteClient: true,
        onClose: () => {},
        onChanged: () => {},
        onDeleted,
      }))
    })

    await act(async () => {
      resolveSecondFetch?.(makeBot({
        id: 'bot-b',
        name: 'B号',
        heartbeat: { ...botB.heartbeat, lastError: 'B号真实错误', consecutiveFailures: 2 },
      }))
    })
    expect(host.querySelector('[data-bot-heartbeat-last-error]')?.textContent).toBe('B号真实错误')

    await act(async () => {
      resolveFirstFetch?.(makeBot({
        id: 'bot-a',
        name: 'A号',
        heartbeat: { ...botA.heartbeat, lastError: '晚到的A号旧错误' },
      }))
    })
    expect(host.querySelector('[data-bot-heartbeat-last-error]')?.textContent).toBe('B号真实错误')
    expect(host.textContent).not.toContain('在文件管理器中打开')
    expect(host.textContent).not.toContain('Open in Explorer')

    const deleteButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
      .find((btn) => btn.className.includes('text-destructive'))
    expect(deleteButton).toBeTruthy()

    await act(async () => {
      deleteButton?.click()
    })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(onDeleted).not.toHaveBeenCalled()

    await act(async () => {
      deleteButton?.click()
    })
    expect(confirmSpy).toHaveBeenCalledTimes(2)
    expect(onDeleted).toHaveBeenCalledWith('bot-b')

    await act(async () => root.unmount())
  })
})
