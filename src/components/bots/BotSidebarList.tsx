import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { AlarmClock, ChevronRight, Loader2, Plus, Settings2 } from 'lucide-react'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import {
  actionOverlayClass,
  activeActionOverlayBgClass,
  activeRowClass,
  activeSessionTitleClass,
  chevronClass,
  collapseInnerClass,
  collapsePanelClass,
  collapsePanelClosedClass,
  collapsePanelOpenClass,
  draggableSectionTitleClass,
  inactiveRowClass,
  overlayIconButtonClass,
  sectionActionButtonClass,
  sectionHeaderClass,
  sectionToggleClass,
  sidebarRowClass,
  sidebarSessionTitleClass,
} from '../sidebar/chat-sidebar/sidebar-classes'
import type { SidebarSectionDragHandleProps } from '../sidebar/chat-sidebar/sidebar-types'
import { SortableProjectItem } from '../sidebar/chat-sidebar/SortableSidebarItems'
import type { BotStatusTone, BotSummary } from './bots-data'
import { botStatusSummary } from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import { resolveMascotState } from './mascot/mascot-state'

type SortableRowProps = Parameters<
  NonNullable<ComponentProps<typeof SortableProjectItem>['children']>
>[0]

const DEFAULT_VISIBLE_BOTS = 3
const MAX_COLLAPSED_BOTS = 4

/**
 * 列表里没有当前会话的细粒度状态，只能用 bot 自身字段拼：出错 > 在忙 > 睡了。
 * 与 botStatusSummary 同一语义：心跳关着时 lastError 是历史不是现状，不喂给吉祥物。
 */
function sidebarMascotState(bot: BotSummary) {
  return resolveMascotState({
    error: bot.heartbeat?.enabled !== false ? bot.heartbeat?.lastError : undefined,
    toolRunning: bot.busy,
    paused: bot.heartbeat?.enabled === false,
  })
}

const STATUS_TONE_CLASS: Record<BotStatusTone, string> = {
  busy: 'text-muted-foreground',
  error: 'text-destructive',
  asleep: 'text-muted-foreground/50',
  idle: 'text-muted-foreground/50',
}

const STATUS_TICK_MS = 60_000

/** 汇总所有 Bot 中最值得感知的轻量状态：出错优先于忙碌。 */
function resolveBotsAlertTone(bots: readonly BotSummary[]): 'error' | 'busy' | null {
  if (bots.some((bot) => Boolean(bot.heartbeat?.lastError) && bot.heartbeat?.enabled !== false)) {
    return 'error'
  }
  if (bots.some((bot) => bot.busy || bot.status === 'running')) {
    return 'busy'
  }
  return null
}

/**
 * 一行一个 bot，和会话列表同一套行样式。
 *
 * sortable 时整行可拖：dnd 的 listeners/attributes 挂在主体按钮上，与点击共存
 * （拖过 6px 才算排序，和项目列表同一颗 PointerSensor）；拖动中的行由外层
 * SortableProjectItem 降透明度，不加阴影（DESIGN_LANGUAGE「普通列表不用阴影」）。
 */
