import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

import { SidebarHeaderNav } from '../../src/components/sidebar/chat-sidebar/SidebarHeaderNav'

type Node = ReactElement<{ children?: unknown; onClick?: () => void; 'aria-label'?: string; 'aria-expanded'?: boolean }>

function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  const node = tree as Node
  return [node, ...nodes(node.props.children)]
}

function render(sidebarOpen: boolean, onToggleSidebar: () => void, botMode = false) {
  return nodes(SidebarHeaderNav({
    sidebarOpen,
    onToggleSidebar,
    onStartNewDefaultChat: () => {},
    onOpenSearch: () => {},
    onOpenScheduledTasks: () => {},
    onOpenGlobalSkills: () => {},
    onOpenMcp: () => {},
    onOpenAgents: () => {},
    botMode,
    onToggleBotMode: () => {},
    onStartNewBot: () => {},
  }))
}

function toggleButtons(nodes: Node[]) {
  return nodes.filter((node) => node.type === 'button' && node.props['aria-label'] === 'toggleSidebar')
}

function iconNames(nodes: Node[]) {
  return nodes
    .map((node) => {
      if (typeof node.type === 'string') return ''
      const type = node.type as { displayName?: string; name?: string }
      return type.displayName ?? type.name ?? ''
    })
    .filter(Boolean)
}

describe('侧栏顶部操作', () => {
  it.each([true, false])('Bot 只保留新建入口，对话保留完整菜单（展开：%s）', (sidebarOpen) => {
    const actions = (botMode: boolean) => render(sidebarOpen, vi.fn(), botMode)
      .filter((node) => node.type === 'button')
      .map((node) => node.props['aria-label'])
      .filter((label) => label && label !== 'toggleSidebar')

    expect(actions(true)).toEqual(['newBot'])
    expect(actions(false)).toEqual(['startNewChat', 'search', 'scheduledTasks', 'manageGlobalSkills', 'mcpServers', 'agentsTab'])
  })
})

describe('左上角品牌 icon 与收起按钮都切换侧栏开合', () => {
  it('展开态：品牌 icon 与 PanelLeft 两枚按钮都能折叠侧栏，没有工作台入口', () => {
    const onToggleSidebar = vi.fn()
    const tree = render(true, onToggleSidebar)
    const toggles = toggleButtons(tree)

    expect(toggles).toHaveLength(2)
    expect(toggles.every((node) => node.props['aria-expanded'] === true)).toBe(true)
    expect(tree.some((node) => node.props['aria-label'] === 'workbenchTitle')).toBe(false)

    for (const button of toggles) button.props.onClick?.()
    expect(onToggleSidebar).toHaveBeenCalledTimes(2)
    expect(iconNames(tree)).toEqual(expect.arrayContaining(['QuickForgeBrandIcon', 'PanelLeft']))
  })

  it('折叠态：只有品牌 icon 一枚展开入口，没有 PanelLeftOpen', () => {
    const onToggleSidebar = vi.fn()
    const tree = render(false, onToggleSidebar)
    const toggles = toggleButtons(tree)

    expect(toggles).toHaveLength(1)
    expect(toggles[0].props['aria-expanded']).toBe(false)

    toggles[0].props.onClick?.()
    expect(onToggleSidebar).toHaveBeenCalledTimes(1)
    expect(iconNames(tree)).toEqual(expect.arrayContaining(['QuickForgeBrandIcon']))
    expect(iconNames(tree)).not.toContain('PanelLeftOpen')
  })
})
