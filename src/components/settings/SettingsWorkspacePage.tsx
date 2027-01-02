import {
  Archive,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  ChevronRight,
  Database,
  GitFork,
  Globe2,
  Info,
  Palette,
  Puzzle,
  Search,
  Server,
  SlidersHorizontal,
  SquareTerminal,
  Webhook,
  X,
  type LucideIcon,
} from 'lucide-react'
import { cloneElement, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { useMobileSettingsSubNav } from '@/components/settings/mobile-settings-subnav'
import { createSettingsTabs, type SettingsInitialTab } from '@/lib/settings-tabs'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useUIStore } from '@/stores/ui-store'

type SettingsWorkspacePageProps = {
  initialTab: SettingsInitialTab
  customProvider?: string
  needsModelSetup?: boolean
  onBack: () => void
}

type SettingsRegistry = ReturnType<typeof createSettingsTabs>
type SettingsNavItem = SettingsRegistry['items'][number]

const SETTINGS_TAB_ICONS = {
  defaults: SlidersHorizontal,
  appearance: Palette,
  memory: Brain,
  network: Globe2,
  sshHosts: Server,
  customModels: Database,
  agents: Bot,
  skills: BookOpen,
  mcp: Server,
  plugins: Puzzle,
  hooks: Webhook,
  scheduledTasks: CalendarClock,
  projectCommands: SquareTerminal,
  worktree: GitFork,
  data: Archive,
  about: Info,
} satisfies Record<SettingsInitialTab, LucideIcon>

const STATE_PRESERVING_TAB_KEYS = new Set<SettingsInitialTab>([
  'customModels',
  'defaults',
  'data',
  'network',
  'about',
])

const MOBILE_CORE_SETTINGS_TABS: readonly SettingsInitialTab[] = [
  'defaults',
  'appearance',
  'customModels',
  'network',
]

const SETTINGS_SEARCH_INPUT_PROPS = {
  type: 'text',
  name: 'qf-settings-search',
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
} as const