function BotRow({
  bot,
  active,
  rowClass,
  isMobile,
  now,
  sortable,
  drag,
  onSelectBot,
  onOpenBotSettings,
  onWakeBot,
}: {
  bot: BotSummary
  active: boolean
  rowClass: string
  isMobile?: boolean
  now: number
  sortable: boolean
  drag?: SortableRowProps
  onSelectBot: (bot: BotSummary) => void
  onOpenBotSettings: (bot: BotSummary) => void
  onWakeBot: (bot: BotSummary) => void
}) {
  const status = botStatusSummary(bot, now)
  const showDot = status.tone === 'error' || status.tone === 'busy'
  return (
    <div
      className={cn(
        rowClass,
        'group w-full',
        isMobile && 'quickforge-sidebar-row-mobile',
        active ? activeRowClass : inactiveRowClass,
      )}
    >
      <button
        type="button"
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 text-left',
          sortable && 'cursor-grab touch-none active:cursor-grabbing',
        )}
        onClick={() => onSelectBot(bot)}
        aria-current={active ? 'page' : undefined}
        title={`${bot.name} · ${status.text}`}
        {...(drag?.attributes ?? {})}
        {...(drag?.listeners ?? {})}
      >
        <span className="relative inline-flex shrink-0">
          <BotMascot
            state={sidebarMascotState(bot)}
            size={24}
            look={bot.mascot}
            quietIdle
            className="shrink-0"
          />
          {showDot ? (
            <span
              aria-hidden="true"
              className={cn(
                'absolute -right-0.5 -top-0.5 size-1.5 rounded-full ring-2',
                active ? 'ring-[var(--quickforge-sidebar-active-bg)]' : 'ring-[var(--quickforge-sidebar-bg)]',
                status.tone === 'error' ? 'bg-destructive' : 'bg-[var(--info)]',
              )}
            />
          ) : null}
        </span>
        <span className={cn(sidebarSessionTitleClass, active && activeSessionTitleClass)}>{bot.name}</span>
        <span
          className={cn(
            'ml-auto shrink-0 text-[11px] leading-4 tabular-nums transition-opacity',
            !isMobile && 'group-hover:opacity-0 group-focus-within:opacity-0',
            STATUS_TONE_CLASS[status.tone],
          )}
        >
          {status.text}
        </span>
      </button>
      {/* 催一下：跳过判活立刻跑一跳。在忙（busy）时禁用——上一跳还没收尾，
          再催也只是被单飞约束挡掉。 */}
      <div className={cn(actionOverlayClass, active && activeActionOverlayBgClass)}>
        <button
          type="button"
          className={cn(overlayIconButtonClass, 'inline-flex cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45')}
          disabled={bot.busy || bot.status === 'running'}
          onClick={(event) => {
            event.stopPropagation()
            onWakeBot(bot)
          }}
          aria-label={bot.busy || bot.status === 'running' ? t('botWakeBusy') : t('botWake')}
          title={bot.busy || bot.status === 'running' ? t('botWakeBusy') : t('botWake')}
        >
          <AlarmClock className="size-3.5" />
        </button>
        <button
          type="button"
          className={cn(overlayIconButtonClass, 'inline-flex cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground')}
          onClick={(event) => {
            event.stopPropagation()
            onOpenBotSettings(bot)
          }}
          aria-label={t('botSettings')}
          title={t('botSettings')}
        >
          <Settings2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

/**
 * 侧栏 Bots 一级原生分区（与项目、普通对话同屏并列，取消硬模式切换）：
 * 支持折叠、顶层分区拖拽排序、超过 3 个自动渐进折叠、以及单行内部拖拽排序与催醒/设置。
 */
