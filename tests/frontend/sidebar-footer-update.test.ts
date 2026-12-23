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

describe('SidebarFooter update card', () => {
  it('展开态发现新版本：提供直接更新按钮与独立关闭按钮，且无嵌套按钮', () => {
    const onConfirmUpdate = vi.fn()
    const onDismissUpdate = vi.fn()
    const onOpenUpdate = vi.fn()

    const tree = SidebarFooter({
      sidebarOpen: true,
      updateAvailable: true,
      latestVersion: '2.4.0',
      currentVersion: '2.3.1',
      onConfirmUpdate,
      onDismissUpdate,
      onOpenUpdate,
      onOpenSettings: vi.fn(),
    })

    const elements = collectElements(tree)
    const buttons = elements.filter((el) => el.type === 'button')

    for (const button of buttons) {
      const descendants = collectElements(button.props.children as ReactNode)
      expect(descendants.some((child) => child.type === 'button' || child.props.role === 'button')).toBe(false)
    }

    const updateButtons = buttons.filter((el) => el.props.onClick === onConfirmUpdate)
    expect(updateButtons).toHaveLength(1)
    const status = elements.find((el) => el.props.role === 'status')
    expect(textContent(status)).toContain('2.4.0')
    expect(textContent(status)).toContain('2.3.1')

    const dismissButton = buttons.find((el) => el.props.onClick === onDismissUpdate)
    expect(dismissButton).toBeDefined()

    const details = buttons.find((el) => el.props.onClick === onOpenUpdate)
    ;(details?.props.onClick as () => void)()
    expect(onConfirmUpdate).not.toHaveBeenCalled()
    expect(onOpenUpdate).toHaveBeenCalledTimes(1)
    ;(updateButtons[0].props.onClick as () => void)()
    expect(onConfirmUpdate).toHaveBeenCalledTimes(1)
    expect(onOpenUpdate).toHaveBeenCalledTimes(1)

    ;(dismissButton?.props.onClick as () => void)()
    expect(onDismissUpdate).toHaveBeenCalledTimes(1)
  })

  it('收起态发现新版本：点击图标直接触发更新确认而非跳转设置页', () => {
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

    ;(collapsedTrigger?.props.onClick as () => void)()
    expect(onConfirmUpdate).toHaveBeenCalledTimes(1)
    expect(onOpenUpdate).not.toHaveBeenCalled()
  })

  it('更新中/重启中态：即使 updateAvailable 为 false 仍原地显示进度且无重复触发按钮', () => {
    const onConfirmUpdate = vi.fn()
    const tree = SidebarFooter({
      sidebarOpen: true,
      updateAvailable: false,
      updateAction: { phase: 'restarting', message: 'Update started' },
      onConfirmUpdate,
      onOpenSettings: vi.fn(),
    })

    const elements = collectElements(tree)
    const statusBox = elements.find((el) => el.props.role === 'status')
    expect(statusBox).toBeDefined()
    expect(elements.filter((el) => el.type === 'button' && el.props.onClick === onConfirmUpdate)).toHaveLength(0)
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

  it('失败态：展示错误、详情与关闭按钮，重试必须再次走更新确认', () => {
    const onConfirmUpdate = vi.fn()
    const onOpenUpdate = vi.fn()
    const onClearUpdateError = vi.fn()

    const tree = SidebarFooter({
      sidebarOpen: true,
      updateAvailable: true,
      latestVersion: '2.4.0',
      updateAction: { phase: 'error', error: 'npm install failed' },
      onConfirmUpdate,
      onOpenUpdate,
      onClearUpdateError,
      onOpenSettings: vi.fn(),
    })

    const elements = collectElements(tree)
    const alertBox = elements.find((el) => el.props.role === 'alert')
    expect(alertBox).toBeDefined()
    expect(textContent(alertBox)).toContain('npm install failed')

    const buttons = elements.filter((el) => el.type === 'button')
    const retry = buttons.find((el) => el.props.onClick === onConfirmUpdate)
    ;(retry?.props.onClick as () => void)()
    expect(onConfirmUpdate).toHaveBeenCalledOnce()
    expect(buttons.find((el) => el.props.onClick === onOpenUpdate)).toBeDefined()
    expect(buttons.find((el) => el.props.onClick === onClearUpdateError)).toBeDefined()
  })
})
