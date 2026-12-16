// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotSettingsDialog, NewBotDialog } from '@/components/bots/BotDialogs'
import { BotHeartbeatTemplateSection } from '@/components/bots/BotHeartbeatSections'
import { BotMemorySection } from '@/components/bots/BotSettingsSections'
import type { BotSummary } from '@/components/bots/bots-data'
import * as botsData from '@/components/bots/bots-data'
import * as confirmDialog from '@/components/ui/confirm-dialog'
import { useBotWorkspace } from '@/hooks/useBotWorkspace'
import { t } from '@/lib/i18n'
import { useUIStore } from '@/stores/ui-store'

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

  it('修改外观防抖中立即关闭弹窗触发卸载补写后，patchBot 返回只更新列表而不复活弹窗', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const prevBotMode = useUIStore.getState().botMode
    useUIStore.setState({ botMode: true })

    const botA = makeBot({ id: 'bot-a', name: 'A号' })
    const botB = makeBot({ id: 'bot-b', name: 'B号', sessionId: 'bot-b-2222' })
    let resolvePatch: ((bot: BotSummary) => void) | null = null

    vi.spyOn(botsData, 'fetchBots').mockResolvedValue([botA, botB])
    vi.spyOn(botsData, 'fetchBot').mockImplementation(async (botId) => (botId === 'bot-a' ? botA : botB))
    vi.spyOn(botsData, 'fetchBotMemory').mockResolvedValue({ content: '# mem', file: 'MEMORY.md' })
    vi.spyOn(botsData, 'fetchBotHeartbeatTemplate').mockResolvedValue({
      content: '# 模板',
      file: '.bot/heartbeat.md',
      isDefault: true,
    })
    const patchSpy = vi.spyOn(botsData, 'patchBot').mockImplementation(
      () => new Promise<BotSummary>((resolve) => {
        resolvePatch = resolve
      }),
    )

    const emptyCompleted = new Set<string>()
    let workspaceSnapshot: ReturnType<typeof useBotWorkspace> | null = null

    function WorkspaceDialogHarness() {
      const workspace = useBotWorkspace({
        needsModelSetup: false,
        currentSessionId: botA.sessionId ?? undefined,
        agent: null,
        completedSessionIds: emptyCompleted,
        startNewDefaultSession: () => {},
      })
      workspaceSnapshot = workspace
      return createElement(BotSettingsDialog, {
        key: workspace.botSettings?.id ?? 'no-bot',
        bot: workspace.botSettings,
        remoteClient: true,
        onClose: () => workspace.closeBotSettings(null),
        onChanged: workspace.handleBotChanged,
        onDeleted: () => {},
      })
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(createElement(WorkspaceDialogHarness))
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      expect(workspaceSnapshot?.botShell.bots).toHaveLength(2)

      await act(async () => {
        workspaceSnapshot?.openBotSettings(botA)
      })
      expect(host.querySelector('[role="dialog"]')).not.toBeNull()

      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-mascot-shape="cat"]')?.click()
      })
      expect(patchSpy).not.toHaveBeenCalled()

      await act(async () => {
        workspaceSnapshot?.closeBotSettings(null)
      })
      expect(patchSpy).toHaveBeenCalledTimes(1)
      expect(workspaceSnapshot?.botSettings).toBeNull()
      expect(host.querySelector('[role="dialog"]')).toBeNull()

      await act(async () => {
        resolvePatch?.({
          ...botA,
          mascot: { ...botA.mascot, shape: 'cat' },
        })
      })

      expect(workspaceSnapshot?.botShell.bots.find((item) => item.id === 'bot-a')?.mascot.shape).toBe('cat')
      expect(workspaceSnapshot?.botSettings).toBeNull()
      expect(host.querySelector('[role="dialog"]')).toBeNull()

      await act(async () => {
        workspaceSnapshot?.openBotSettings(botB)
      })
      await act(async () => {
        workspaceSnapshot?.handleBotChanged({ ...botA, name: 'A号改名' })
      })
      expect(workspaceSnapshot?.botShell.bots.find((item) => item.id === 'bot-a')?.name).toBe('A号改名')
      expect(workspaceSnapshot?.botSettings?.id).toBe('bot-b')
    } finally {
      await act(async () => root.unmount())
      useUIStore.setState({ botMode: prevBotMode })
    }
  })

  it('BotHeartbeatTemplateSection 加载失败时回调 onError、保持保存禁用并支持重试与切 bot 重置', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const fetchSpy = vi.spyOn(botsData, 'fetchBotHeartbeatTemplate')
      .mockRejectedValueOnce(new Error('读取模板失败'))
      .mockResolvedValueOnce({
        content: '# 已恢复模板',
        file: '.bot/heartbeat.md',
        isDefault: false,
      })
      .mockRejectedValueOnce(new Error('B号模板失败'))
      .mockResolvedValueOnce({
        content: '# C号模板',
        file: '.bot/heartbeat.md',
        isDefault: true,
      })
    const saveSpy = vi.spyOn(botsData, 'saveBotHeartbeatTemplate').mockResolvedValue({
      content: '',
      file: '.bot/heartbeat.md',
      isDefault: false,
    })
    const onError = vi.fn()

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(createElement(BotHeartbeatTemplateSection, { botId: 'bot-a', onError }))
      })
      await act(async () => {
        await Promise.resolve()
      })

      expect(onError).toHaveBeenCalledWith('读取模板失败')
      const findButton = (label: string) =>
        Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((btn) => btn.textContent?.trim() === label)

      const saveButton = findButton(t('save'))
      const resetButton = findButton(t('botHeartbeatTemplateReset'))
      expect(saveButton?.disabled).toBe(true)
      expect(resetButton?.disabled).toBe(true)

      await act(async () => {
        saveButton?.click()
      })
      expect(saveSpy).not.toHaveBeenCalled()

      const retryButton = findButton(t('retry'))
      expect(retryButton).toBeTruthy()
      await act(async () => {
        retryButton?.click()
      })
      await act(async () => {
        await Promise.resolve()
      })

      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('# 已恢复模板')
      expect(findButton(t('save'))?.disabled).toBe(false)
      expect(findButton(t('botHeartbeatTemplateReset'))?.disabled).toBe(false)

      await act(async () => {
        root.render(createElement(BotHeartbeatTemplateSection, { botId: 'bot-b', onError }))
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(onError).toHaveBeenCalledWith('B号模板失败')
      expect(findButton(t('save'))?.disabled).toBe(true)

      await act(async () => {
        root.render(createElement(BotHeartbeatTemplateSection, { botId: 'bot-c', onError }))
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('# C号模板')
      expect(findButton(t('save'))?.disabled).toBe(false)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('BotMemorySection 加载失败时回调 onError、保持保存禁用并支持重试与切 bot 重置', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const fetchSpy = vi.spyOn(botsData, 'fetchBotMemory')
      .mockRejectedValueOnce(new Error('读取记忆失败'))
      .mockResolvedValueOnce({
        content: '# 已恢复记忆',
        file: 'MEMORY.md',
      })
      .mockRejectedValueOnce(new Error('B号记忆失败'))
      .mockResolvedValueOnce({
        content: '# C号记忆',
        file: 'MEMORY.md',
      })
    const saveSpy = vi.spyOn(botsData, 'saveBotMemory').mockResolvedValue({
      content: '',
      file: 'MEMORY.md',
    })
    const onError = vi.fn()

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(createElement(BotMemorySection, { botId: 'bot-a', onError }))
      })
      await act(async () => {
        await Promise.resolve()
      })

      expect(onError).toHaveBeenCalledWith('读取记忆失败')
      const findButton = (label: string) =>
        Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((btn) => btn.textContent?.trim() === label)

      const saveButton = findButton(t('save'))
      expect(saveButton?.disabled).toBe(true)
      expect(host.querySelector('textarea')).toBeNull()

      await act(async () => {
        saveButton?.click()
      })
      expect(saveSpy).not.toHaveBeenCalled()

      const retryButton = findButton(t('retry'))
      expect(retryButton).toBeTruthy()
      await act(async () => {
        retryButton?.click()
      })
      await act(async () => {
        await Promise.resolve()
      })

      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('# 已恢复记忆')
      expect(findButton(t('save'))?.disabled).toBe(false)

      await act(async () => {
        root.render(createElement(BotMemorySection, { botId: 'bot-b', onError }))
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(onError).toHaveBeenCalledWith('B号记忆失败')
      expect(findButton(t('save'))?.disabled).toBe(true)
      expect(host.querySelector('textarea')).toBeNull()

      await act(async () => {
        root.render(createElement(BotMemorySection, { botId: 'bot-c', onError }))
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('# C号记忆')
      expect(findButton(t('save'))?.disabled).toBe(false)
    } finally {
      await act(async () => root.unmount())
    }
  })
})