export function BotSidebarList({
  dragHandle,
  sidebarOpen,
  isMobile = false,
  collapsed = false,
  visuallyCollapsed = false,
  suppressSectionHeaderClickRef,
  onToggleCollapsed,
  bots,
  activeBotId,
  loading,
  error,
  onSelectBot,
  onOpenBotSettings,
  onWakeBot,
  onReorderBots,
  onStartNewBot,
}: {
  dragHandle?: SidebarSectionDragHandleProps
  sidebarOpen: boolean
  isMobile?: boolean
  collapsed?: boolean
  visuallyCollapsed?: boolean
  suppressSectionHeaderClickRef?: React.MutableRefObject<boolean>
  onToggleCollapsed?: () => void
  bots: BotSummary[]
  activeBotId?: string
  loading?: boolean
  error?: string | null
  onSelectBot: (bot: BotSummary) => void
  onOpenBotSettings: (bot: BotSummary) => void
  onWakeBot: (bot: BotSummary) => void
  onReorderBots?: (orderedIds: string[]) => void
  onStartNewBot?: () => void
}) {
  const rowClass = sidebarRowClass(sidebarOpen)
  const [now, setNow] = useState(() => Date.now())
  const [expandedAll, setExpandedAll] = useState(false)
  const previousCollapsedRef = useRef(collapsed)

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), STATUS_TICK_MS)
    return () => window.clearInterval(tick)
  }, [])

  useEffect(() => {
    const collapsedNow = collapsed && !previousCollapsedRef.current
    previousCollapsedRef.current = collapsed
    if (collapsedNow) setExpandedAll(false)
  }, [collapsed])

  const activeIndex = useMemo(
    () => (activeBotId ? bots.findIndex((bot) => bot.id === activeBotId) : -1),
    [activeBotId, bots],
  )
  const showAll = expandedAll || activeIndex >= DEFAULT_VISIBLE_BOTS || bots.length <= DEFAULT_VISIBLE_BOTS
  const visibleBots = useMemo(
    () => (showAll ? bots : bots.slice(0, DEFAULT_VISIBLE_BOTS)),
    [bots, showAll],
  )
  const hasMoreBots = visibleBots.length < bots.length

  const sortable = !isMobile && Boolean(onReorderBots) && bots.length > 1
  const botIds = useMemo(() => visibleBots.map((bot) => bot.id), [visibleBots])
  const dragSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    if (!onReorderBots) return
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = bots.findIndex((bot) => bot.id === active.id)
    const to = bots.findIndex((bot) => bot.id === over.id)
    if (from < 0 || to < 0) return
    onReorderBots(arrayMove(bots, from, to).map((bot) => bot.id))
  }

  const alertTone = useMemo(() => resolveBotsAlertTone(bots), [bots])

  return (
    <div className="px-3 pb-1">
      <div
        className={sectionHeaderClass}
        onPointerDown={() => {
          if (suppressSectionHeaderClickRef) suppressSectionHeaderClickRef.current = false
        }}
        onClick={() => {
          if (suppressSectionHeaderClickRef?.current) {
            suppressSectionHeaderClickRef.current = false
            return
          }
          onToggleCollapsed?.()
        }}
      >
        <button
          ref={dragHandle?.setActivatorNodeRef}
          type="button"
          className={cn(
            dragHandle ? draggableSectionTitleClass : sectionToggleClass,
            dragHandle?.isDragging && 'cursor-grabbing',
          )}
          aria-expanded={!visuallyCollapsed}
          {...(dragHandle?.attributes ?? {})}
          {...(dragHandle?.listeners ?? {})}
        >
          <span className="truncate">{t('bots')}</span>
          {alertTone ? (
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                alertTone === 'error' ? 'bg-destructive' : 'bg-[var(--info)]',
              )}
            />
          ) : null}
          <ChevronRight className={cn(chevronClass, !visuallyCollapsed && 'rotate-90')} />
        </button>
        {onStartNewBot ? (
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              sectionActionButtonClass,
              (bots.length === 0 || isMobile) && 'pointer-events-auto opacity-100',
            )}
            onClick={(event) => {
              event.stopPropagation()
              onStartNewBot()
            }}
            aria-label={t('newBot')}
            title={t('newBot')}
          >
            <Plus className="size-4" />
          </Button>
        ) : null}
      </div>

      <div className={cn(collapsePanelClass, visuallyCollapsed && 'transition-none', visuallyCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass)}>
        <div className={collapseInnerClass}>
          <div className="space-y-0.5 pb-1">
            {loading && bots.length === 0 ? (
              <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                {t('loading')}
              </div>
            ) : null}

            {error ? (
              <div className="px-2 py-2 text-xs text-muted-foreground">{error}</div>
            ) : null}

            {!loading && !error && bots.length === 0 ? (
              <div className="px-2 py-1.5 text-xs leading-5 text-muted-foreground">{t('botEmptyHint')}</div>
            ) : null}

            {sortable ? (
              <DndContext sensors={dragSensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={botIds} strategy={verticalListSortingStrategy}>
                  {visibleBots.map((bot) => (
                    <SortableProjectItem key={bot.id} id={bot.id}>
                      {({ listeners, attributes }) => (
                        <BotRow
                          bot={bot}
                          active={bot.id === activeBotId}
                          rowClass={rowClass}
                          isMobile={isMobile}
                          now={now}
                          sortable
                          drag={{ listeners, attributes }}
                          onSelectBot={onSelectBot}
                          onOpenBotSettings={onOpenBotSettings}
                          onWakeBot={onWakeBot}
                        />
                      )}
                    </SortableProjectItem>
                  ))}
                </SortableContext>
              </DndContext>
            ) : (
              visibleBots.map((bot) => (
                <BotRow
                  key={bot.id}
                  bot={bot}
                  active={bot.id === activeBotId}
                  rowClass={rowClass}
                  isMobile={isMobile}
                  now={now}
                  sortable={false}
                  onSelectBot={onSelectBot}
                  onOpenBotSettings={onOpenBotSettings}
                  onWakeBot={onWakeBot}
                />
              ))
            )}

            {hasMoreBots ? (
              <button
                type="button"
                className={cn(
                  sidebarRowClass(sidebarOpen),
                  'w-full text-muted-foreground/50 hover:bg-[var(--quickforge-sidebar-hover-bg)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                )}
                onClick={() => setExpandedAll(true)}
                aria-label={t('sidebarShowMore')}
              >
                <span className={sidebarSessionTitleClass}>{t('sidebarShowMore')}</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * 桌面侧栏收起态（56px 窄栏）下的 Bot 快捷头像列：
 * 保持极简轻量，直接露出前几只活跃 Bot 的吉祥物头像与状态小点，点击一步直达。
 */
export function BotCollapsedRail({
  bots,
  activeBotId,
  onSelectBot,
  onStartNewBot,
}: {
  bots: BotSummary[]
  activeBotId?: string
  onSelectBot: (bot: BotSummary) => void
  onStartNewBot: () => void
}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), STATUS_TICK_MS)
    return () => window.clearInterval(tick)
  }, [])

  const railBots = useMemo(() => {
    if (bots.length <= MAX_COLLAPSED_BOTS) return bots
    const head = bots.slice(0, MAX_COLLAPSED_BOTS)
    if (!activeBotId || head.some((bot) => bot.id === activeBotId)) return head
    const active = bots.find((bot) => bot.id === activeBotId)
    return active ? [...bots.slice(0, MAX_COLLAPSED_BOTS - 1), active] : head
  }, [activeBotId, bots])

  return (
    <div className="flex flex-col items-center gap-1 px-2 pt-2 pb-2" aria-label={t('bots')}>
      <div className="mb-1 h-px w-5 bg-[color-mix(in_oklab,var(--border)_60%,transparent)]" aria-hidden="true" />
      {railBots.map((bot) => {
        const active = bot.id === activeBotId
        const status = botStatusSummary(bot, now)
        const showDot = status.tone === 'error' || status.tone === 'busy'
        return (
          <button
            key={bot.id}
            type="button"
            className={cn(
              'relative inline-flex size-8 items-center justify-center rounded-lg border border-transparent transition-[background-color,color,border-color] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)',
              active ? activeRowClass : inactiveRowClass,
            )}
            onClick={() => onSelectBot(bot)}
            aria-current={active ? 'page' : undefined}
            aria-label={`${bot.name} · ${status.text}`}
            title={`${bot.name} · ${status.text}`}
          >
            <BotMascot
              state={sidebarMascotState(bot)}
              size={22}
              look={bot.mascot}
              quietIdle
              className="shrink-0"
            />
            {showDot ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute right-0.5 top-0.5 size-1.5 rounded-full ring-2',
                  active ? 'ring-[var(--quickforge-sidebar-active-bg)]' : 'ring-[var(--quickforge-sidebar-bg)]',
                  status.tone === 'error' ? 'bg-destructive' : 'bg-[var(--info)]',
                )}
              />
            ) : null}
          </button>
        )
      })}
      <button
        type="button"
        className={cn(
          'inline-flex size-8 items-center justify-center rounded-lg border border-transparent transition-[background-color,color] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)',
          inactiveRowClass,
        )}
        onClick={onStartNewBot}
        aria-label={t('newBot')}
        title={t('newBot')}
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}