export function SettingsWorkspacePage({ initialTab, customProvider, needsModelSetup, onBack }: SettingsWorkspacePageProps) {
  const settings = useMemo(
    () => createSettingsTabs(customProvider, { needsModelSetup, onFinishModelSetup: onBack }),
    [customProvider, needsModelSetup, onBack],
  )
  const defaultTabIndex = Math.max(0, settings.indexOf(initialTab))
  const [selectedTabIndex, setSelectedTabIndex] = useState<number | undefined>()
  const [mobileDetail, setMobileDetail] = useState<number | null>(() => (
    needsModelSetup && initialTab === 'customModels' ? defaultTabIndex : null
  ))
  const [searchQuery, setSearchQuery] = useState('')
  const mobileSubNav = useMobileSettingsSubNav()
  const activeTabIndex = selectedTabIndex ?? defaultTabIndex
  const activeItem = settings.items[activeTabIndex] ?? settings.items[0]
  const activeDescription = activeItem?.getDescription?.()
  const ActiveIcon = activeItem ? SETTINGS_TAB_ICONS[activeItem.key] : undefined
  const aboutItem = settings.about
  const aboutIndex = aboutItem ? settings.items.indexOf(aboutItem) : -1

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const groupLabelFor = (groupKey: string | undefined) => settings.groups.find((group) => group.key === groupKey)?.getLabel() ?? ''
  const matchesSearch = (item: SettingsNavItem) => {
    if (!normalizedQuery) return true
    return [item.getTabName(), item.getDescription?.() ?? '', item.keywords, groupLabelFor(item.group)]
      .join(' ')
      .toLowerCase()
      .includes(normalizedQuery)
  }
  const visibleGroups = settings.groups
    .map((group) => ({ key: group.key, getLabel: group.getLabel, items: group.items.filter(matchesSearch) }))
    .filter((group) => group.items.length > 0)
  const mobileCoreItems = MOBILE_CORE_SETTINGS_TABS
    .map((key) => settings.items.find((item) => item.key === key))
    .filter((item): item is SettingsNavItem => Boolean(item && matchesSearch(item)))
  const aboutVisible = Boolean(aboutItem && matchesSearch(aboutItem))
  const hasNoResults = Boolean(normalizedQuery) && visibleGroups.length === 0 && !aboutVisible

  const [visitedStatePreservingTabs, setVisitedStatePreservingTabs] = useState<ReadonlySet<SettingsInitialTab>>(() => new Set())
  const activeKey = activeItem?.key
  const activeStatePreservingTabKey = activeKey && STATE_PRESERVING_TAB_KEYS.has(activeKey) ? activeKey : undefined
  if (activeStatePreservingTabKey && !visitedStatePreservingTabs.has(activeStatePreservingTabKey)) {
    setVisitedStatePreservingTabs(new Set([...visitedStatePreservingTabs, activeStatePreservingTabKey]))
  }

  const contentRef = useRef<HTMLElement>(null)
  const [showToTop, setShowToTop] = useState(false)
  useEffect(() => {
    contentRef.current?.scrollTo?.({ top: 0 })
  }, [activeTabIndex, mobileDetail, mobileSubNav?.title])

  const selectTab = (index: number) => {
    setSelectedTabIndex(index)
    setSearchQuery('')
  }
  const selectMobileTab = (index: number) => {
    setSelectedTabIndex(index)
    setSearchQuery('')
    setMobileDetail(index)
  }

  const settingsTabRequest = useUIStore((s) => s.settingsTabRequest)
  useEffect(() => {
    const request = settingsTabRequest
    if (!request) return
    useUIStore.getState().clearSettingsTabRequest()
    const index = settings.indexOf(request.tab)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (index >= 0) selectMobileTab(index)
  }, [settingsTabRequest, settings])
  const clearSearch = () => setSearchQuery('')

  const renderDesktopNavItem = (item: SettingsNavItem, index: number) => {
    const active = index === activeTabIndex
    const Icon = SETTINGS_TAB_ICONS[item.key]
    return (
      <button
        key={item.key}
        type="button"
        className={cn(
          'group relative flex w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg border px-2 py-1.5 text-left text-sm leading-5 transition-[background-color,color,border-color,box-shadow] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)',
          active
            ? 'border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-[var(--quickforge-sidebar-active-bg)] font-medium text-foreground shadow-[0_1px_2px_rgb(15_23_42_/_0.045)]'
            : 'border-transparent text-[color-mix(in_oklab,var(--foreground)_78%,transparent)] hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
        )}
        onClick={() => selectTab(index)}
        aria-current={active ? 'page' : undefined}
      >
        <span className="inline-flex size-5 shrink-0 items-center justify-center transition-colors">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <span className="truncate">{item.getTabName()}</span>
      </button>
    )
  }

  const renderMobileNavItem = (item: SettingsNavItem, index: number) => {
    const Icon = SETTINGS_TAB_ICONS[item.key]
    return (
      <button
        key={item.key}
        type="button"
        className="quickforge-settings-mobile-list-item"
        onClick={() => selectMobileTab(index)}
      >
        <span className="quickforge-settings-mobile-list-icon">
          <Icon className="size-4 shrink-0" aria-hidden="true" />
        </span>
        <span className="quickforge-settings-mobile-list-label">{item.getTabName()}</span>
        <ChevronRight className="quickforge-settings-mobile-list-chevron size-4 shrink-0" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="flex h-screen min-h-0 supports-[height:100dvh]:h-dvh bg-[var(--quickforge-sidebar-bg)] text-foreground">
      <aside className="relative z-10 hidden w-60 shrink-0 overflow-hidden bg-[var(--quickforge-sidebar-bg)] md:flex md:min-h-0 md:flex-col">
        <div className="shrink-0 px-3 pb-2 pt-3">
          <button
            type="button"
            className="group relative flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-lg px-2 py-1.5 text-left text-[color-mix(in_oklab,var(--foreground)_82%,transparent)] transition-[background-color,color] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground"
            onClick={onBack}
            aria-label={t('backToWorkspace')}
          >
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full transition-colors">
              <ArrowLeft className="size-4" />
            </span>
            <span className="truncate text-sm leading-5">{t('backToWorkspace')}</span>
          </button>
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              {...SETTINGS_SEARCH_INPUT_PROPS}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') clearSearch()
              }}
              placeholder={t('searchSettings')}
              aria-label={t('searchSettings')}
              className="h-8 w-full rounded-lg border border-transparent bg-[var(--quickforge-sidebar-hover-bg)] pl-8 pr-7 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:bg-background"
            />
            {searchQuery
              ? (
                <button
                  type="button"
                  className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
                  onClick={clearSearch}
                  aria-label={t('clearSearch')}
                >
                  <X className="size-3.5" />
                </button>
              )
              : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2">
          <nav className="space-y-1" aria-label={t('settings')}>
            {hasNoResults
              ? <div className="px-2 py-6 text-center text-xs text-muted-foreground">{t('noMatchingSettings')}</div>
              : null}
            {visibleGroups.map((group) => (
              <div key={group.key} className="pb-4 last:pb-0">
                <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{group.getLabel()}</div>
                <div className="space-y-1">
                  {group.items.map((item) => renderDesktopNavItem(item, settings.items.indexOf(item)))}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {aboutItem && aboutVisible
          ? (
            <div className="shrink-0 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-2">
              {renderDesktopNavItem(aboutItem, aboutIndex)}
            </div>
          )
          : null}
      </aside>

      <main className="quickforge-mobile-main-shell relative flex min-w-0 flex-1 flex-col bg-[var(--quickforge-main-bg)] md:overflow-hidden md:rounded-tl-2xl md:border-l md:border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)]">
        <header className="quickforge-mobile-safe-header flex h-14 shrink-0 items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 pr-4 md:px-5">
          <Button
            variant="ghost"
            size="icon"
            className="quickforge-mobile-glass-btn size-[44px] shrink-0 md:hidden"
            onClick={() => {
              if (mobileDetail !== null && mobileSubNav) {
                mobileSubNav.onBack()
                return
              }
              if (mobileDetail === null) {
                onBack()
                return
              }
              setMobileDetail(null)
            }}
            aria-label={mobileDetail === null ? t('backToWorkspace') : (mobileSubNav ? t('back') : t('backToSettings'))}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <div className="quickforge-mobile-settings-header-title min-w-0 flex-1">
            {/* Mobile title pill: single active label (settings home / tab / sub-detail) */}
            <div className="quickforge-mobile-settings-title-pill flex min-w-0 items-center gap-2 md:hidden">
              {mobileDetail === null
                ? <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />
                : (!mobileSubNav && ActiveIcon ? <ActiveIcon className="size-4 shrink-0" aria-hidden="true" /> : null)}
              <div className="min-w-0 truncate text-sm font-medium">
                {mobileDetail === null ? t('settings') : (mobileSubNav?.title ?? activeItem?.getTabName())}
              </div>
            </div>
            {/* Desktop header title: unchanged */}
            <div className="hidden min-w-0 items-center gap-2 md:flex">
              {ActiveIcon ? <ActiveIcon className="size-4 shrink-0" aria-hidden="true" /> : null}
              <div className="min-w-0 truncate text-sm font-medium">{activeItem?.getTabName()}</div>
              {activeDescription ? <InfoTip label={activeDescription} /> : null}
            </div>
          </div>
          <span className="size-[40px] shrink-0 md:hidden" aria-hidden="true" />
        </header>

        <div className={cn('flex min-h-0 flex-1 flex-col md:hidden', mobileDetail !== null && 'hidden')}>
          <div className="quickforge-settings-mobile-list">
            <nav className="flex flex-col gap-3.5" aria-label={t('settings')}>
              {mobileCoreItems.length > 0 ? (
                <div className="quickforge-settings-mobile-list-card">
                  {mobileCoreItems.map((item) => renderMobileNavItem(item, settings.items.indexOf(item)))}
                </div>
              ) : null}
              {aboutItem && aboutVisible
                ? (
                  <div className="quickforge-settings-mobile-list-card">
                    {renderMobileNavItem(aboutItem, aboutIndex)}
                  </div>
                )
                : null}
            </nav>
          </div>
        </div>

        <section
          ref={contentRef}
          onScroll={() => setShowToTop((contentRef.current?.scrollTop ?? 0) > 160)}
          className={cn('quickforge-settings-content-scroll min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7', mobileDetail === null && 'hidden md:block')}
        >
          <div className={cn('mx-auto flex min-h-full w-full flex-col', activeKey === 'customModels' ? 'max-w-[72rem]' : 'max-w-5xl')}>
            {activeItem ? (
              <div className="quickforge-settings-tab-host min-h-0 flex-1">
                {settings.items.map((item) => {
                  const isActive = item.key === activeItem.key
                  if (STATE_PRESERVING_TAB_KEYS.has(item.key)) {
                    if (!isActive && !visitedStatePreservingTabs.has(item.key)) return null
                    return (
                      <div key={item.key} hidden={!isActive}>
                        {cloneElement(item.content, { active: isActive })}
                      </div>
                    )
                  }
                  return isActive ? item.content : null
                })}
              </div>
            ) : null}
          </div>
        </section>
        <button
          type="button"
          onClick={() => contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label={t('backToTop')}
          className={cn(
            'quickforge-mobile-back-to-top absolute bottom-[max(1.25rem,var(--qf-safe-bottom))] right-4 z-20 flex size-[44px] items-center justify-center rounded-full border-[0.5px] border-[color-mix(in_oklab,var(--border)_65%,transparent)] bg-[var(--background)] shadow-[0_10px_24px_-16px_rgb(15_23_42_/_0.55)] transition-opacity duration-(--quickforge-dur-fast) md:hidden',
            showToTop ? 'opacity-100' : 'pointer-events-none opacity-0',
            mobileDetail === null && 'hidden',
          )}
        >
          <ArrowUp className="size-4" />
        </button>
      </main>
    </div>
  )
}
