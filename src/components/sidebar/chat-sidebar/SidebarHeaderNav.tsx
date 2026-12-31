import { BookOpen, Bot, CalendarClock, MessageSquarePlus, PanelLeft, Search, Server, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { QuickForgeBrandIcon } from '@/components/brand-icon'
import { t } from '@/lib/i18n'
import { LanHostCollapsedDot, LanHostSwitcher } from './LanHostSwitcher'
import {
  iconButtonClass,
  iconSlotClass,
  inactiveRowClass,
  sidebarHoverBgClass,
  sidebarRowClass,
  sidebarSessionTitleClass,
} from './sidebar-classes'

/** 侧栏顶部：品牌 icon（点击切换侧栏开合）+ 局域网主机切换 + 收起按钮（仅展开态）+ 新对话、搜索、定时任务、技能、MCP、智能体入口。 */
export function SidebarHeaderNav({
  sidebarOpen,
  isMobile = false,
  onToggleSidebar,
  onStartNewDefaultChat,
  onOpenSearch,
  onOpenScheduledTasks,
  onOpenGlobalSkills,
  onOpenMcp,
  onOpenAgents,
}: {
  sidebarOpen: boolean
  isMobile?: boolean
  onToggleSidebar: () => void
  onStartNewDefaultChat: () => void
  onOpenSearch: () => void
  onOpenScheduledTasks: () => void
  onOpenGlobalSkills: () => void
  onOpenMcp: () => void
  onOpenAgents: () => void
}) {
  const rowClass = sidebarRowClass(sidebarOpen)
  const sessionTitleClass = sidebarSessionTitleClass

  if (isMobile) {
    return (
      <div className="shrink-0 px-3 pt-2.5 pb-2">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
            <QuickForgeBrandIcon className="size-5 shrink-0" />
            <span className="truncate text-sm font-semibold tracking-tight text-foreground">QuickForge</span>
          </div>
          <button
            type="button"
            className={cn(iconButtonClass, 'quickforge-mobile-glass-btn inline-flex size-[44px] shrink-0 items-center justify-center')}
            onClick={onToggleSidebar}
            aria-label={t('close')}
            title={t('close')}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            className="quickforge-mobile-drawer-search flex min-h-[44px] min-w-0 flex-1 items-center gap-2 px-3.5 text-base text-muted-foreground"
            onClick={onOpenSearch}
            aria-label={t('searchDialog')}
            aria-haspopup="dialog"
          >
            <Search className="size-4 shrink-0" />
            <span className="truncate">{t('searchDialog')}</span>
          </button>
          <button
            type="button"
            className="quickforge-mobile-drawer-action inline-flex size-[44px] shrink-0 items-center justify-center text-foreground"
            onClick={onStartNewDefaultChat}
            aria-label={t('startNewChat')}
            title={t('startNewChat')}
          >
            <MessageSquarePlus className="size-5" />
          </button>
        </div>
        <div className="mt-1.5">
          <LanHostSwitcher sidebarOpen variant="mobile" />
        </div>
      </div>
    )
  }

  return (
    <div className="shrink-0 px-3 pt-3 pb-1">
      <div className={cn('flex w-full items-center gap-1.5 py-1.5', sidebarOpen ? 'px-2' : 'justify-center px-0')}>
        {sidebarOpen ? (
          <>
            <button
              type="button"
              className={cn(iconSlotClass, sidebarHoverBgClass)}
              onClick={onToggleSidebar}
              aria-label={t('toggleSidebar')}
              aria-expanded={sidebarOpen}
              title={t('toggleSidebar')}
            >
              <QuickForgeBrandIcon className="size-5 shrink-0" />
            </button>
            <LanHostSwitcher sidebarOpen={sidebarOpen} variant="header" />
            <button
              type="button"
              className={cn(iconButtonClass, 'ml-auto inline-flex items-center justify-center')}
              onClick={onToggleSidebar}
              aria-label={t('toggleSidebar')}
              aria-expanded={sidebarOpen}
              title={t('toggleSidebar')}
            >
              <PanelLeft className="size-4" />
            </button>
          </>
        ) : (
          <div className="flex w-full flex-col items-center gap-1">
            <button
              type="button"
              className={cn(iconButtonClass, 'relative inline-flex items-center justify-center')}
              onClick={onToggleSidebar}
              aria-label={t('toggleSidebar')}
              aria-expanded={sidebarOpen}
              title={t('toggleSidebar')}
            >
              <QuickForgeBrandIcon className="size-5 shrink-0" />
              <LanHostCollapsedDot />
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        className={cn(rowClass, 'w-full', sidebarOpen ? 'mt-1' : 'mt-4', inactiveRowClass)}
        onClick={onStartNewDefaultChat}
        aria-label={t('startNewChat')}
        title={t('startNewChat')}
      >
        <span className={iconSlotClass}>
          <MessageSquarePlus className="size-4" />
        </span>
        {sidebarOpen ? <span className={sessionTitleClass}>{t('startNewChat')}</span> : null}
      </button>
      <button
        type="button"
        className={cn(rowClass, 'w-full', inactiveRowClass)}
        onClick={onOpenSearch}
        aria-label={t('search')}
      >
        <span className={iconSlotClass}>
          <Search className="size-4" />
        </span>
        {sidebarOpen ? <span className={sessionTitleClass}>{t('search')}</span> : null}
      </button>
      <button
        type="button"
        className={cn(rowClass, 'w-full', inactiveRowClass)}
        onClick={onOpenScheduledTasks}
        aria-label={t('scheduledTasks')}
        title={t('scheduledTasks')}
      >
        <span className={iconSlotClass}>
          <CalendarClock className="size-4" />
        </span>
        {sidebarOpen ? <span className={sessionTitleClass}>{t('scheduledTasks')}</span> : null}
      </button>
      <button
        type="button"
        className={cn(rowClass, 'w-full', inactiveRowClass)}
        onClick={onOpenGlobalSkills}
        aria-label={t('manageGlobalSkills')}
        title={t('manageGlobalSkills')}
      >
        <span className={iconSlotClass}>
          <BookOpen className="size-4" />
        </span>
        {sidebarOpen ? <span className={sessionTitleClass}>{t('skills')}</span> : null}
      </button>
      <button
        type="button"
        className={cn(rowClass, 'w-full', inactiveRowClass)}
        onClick={onOpenMcp}
        aria-label={t('mcpServers')}
        title={t('mcpServers')}
      >
        <span className={iconSlotClass}>
          <Server className="size-4" />
        </span>
        {sidebarOpen ? <span className={sessionTitleClass}>{t('mcpServers')}</span> : null}
      </button>
      <button
        type="button"
        className={cn(rowClass, 'w-full', inactiveRowClass)}
        onClick={onOpenAgents}
        aria-label={t('agentsTab')}
        title={t('agentsTab')}
      >
        <span className={iconSlotClass}>
          <Bot className="size-4" />
        </span>
        {sidebarOpen ? <span className={sessionTitleClass}>{t('agentsTab')}</span> : null}
      </button>
    </div>
  )
}
