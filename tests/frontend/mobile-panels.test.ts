// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api, Model } from '@earendil-works/pi-ai'
import { SidebarHeaderNav } from '@/components/sidebar/chat-sidebar/SidebarHeaderNav'
import { useMobileSidebarEdgeSwipe } from '@/hooks/useMobileSidebar'
import { closeComposerModelMenu, openCustomOnlyModelSelector } from '@/lib/custom-model-selector'
import { useUIStore } from '@/stores/ui-store'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

function touch(target: EventTarget, type: string, clientX: number, clientY: number) {
  const point = { clientX, clientY }
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { touches: type === 'touchend' || type === 'touchcancel' ? [] : [point], changedTouches: [point] })
  target.dispatchEvent(event)
  return event
}

function pointer(target: EventTarget, type: string, clientY: number, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, clientY })
  Object.assign(event, { pointerId })
  target.dispatchEvent(event)
}

function Drawer() {
  useMobileSidebarEdgeSwipe(true)
  return createElement('div', { className: 'quickforge-mobile-drawer-panel' })
}

function mount(node: React.ReactElement) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(node))
  return { host, unmount: () => act(() => root.unmount()) }
}

function openModels() {
  vi.stubGlobal('innerWidth', 390)
  const model = { id: 'one', provider: 'provider', reasoning: true } as Model<Api>
  const onSelect = vi.fn()
  openCustomOnlyModelSelector(model, [model], onSelect, undefined, { thinkingLevel: 'medium', onThinkingLevelChange: vi.fn() })
  const sheet = document.querySelector<HTMLElement>('.quickforge-model-sheet')!
  const item = sheet.querySelector<HTMLElement>('.quickforge-model-menu-item')!
  const list = sheet.querySelector<HTMLElement>('.quickforge-model-sheet-model-list')!
  return { sheet, item, list, onSelect }
}

afterEach(() => {
  closeComposerModelMenu()
  document.body.replaceChildren()
  useUIStore.setState({ mobileSidebarOpen: false })
  vi.unstubAllGlobals()
})

describe('移动抽屉', () => {
  it('搜索框打开已有搜索，新对话和模式切换仍然独立可用', () => {
    const onOpenSearch = vi.fn()
    const onStartNewDefaultChat = vi.fn()
    const onToggleBotMode = vi.fn()
    const { host, unmount } = mount(createElement(SidebarHeaderNav, {
      sidebarOpen: true, isMobile: true, botMode: false, onOpenSearch, onStartNewDefaultChat, onToggleBotMode,
      onToggleSidebar: vi.fn(), onStartNewBot: vi.fn(), onOpenAgents: vi.fn(), onOpenScheduledTasks: vi.fn(),
      onOpenMcp: vi.fn(), onOpenGlobalSkills: vi.fn(),
    }))
    try {
      const search = host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!
      expect(search.textContent).toBe('searchDialog')
      search.click()
      expect(onOpenSearch).toHaveBeenCalledOnce()
      expect(onStartNewDefaultChat).not.toHaveBeenCalled()
      host.querySelector<HTMLButtonElement>('[aria-label="startNewChat"]')!.click()
      expect(onStartNewDefaultChat).toHaveBeenCalledOnce()
      host.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.click()
      expect(onToggleBotMode).not.toHaveBeenCalled()
      host.querySelector<HTMLButtonElement>('[aria-pressed="false"]')!.click()
      expect(onToggleBotMode).toHaveBeenCalledOnce()
    } finally {
      unmount()
    }
  })

  it('左滑跟手，纵向起手不抢滚动；取消、短拖和卸载都清除位移', () => {
    useUIStore.setState({ mobileSidebarOpen: true })
    const { host, unmount } = mount(createElement(Drawer))
    const panel = host.firstElementChild as HTMLElement
    try {
      touch(panel, 'touchstart', 200, 100)
      touch(panel, 'touchmove', 195, 125)
      touch(panel, 'touchmove', 80, 126)
      touch(panel, 'touchend', 80, 126)
      expect(useUIStore.getState().mobileSidebarOpen).toBe(true)
      for (const [end, x] of [['touchend', 164], ['touchcancel', 80]] as const) {
        touch(panel, 'touchstart', 200, 100)
        touch(panel, 'touchmove', x, 104)
        expect(panel.style.translate).toBe(`${x - 200}px 0`)
        touch(panel, end, x, 104)
        expect(panel.style.translate).toBe('')
        expect(useUIStore.getState().mobileSidebarOpen).toBe(true)
      }
      touch(panel, 'touchstart', 200, 100)
      touch(panel, 'touchmove', 90, 104)
      expect(panel.dataset.dragging).toBe('true')
    } finally {
      unmount()
    }
    expect(panel.style.translate).toBe('')
    expect(panel.dataset.dragging).toBeUndefined()
    touch(window, 'touchend', 90, 104)
    expect(useUIStore.getState().mobileSidebarOpen).toBe(true)
  })
})

