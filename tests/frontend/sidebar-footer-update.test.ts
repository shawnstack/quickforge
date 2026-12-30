import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { SidebarFooter } from '../../src/components/sidebar/chat-sidebar/SidebarFooter'

vi.mock('@/components/plugins/PluginSlot', () => ({
  PluginSlot: () => null,
}))

type AnyElement = ReactElement<Record<string, unknown>>

function collectElements(node: ReactNode, out: AnyElement[] = []): AnyElement[] {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out)
    return out
  }
  if (isValidElement(node)) {
    const el = node as AnyElement
    if (typeof el.type === 'function') {
      const rendered = (el.type as (props: Record<string, unknown>) => ReactNode)(el.props)
      collectElements(rendered, out)
      return out
    }
    out.push(el)
    collectElements(el.props.children as ReactNode, out)
  }
  return out
}

function textContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContent).join('')
  if (isValidElement(node)) return textContent((node as AnyElement).props.children as ReactNode)
  return ''
}

describe('SidebarFooter update pill', () => {
  it('无更新时仅渲染设置按钮，不渲染多余更新入口', () => {
    const onOpenSettings = vi.fn()
    const onConfirmUpdate = vi.fn()

    const elements = collectElements(SidebarFooter({
      sidebarOpen: true,
      updateAvailable: false,
      onConfirmUpdate,
      onOpenSettings,
    }))
    const buttons = elements.filter((el) => el.type === 'button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].props.onClick).toBe(onOpenSettings)
  })

  it('展开态发现新版本：与设置同行并排渲染轻胶囊，无嵌套按钮且点击直达更新确认', () => {
    const onConfirmUpdate = vi.fn()
    const onOpenUpdate = vi.fn()
    const onOpenSettings = vi.fn()

    const tree = SidebarFooter({
      sidebarOpen: true,
      updateAvailable: true,
      latestVersion: '2.4.0',
      currentVersion: '2.3.1',
      onConfirmUpdate,
      onOpenUpdate,
      onOpenSettings,
    })

    const elements = collectElements(tree)
    const buttons = elements.filter((el) => el.type === 'button')
    expect(buttons).toHaveLength(2)

    for (const button of buttons) {
      const descendants = collectElements(button.props.children as ReactNode)
      expect(descendants.some((child) => child.type === 'button' || child.props.role === 'button')).toBe(false)
    }

    const updateButton = buttons.find((el) => el.props.onClick === onConfirmUpdate)
    expect(updateButton).toBeDefined()
    expect(textContent(updateButton)).toContain('2.4.0')
    expect(String(updateButton?.props.title)).toContain('2.3.1')
    expect(String(updateButton?.props.title)).toContain('2.4.0')
    expect(String(updateButton?.props.className)).toContain('quickforge-sidebar-update-pill')

    ;(updateButton?.props.onClick as () => void)()
    expect(onConfirmUpdate).toHaveBeenCalledTimes(1)
    expect(onOpenUpdate).not.toHaveBeenCalled()
    expect(onOpenSettings).not.toHaveBeenCalled()
  })

  it('收起态发现新版本：退化为带提示圆点的纯图标按钮，点击直接触发更新确认', () => {
    const onConfirmUpdate = vi.fn()
    const onOpenUpdate = vi.fn()

    const tree = SidebarFooter({
      sidebarOpen: false,
      updateAvailable: true,
      latestVersion: '2.4.0',
      currentVersion: '2.3.1',
      onConfirmUpdate,
      onOpenUpdate,
      onOpenSettings: vi.fn(),
    })

    const buttons = collectElements(tree).filter((el) => el.type === 'button')
    const collapsedTrigger = buttons.find((el) => el.props.onClick === onConfirmUpdate)
    expect(collapsedTrigger).toBeDefined()
    expect(String(collapsedTrigger?.props.title)).toContain('2.4.0')
    expect(textContent(collapsedTrigger)).toBe('')

    ;(collapsedTrigger?.props.onClick as () => void)()
    expect(onConfirmUpdate).toHaveBeenCalledTimes(1)
    expect(onOpenUpdate).not.toHaveBeenCalled()
  })

  it('更新中/重启中态：即使 updateAvailable 为 false 仍显示流光进度胶囊且无重复触发按钮', () => {
    const onConfirmUpdate = vi.fn()
    const tree = SidebarFooter({
      sidebarOpen: true,
      updateAvailable: false,
      updateAction: { phase: 'restarting', message: 'Update started' },
      onConfirmUpdate,
      onOpenSettings: vi.fn(),
    })

    const elements = collectElements(tree)
    const statusPill = elements.find((el) => el.props.role === 'status')
    expect(statusPill).toBeDefined()
    expect(elements.some((el) => String(el.props.className || '').includes('quickforge-text-shimmer'))).toBe(true)
    expect(elements.filter((el) => el.type === 'button' && el.props.onClick === onConfirmUpdate)).toHaveLength(0)
  })

  it('已完成态：展示只读成功胶囊且不提供点击触发', () => {
    const onConfirmUpdate = vi.fn()
    const elements = collectElements(SidebarFooter({
      sidebarOpen: true,
      updateAvailable: false,
      updateAction: { phase: 'completed', message: 'Reloading' },
      onConfirmUpdate,
      onOpenSettings: vi.fn(),
    }))

    const statusPill = elements.find((el) => el.props.role === 'status')
    expect(statusPill).toBeDefined()
    expect(String(statusPill?.props.title)).toContain('Reloading')
    expect(elements.some((el) => el.type === 'button' && el.props.onClick === onConfirmUpdate)).toBe(false)
  })

  it.each([true, false])('检查中时侧栏不再允许按旧版本更新，展开态 %s', (sidebarOpen) => {
    const onConfirmUpdate = vi.fn()
    const elements = collectElements(SidebarFooter({
      sidebarOpen,
      updateAvailable: true,
      latestVersion: '2.4.0',
      updateChecking: true,
      onConfirmUpdate,
      onOpenSettings: vi.fn(),
    }))
    expect(elements.some((el) => el.props.role === 'status')).toBe(true)
    expect(elements.some((el) => el.props.onClick === onConfirmUpdate)).toBe(false)
  })

  it.each([true, false])('失败态（展开态 %s）：播报错误详情并通过统一确认入口重试/处理', (sidebarOpen) => {
    const onConfirmUpdate = vi.fn()
    const onOpenUpdate = vi.fn()

    const tree = SidebarFooter({
      sidebarOpen,
      updateAvailable: true,
      latestVersion: '2.4.0',
      updateAction: { phase: 'error', error: 'npm install failed' },
      onConfirmUpdate,
      onOpenUpdate,
      onOpenSettings: vi.fn(),
    })

    const elements = collectElements(tree)
    const alertBox = elements.find((el) => el.props.role === 'alert')
    expect(alertBox).toBeDefined()
    expect(textContent(alertBox)).toContain('npm install failed')

    const buttons = elements.filter((el) => el.type === 'button')
    const retry = buttons.find((el) => el.props.onClick === onConfirmUpdate)
    expect(retry).toBeDefined()
    expect(String(retry?.props.title)).toContain('npm install failed')

    ;(retry?.props.onClick as () => void)()
    expect(onConfirmUpdate).toHaveBeenCalledOnce()
    expect(onOpenUpdate).not.toHaveBeenCalled()
  })
})
