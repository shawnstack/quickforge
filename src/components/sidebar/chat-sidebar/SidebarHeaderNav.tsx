import { BookOpen, Bot, CalendarClock, MessageSquare, MessageSquarePlus, PanelLeft, PanelLeftOpen, Plus, Search, Server, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { QuickForgeBrandIcon } from '@/components/brand-icon'
import { t } from '@/lib/i18n'
import { BotMascot } from '../../bots/mascot/BotMascot'
import { useUIStore } from '@/stores/ui-store'
import {
  iconButtonClass,
  iconSlotClass,
  inactiveRowClass,
  modeSwitcherOptionActiveClass,
  modeSwitcherOptionClass,
  modeSwitcherOptionIdleClass,
  modeSwitcherTrackClass,
  sidebarHoverBgClass,
  sidebarRowClass,
  sidebarSessionTitleClass,
} from './sidebar-classes'

/** 侧栏顶部：logo（点击开工作台）/ 开合按钮 + 「对话 / BOT」模式切换 + 新对话、搜索、定时任务、技能、MCP、Agents 入口。 */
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
  botMode,
  onToggleBotMode,
  onStartNewBot,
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
  botMode: boolean
  onToggleBotMode: () => void
  onStartNewBot: () => void
}) {
  const rowClass = sidebarRowClass(sidebarOpen)
  const sessionTitleClass = sidebarSessionTitleClass
  const setWorkbenchOpen = useUIStore((s) => s.setWorkbenchOpen)
  const selectMode = (next: 'chat' | 'bot') => {
    const alreadyActive = next === 'bot' ? botMode : !botMode
    if (alreadyActive) return
    onToggleBotMode()
  }

  if (isMobile) {
    return (
      <div className="shrink-0 px-3 pt-2.5 pb-2">
        <div className="flex items-center gap-2">
          <div className={cn(modeSwitcherTrackClass, 'mt-0 min-w-0 flex-1')} role="group" aria-label={t('modeSwitcherLabel')}>
            <button
              type="button"
              className={cn(
                modeSwitcherOptionClass,
                'h-8',
                botMode ? modeSwitcherOptionIdleClass : modeSwitcherOptionActiveClass,
              )}
              onClick={() => selectMode('chat')}
              aria-pressed={!botMode}
            >
              <MessageSquare className="size-3.5 shrink-0" />
              <span className="truncate">{t('chatModeLabel')}</span>
            </button>
            <button
              type="button"
              className={cn(
                modeSwitcherOptionClass,
                'h-8',
                botMode ? modeSwitcherOptionActiveClass : modeSwitcherOptionIdleClass,
              )}
              onClick={() => selectMode('bot')}
              aria-pressed={botMode}
            >
              <BotMascot size={18} look={{ animated: false }} className="shrink-0" />
              <span className="truncate">{t('botModeLabel')}</span>
            </button>
          </div>
          <button
            type="button"
            className={cn(iconButtonClass, 'inline-flex size-9 shrink-0 items-center justify-center')}
            onClick={onToggleSidebar}
            aria-label={t('close')}
            title={t('close')}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-2 flex items-center gap-1.5">
          {botMode ? (
            <button
              type="button"
              className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--border)_70%,transparent)] bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted"
              onClick={onStartNewBot}
              aria-label={t('newBot')}
            >
              <Plus className="size-4 shrink-0" />
              <span className="truncate">{t('newBot')}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[color-mix(in_oklab,var(--border)_70%,transparent)] bg-background px-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                onClick={onStartNewDefaultChat}
                aria-label={t('startNewChat')}
              >
                <MessageSquarePlus className="size-4 shrink-0" />
                <span className="truncate">{t('startNewChat')}</span>
              </button>
              <button
                type="button"
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-[color-mix(in_oklab,var(--border)_70%,transparent)] bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={onOpenSearch}
                aria-label={t('search')}
                title={t('search')}
              >
                <Search className="size-4" />
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="shrink-0 px-3 pt-3 pb-1">
      <div className={cn(rowClass, 'w-full')}>
        {sidebarOpen ? (
          <>
            <button
              type="button"
              className={cn(iconSlotClass, sidebarHoverBgClass)}
              onClick={() => setWorkbenchOpen(true)}
              aria-label={t('workbenchTitle')}
              title={t('workbenchTitle')}
            >
              <QuickForgeBrandIcon className="size-5 shrink-0" />
            </button>
            <button
              type="button"
              className={cn(iconButtonClass, 'ml-auto inline-flex items-center justify-center')}
              onClick={onToggleSidebar}
              aria-label={t('toggleSidebar')}
              title={t('toggleSidebar')}
            >
              <PanelLeft className="size-4" />
            </button>
          </>
        ) : (
          <div className="flex w-full flex-col items-center gap-1">
            <button
              type="button"
              className={cn(iconButtonClass, 'inline-flex items-center justify-center')}
              onClick={() => setWorkbenchOpen(true)}
              aria-label={t('workbenchTitle')}
              title={t('workbenchTitle')}
            >
              <QuickForgeBrandIcon className="size-5 shrink-0" />
            </button>
            <button
              type="button"
              className={cn(iconButtonClass, 'inline-flex items-center justify-center')}
              onClick={onToggleSidebar}
              aria-label={t('toggleSidebar')}
              title={t('toggleSidebar')}
            >
              <PanelLeftOpen className="size-4" />
            </button>
          </div>
        )}
      </div>
      {sidebarOpen ? (
        <div className={modeSwitcherTrackClass} role="group" aria-label={t('modeSwitcherLabel')}>
          <button
            type="button"
            className={cn(
              modeSwitcherOptionClass,
              botMode ? modeSwitcherOptionIdleClass : modeSwitcherOptionActiveClass,
            )}
            onClick={() => selectMode('chat')}
            aria-pressed={!botMode}
          >
            <MessageSquare className="size-3.5 shrink-0" />
            <span className="truncate">{t('chatModeLabel')}</span>
          </button>
          <button
            type="button"
            className={cn(
              modeSwitcherOptionClass,
              botMode ? modeSwitcherOptionActiveClass : modeSwitcherOptionIdleClass,
            )}
            onClick={() => selectMode('bot')}
            aria-pressed={botMode}
          >
            {/* 模式切换的「Bot」：用吉祥物本尊（默认墨黑 look；球体只占 viewBox 约 59%，
                18px 的视觉大小才追平旁边 14px 线框图标，不再与「智能体」入口的
                Bot 机器人图标撞形）。「对话」仍是 lucide MessageSquare。 */}
            <BotMascot size={18} look={{ animated: false }} className="shrink-0" />
            <span className="truncate">{t('botModeLabel')}</span>
          </button>
        </div>
      ) : null}
      {botMode ? (
        <button
          type="button"
          className={cn(rowClass, 'w-full', sidebarOpen ? 'mt-1' : 'mt-4', inactiveRowClass)}
          onClick={onStartNewBot}
          aria-label={t('newBot')}
          title={t('newBot')}
        >
          <span className={iconSlotClass}>
            <Plus className="size-4" />
          </span>
          {sidebarOpen ? <span className={sessionTitleClass}>{t('newBot')}</span> : null}
        </button>
      ) : (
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
      )}
      {!botMode ? (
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
      ) : null}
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