describe('移动模型面板', () => {
  it('标题与把手可下拉，忽略其他指针，取消或拉回原位不关闭', () => {
    const { sheet } = openModels()
    const header = sheet.querySelector('.quickforge-model-sheet-title')!
    pointer(header, 'pointerdown', 120)
    pointer(window, 'pointermove', 244)
    expect(sheet.style.translate).toBe('0 124px')
    pointer(window, 'pointerup', 244, 2)
    expect(sheet.dataset.dragging).toBe('true')
    pointer(window, 'pointercancel', 244)
    expect(sheet.style.translate).toBe('')
    pointer(header, 'pointerdown', 120)
    pointer(window, 'pointermove', 244)
    pointer(window, 'pointermove', 110)
    pointer(window, 'pointerup', 110)
    expect(sheet.isConnected).toBe(true)
    pointer(sheet.querySelector('.quickforge-model-sheet-drag-zone')!, 'pointerdown', 120)
    pointer(window, 'pointermove', 244)
    pointer(window, 'pointerup', 244)
    expect(sheet.isConnected).toBe(false)
  })

  it('列表惯性滚动期间不触发下拉和选中，关闭按钮仅在点击时生效', () => {
    const { sheet, item, list, onSelect } = openModels()
    list.dispatchEvent(new Event('scroll'))
    pointer(item, 'pointerdown', 120)
    touch(item, 'touchstart', 10, 120)
    expect(touch(item, 'touchmove', 10, 230).defaultPrevented).toBe(false)
    touch(item, 'touchend', 10, 230)
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 120 }))
    expect(onSelect).not.toHaveBeenCalled()
    const close = sheet.querySelector<HTMLButtonElement>('.quickforge-model-sheet-close')!
    pointer(close, 'pointerdown', 120)
    expect(sheet.isConnected).toBe(true)
    close.click()
    expect(sheet.isConnected).toBe(false)
  })

  it('仅在列表起始位置下拉收起；普通滚动、思考滑杆、回弹不误选模型', () => {
    const { sheet, item, list, onSelect } = openModels()
    const track = sheet.querySelector('.quickforge-model-thinking-track')!
    list.scrollTop = 50
    for (const target of [item, track]) {
      touch(target, 'touchstart', 10, 120)
      list.scrollTop = 0
      expect(touch(target, 'touchmove', 10, 230).defaultPrevented).toBe(false)
      touch(target, 'touchend', 10, 230)
      expect(sheet.isConnected).toBe(true)
    }
    pointer(item, 'pointerdown', 120)
    touch(item, 'touchstart', 10, 120)
    expect(touch(item, 'touchmove', 10, 160).defaultPrevented).toBe(true)
    touch(item, 'touchend', 10, 160)
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 120 }))
    expect(onSelect).not.toHaveBeenCalled()
    expect(sheet.style.translate).toBe('')
    pointer(item, 'pointerdown', 120)
    touch(item, 'touchstart', 10, 120)
    touch(item, 'touchmove', 10, 230)
    touch(item, 'touchend', 10, 230)
    expect(sheet.isConnected).toBe(false)
    expect(onSelect).not.toHaveBeenCalled()
  })
})
