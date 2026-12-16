import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import { AlarmClock, Loader2, Settings2 } from 'lucide-react'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import {
  actionOverlayClass,
  activeActionOverlayBgClass,
  activeRowClass,
  inactiveRowClass,
  overlayIconButtonClass,
  sidebarRowClass,
  sidebarSessionTitleClass,
} from '../sidebar/chat-sidebar/sidebar-classes'
import { SortableProjectItem } from '../sidebar/chat-sidebar/SortableSidebarItems'
import type { BotStatusTone, BotSummary } from './bots-data'
import { botStatusSummary } from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import { resolveMascotState } from './mascot/mascot-state'

type SortableRowProps = Parameters<
  NonNullable<ComponentProps<typeof SortableProjectItem>['children']>
>[0]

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

/**
 * 一行一个 bot，和会话列表同一套行样式。
 *
 * sortable 时整行可拖：dnd 的 listeners/attributes 挂在主体按钮上，与点击共存
 * （拖过 6px 才算排序，和项目列表同一颗 PointerSensor）；拖动中的行由外层
 * SortableProjectItem 降透明度，不加阴影（DESIGN_LANGUAGE「普通列表不用阴影」）。
 *
 * 行里只写显示名，**不显示目录名**：目录是 `bots/bot-<id 前 8 位>`（见
 * `server/bots.mjs` 的 botWorkspacePath），跟名字无关，那串 id 对人没意义。
 */
function BotRow({
  bot,
  active,
  rowClass,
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
  now: number
  sortable: boolean
  drag?: SortableRowProps
  onSelectBot: (bot: BotSummary) => void
  onOpenBotSettings: (bot: BotSummary) => void
  onWakeBot: (bot: BotSummary) => void
}) {
  const status = botStatusSummary(bot, now)
  return (
    <div className={cn(rowClass, 'group w-full', active ? activeRowClass : inactiveRowClass)}>
      <button
        type="button"
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 text-left',
          sortable && 'cursor-grab touch-none active:cursor-grabbing',
        )}
        onClick={() => onSelectBot(bot)}
        aria-current={active ? 'true' : undefined}
        title={bot.name}
        {...(drag?.attributes ?? {})}
        {...(drag?.listeners ?? {})}
      >
        <BotMascot
          state={sidebarMascotState(bot)}
          size={24}
          look={bot.mascot}
          quietIdle
          className="shrink-0"
        />
        <span className={sidebarSessionTitleClass}>{bot.name}</span>
        <span
          className={cn(
            'ml-auto shrink-0 text-[11px] leading-4 tabular-nums transition-opacity group-hover:opacity-0 group-focus-within:opacity-0',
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
 * bot 模式的侧栏：一行一个 bot。一个 bot 只有一条会话，所以这里不需要
 * 展开/折叠 —— 点一行就是打开那条会话。右侧那截小字是运行状态（干活中 /
 * 出错 / 睡了 / 上次醒来多久前）：行首那只吉祥物放大到 24px 也只够看出
 * 「在动」，状态只能靠文字讲清楚（DESIGN_LANGUAGE「状态说明应保留文字」）。
 * hover 时让位给设置按钮，和以前一样。
 */
export function BotSidebarList({
  sidebarOpen,
  bots,
  activeBotId,
  loading,
  error,
  onSelectBot,
  onOpenBotSettings,
  onWakeBot,
  onReorderBots,
}: {
  sidebarOpen: boolean
  bots: BotSummary[]
  activeBotId?: string
  loading?: boolean
  error?: string | null
  onSelectBot: (bot: BotSummary) => void
  onOpenBotSettings: (bot: BotSummary) => void
  onWakeBot: (bot: BotSummary) => void
  onReorderBots?: (orderedIds: string[]) => void
}) {
  const rowClass = sidebarRowClass(sidebarOpen)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), STATUS_TICK_MS)
    return () => window.clearInterval(tick)
  }, [])

  const sortable = Boolean(onReorderBots) && bots.length > 1
  const botIds = useMemo(() => bots.map((bot) => bot.id), [bots])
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

  return (
    <div className="flex flex-col px-2 pb-2 pt-1">
      <div className="flex items-center gap-1 px-2 py-1 text-[11px] leading-4 text-muted-foreground/50">
        <span className="min-w-0 flex-1 truncate">{t('bots')}</span>
        {bots.length > 0 ? <span className="shrink-0 tabular-nums">{bots.length}</span> : null}
      </div>

      {loading && bots.length === 0 ? (
        <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t('loading')}
        </div>
      ) : null}

      {error ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">{error}</div>
      ) : null}

      {!loading && !error && bots.length === 0 ? (
        <div className="px-2 py-3 text-xs leading-5 text-muted-foreground">{t('botEmptyHint')}</div>
      ) : null}

      {sortable ? (
        <DndContext sensors={dragSensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={botIds} strategy={verticalListSortingStrategy}>
            {bots.map((bot) => (
              <SortableProjectItem key={bot.id} id={bot.id}>
                {({ listeners, attributes }) => (
                  <BotRow
                    bot={bot}
                    active={bot.id === activeBotId}
                    rowClass={rowClass}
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
        bots.map((bot) => (
          <BotRow
            key={bot.id}
            bot={bot}
            active={bot.id === activeBotId}
            rowClass={rowClass}
            now={now}
            sortable={false}
            onSelectBot={onSelectBot}
            onOpenBotSettings={onOpenBotSettings}
            onWakeBot={onWakeBot}
          />
        ))
      )}
    </div>
  )
}
