// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsSelect } from '@/components/settings/SettingsSelect'
import { SettingsWorkspacePage } from '@/components/settings/SettingsWorkspacePage'
import { useRegisterMobileSettingsSubNav } from '@/components/settings/mobile-settings-subnav'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/react-settings-tabs', () => ({
  ReactSettingsTabContent: ({ tabKey }: { tabKey: string }) => createElement('div', { 'data-testid': `tab-${tabKey}` }, tabKey),
}))

function SubNavHarness({ title, onBack }: { title: string | null; onBack: (() => void) | null }) {
  useRegisterMobileSettingsSubNav(title, onBack)
  return null
}

function stubMobileMatchMedia(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && query.includes('767px'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

describe('Mobile settings UX & responsive adaptation', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('renders a single mobile header title pill and lets sub-detail views own the top-left back button', () => {
    const onWorkspaceBack = vi.fn()
    const onSubBack = vi.fn()

    act(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(SettingsWorkspacePage, { initialTab: 'customModels', onBack: onWorkspaceBack }),
          createElement(SubNavHarness, { title: null, onBack: null }),
        ),
      )
    })

    const pills = container.querySelectorAll('.quickforge-mobile-settings-title-pill')
    expect(pills).toHaveLength(1)
    expect(pills[0]?.textContent).toBe('settings')

    // 进入「模型与提供商」二级页
    const customModelsRow = Array.from(container.querySelectorAll<HTMLButtonElement>('.quickforge-settings-mobile-list-item'))
      .find((btn) => btn.textContent?.includes('customModels'))!
    act(() => customModelsRow.click())
    expect(container.querySelectorAll('.quickforge-mobile-settings-title-pill')).toHaveLength(1)
    expect(container.querySelector('.quickforge-mobile-settings-title-pill')?.textContent).toBe('customModels')

    // 子页注册「提供商详情」标题与返回回调
    act(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(SettingsWorkspacePage, { initialTab: 'customModels', onBack: onWorkspaceBack }),
          createElement(SubNavHarness, { title: 'DeepSeek', onBack: onSubBack }),
        ),
      )
    })
    expect(container.querySelector('.quickforge-mobile-settings-title-pill')?.textContent).toBe('DeepSeek')

    const headerBack = container.querySelector<HTMLButtonElement>('header button.quickforge-mobile-glass-btn')!
    expect(headerBack.getAttribute('aria-label')).toBe('back')
    act(() => headerBack.click())
    expect(onSubBack).toHaveBeenCalledTimes(1)
    expect(onWorkspaceBack).not.toHaveBeenCalled()

    // 子页退出卸载后，顶栏恢复为 Tab 标题，点击返回才退回设置首页
    act(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(SettingsWorkspacePage, { initialTab: 'customModels', onBack: onWorkspaceBack }),
        ),
      )
    })
    expect(container.querySelector('.quickforge-mobile-settings-title-pill')?.textContent).toBe('customModels')
    expect(headerBack.getAttribute('aria-label')).toBe('backToSettings')
    act(() => headerBack.click())
    expect(container.querySelector('.quickforge-mobile-settings-title-pill')?.textContent).toBe('settings')
  })

  it('opens SettingsSelect inside MobileBottomSheet on mobile viewports with search and selection', () => {
    stubMobileMatchMedia(true)
    const onChange = vi.fn()

    act(() => {
      root.render(
        createElement(SettingsSelect, {
          value: 'zh',
          label: 'language',
          searchable: true,
          searchPlaceholder: 'search',
          noResultsLabel: 'empty',
          options: [
            { value: 'zh', label: '中文' },
            { value: 'en', label: 'English' },
          ],
          onChange,
        }),
      )
    })

    const trigger = container.querySelector<HTMLButtonElement>('[role="combobox"]')!
    act(() => trigger.click())

    expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()
    expect(document.body.querySelector('.quickforge-settings-select-menu')).toBeNull()

    const options = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'))
    expect(options).toHaveLength(2)
    act(() => options[1]!.click())

    expect(onChange).toHaveBeenCalledWith('en')
    expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()
  })
})
