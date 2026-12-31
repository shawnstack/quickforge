// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotCollapsedRail, BotSidebarList } from '@/components/bots/BotSidebarList'
import type { BotSummary } from '@/components/bots/bots-data'
import { sidebarModule } from './helpers/sidebar-module'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

function makeBot(id: string, name: string, overrides: Partial<BotSummary> = {}): BotSummary {
  return {
    id,
    name,
    workspacePath: `/bots/${id}`,
    memoryFile: `/bots/${id}/MEMORY.md`,
    projectId: `proj-${id}`,
    sessionId: `bot-${id}`,
    thinkingLevel: 'xhigh',
    accessMode: 'full-access',
    heartbeat: {
      enabled: true,
      alwaysWake: false,
      intervalMinutes: 15,
      nextRunAt: null,
      lastWakeAt: '2026-12-31T06:00:00.000Z',
      lastSessionId: `bot-${id}`,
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
      animated: false,
      showOnComposer: true,
    },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-31T06:00:00.000Z',
    ...overrides,
  }
}

function mount(node: React.ReactElement) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(node))
  return {
    host,
    rerender: (next: React.ReactElement) => act(() => root.render(next)),
    unmount: () => act(() => root.unmount()),
  }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('unified sidebar Bots section (Plan A)', () => {
  it('removes the top segmented mode switcher and renders Bots inline alongside projects and tasks', () => {
    expect(sidebarModule.headerNav).not.toContain('modeSwitcherTrackClass')
    expect(sidebarModule.headerNav).not.toContain('quickforge-mobile-mode-track')
    expect(sidebarModule.classes).not.toContain('modeSwitcherTrackClass')
    expect(sidebarModule.chatSidebar).toContain("sectionId === 'bots' ? (")
    expect(sidebarModule.chatSidebar).toContain('<BotSidebarList')
    expect(sidebarModule.chatSidebar).toContain('<BotCollapsedRail')
  })

  it('caps expanded list to 3 bots by default, expands via show-more, and auto-reveals active bots past index 3', () => {
    const bots = [
      makeBot('b1', '小墨'),
      makeBot('b2', '巡检猫', { busy: true }),
      makeBot('b3', '文档机'),
      makeBot('b4', '夜猫复盘'),
    ]
    const onSelectBot = vi.fn()
    const onStartNewBot = vi.fn()
    const baseProps = {
      sidebarOpen: true,
      collapsed: false,
      visuallyCollapsed: false,
      bots,
      activeBotId: undefined as string | undefined,
      onToggleCollapsed: vi.fn(),
      onSelectBot,
      onOpenBotSettings: vi.fn(),
      onWakeBot: vi.fn(),
      onStartNewBot,
    }

    const { host, rerender, unmount } = mount(createElement(BotSidebarList, baseProps))
    try {
      expect(host.textContent).toContain('小墨')
      expect(host.textContent).toContain('文档机')
      expect(host.textContent).not.toContain('夜猫复盘')

      const showMore = host.querySelector<HTMLButtonElement>('[aria-label="sidebarShowMore"]')!
      expect(showMore).toBeTruthy()
      act(() => showMore.click())
      expect(host.textContent).toContain('夜猫复盘')

      // 折叠后重置展开态，重新打开只展示前 3 个
      rerender(createElement(BotSidebarList, { ...baseProps, collapsed: true, visuallyCollapsed: true }))
      rerender(createElement(BotSidebarList, { ...baseProps, collapsed: false, visuallyCollapsed: false }))
      expect(host.textContent).not.toContain('夜猫复盘')

      // 若当前激活的 Bot 在第 3 个之后，自动保证其可见
      rerender(createElement(BotSidebarList, { ...baseProps, activeBotId: 'b4' }))
      expect(host.textContent).toContain('夜猫复盘')

      host.querySelector<HTMLButtonElement>('[aria-label="newBot"]')!.click()
      expect(onStartNewBot).toHaveBeenCalledOnce()
    } finally {
      unmount()
    }
  })

  it('renders BotCollapsedRail in collapsed desktop sidebar with direct bot access and new-bot button', () => {
    const bots = [
      makeBot('b1', '小墨'),
      makeBot('b2', '巡检猫', { busy: true }),
      makeBot('b3', '文档机'),
      makeBot('b4', '夜猫复盘'),
      makeBot('b5', '竞品观察'),
    ]
    const onSelectBot = vi.fn()
    const onStartNewBot = vi.fn()
    const { host, unmount } = mount(createElement(BotCollapsedRail, {
      bots,
      activeBotId: 'b5',
      onSelectBot,
      onStartNewBot,
    }))
    try {
      // 最多 4 只，且激活的第 5 只被替换进可见槽位
      const botButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).filter(
        (btn) => btn.getAttribute('aria-label') !== 'newBot',
      )
      expect(botButtons).toHaveLength(4)
      const activeBtn = botButtons.find((btn) => btn.getAttribute('aria-current') === 'page')!
      expect(activeBtn.getAttribute('aria-label')).toContain('竞品观察')
      activeBtn.click()
      expect(onSelectBot).toHaveBeenCalledWith(bots[4])

      host.querySelector<HTMLButtonElement>('[aria-label="newBot"]')!.click()
      expect(onStartNewBot).toHaveBeenCalledOnce()
    } finally {
      unmount()
    }
  })
})
