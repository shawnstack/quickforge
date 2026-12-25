import { useState, type ReactNode } from 'react'
import { Activity, ArrowUpRight, ChevronRight, FileText, FolderKanban, MessageSquare, MoonStar } from 'lucide-react'
import { t } from '@/lib/i18n'
import { isInsideHiddenView } from '@/lib/session-view-activity'
import { cn } from '@/lib/utils'
import { jumpToBotActivity } from '../chat/surface/bot-summary-navigation'
import { reflectionLabels } from '../chat/surface/bot-reflection-labels'
import { BotMascot } from './mascot/BotMascot'
import { activityTime, type BotPinnedView, type BotSummaryInput } from './bot-pinned-summary'

export function BotSummaryBadge({ view, compact }: { view: BotPinnedView; compact?: boolean }) {
  const { hero, bot } = view
  const tone = hero.mode === 'alert' ? 'text-destructive' : hero.mode === 'waiting' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5 text-xs', tone)}>
      <BotMascot size={compact ? 21 : 25} look={bot.mascot} state={hero.mode} />
      {!compact && <strong className="truncate font-medium text-foreground">{bot.name}</strong>}
      <span className={cn('shrink-0', !compact && 'ml-auto')}>{hero.title}</span>
      {compact && hero.detail && <span className="max-w-[9rem] truncate" title={hero.detail}>{hero.detail}</span>}
    </span>
  )
}

function locateRequest(askId?: string, toolCallId?: string) {
  const cards = document.querySelectorAll<HTMLElement>(askId ? '.quickforge-ask-card' : '.quickforge-approval-card')
  const target = Array.from(cards).find(card => !isInsideHiddenView(card) && (askId ? card.dataset.askId === askId : card.dataset.toolCallId === toolCallId))
  target?.scrollIntoView({ block: 'center' })
  if (askId) target?.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled)')?.focus({ preventScroll: true })
}

function ActivityList({ items, title, view, onNavigate }: {
  items: BotPinnedView['activities']
  title: string
  view: BotPinnedView
  onNavigate: () => void
}) {
  const [limit, setLimit] = useState(3)
  if (!items.length) return null
  const visibleCount = Math.min(limit, items.length)
  const hasMore = visibleCount < items.length
  const expanded = visibleCount > 3
  return (
    <section className="border-t border-[color-mix(in_oklab,var(--border)_40%,transparent)] py-3">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h3>
      {items.slice(0, visibleCount).map(({ text, time, target, files }) => {
        const reflection = 'runId' in target
        const Icon = reflection ? MoonStar : files?.length ? FileText : MessageSquare
        return (
          <button
            key={reflection ? target.runId : `${target.index}:${time}`}
            type="button"
            className="flex w-full items-start gap-2 rounded-lg px-1 py-1.5 text-left text-sm hover:bg-muted"
            onClick={() => { onNavigate(); jumpToBotActivity(view.bot.sessionId!, target) }}
          >
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 [overflow-wrap:anywhere]">{text}</span>
              {files?.length && files.join(' · ') !== text ? <span className="block truncate text-xs text-muted-foreground">{files.join(' · ')}</span> : null}
            </span>
            <time className="text-xs tabular-nums text-muted-foreground">{activityTime(time)}</time>
          </button>
        )
      })}
      {items.length > 3 && (
        <div className="flex items-center gap-3">
          {hasMore && (
            <button
              type="button"
              className="px-1 py-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setLimit((current) => Math.min(items.length, Math.min(current, items.length) + 10))}
            >
              {view.l.more(Math.min(10, items.length - visibleCount))}
            </button>
          )}
          {expanded && (
            <button
              type="button"
              className="px-1 py-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setLimit(3)}
            >
              {t('collapse')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

export function BotPinnedSummary({ input, view, children, onNavigate }: {
  input: BotSummaryInput
  view: BotPinnedView
  children: ReactNode
  onNavigate: () => void
}) {
  const { bot, hero, l, activities, away, error, failure, reflection } = view
  const { heartbeat } = bot
  const session = bot.sessionId!
  const { visit } = input
  const recent = away.length && visit ? activities.filter(item => item.time > visit.returnedAt) : activities
  function openAction() {
    onNavigate()
    if (hero.mode === 'waiting') locateRequest(hero.askId, hero.toolCallId)
    if (hero.runId) jumpToBotActivity(session, { runId: hero.runId })
    if (hero.mode === 'alert') input.openSettings(bot)
    if (hero.mode === 'working' && input.openProcess) input.openProcess()
  }
  return (
    <div className="text-sm">
      <div className="pb-3">
        <div className="pr-7 lg:pr-0"><BotSummaryBadge view={view} /></div>
        {hero.text && <p className="mt-1 line-clamp-3 font-medium [overflow-wrap:anywhere]" title={hero.text}>{hero.text}</p>}
        {hero.mode === 'alert' && failure && <div className="mt-1 text-xs text-destructive">{failure}</div>}
        {hero.action && <button type="button" className="mt-1 inline-flex items-center gap-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground" onClick={openAction}>{hero.action}<ArrowUpRight className="size-3.5" /></button>}
      </div>
      {input.managedProjects?.length ? (
        <section className="border-t border-[color-mix(in_oklab,var(--border)_40%,transparent)] py-3">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">{l.projects}</h3>
          <div className="space-y-0.5">
            {input.managedProjects.map((project) => (
              <div key={project.id} className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1.5 text-sm">
                <FolderKanban className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate" title={project.path}>{project.name}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <ActivityList items={recent} view={view} title={l.recent} onNavigate={onNavigate} />
      <ActivityList items={away} view={view} title={l.away} onNavigate={onNavigate} />
      <div className="empty:hidden border-t border-[color-mix(in_oklab,var(--border)_40%,transparent)] py-3">{children}</div>
      <details className="group border-t border-[color-mix(in_oklab,var(--border)_40%,transparent)] pt-2 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 hover:text-foreground">
          <Activity className={cn('size-4', error && 'text-destructive')} />
          {heartbeat.enabled ? l.next : l.off}
          <span className="ml-auto tabular-nums text-foreground">{heartbeat.enabled && view.next}</span>
          <ChevronRight className="size-3.5 group-open:rotate-90" />
        </summary>
        {heartbeat.enabled && <div className="space-y-1 px-1 py-1.5">
          <div className="flex justify-between">{t('botHeartbeatInterval')}<span>{l.interval(heartbeat.intervalMinutes)}</span></div>
          <div className="flex justify-between">{t('botHeartbeatLastWake')}<span>{activityTime(heartbeat.lastWakeAt) || t('botStatusNever')}</span></div>
        </div>}
        {reflection && <button type="button" className="flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-left hover:bg-muted" onClick={() => { onNavigate(); jumpToBotActivity(session, { runId: reflection.id }) }}>
          <MoonStar className="size-3.5 shrink-0" /><span>{l.last} · {reflectionLabels(reflection).title[reflection.status]}</span><span className="ml-auto">{activityTime(reflection.endedAt ?? reflection.startedAt)}</span>
        </button>}
      </details>
      {error && hero.mode !== 'alert' && <button type="button" className="mt-1 line-clamp-2 text-left text-xs text-destructive [overflow-wrap:anywhere]" onClick={() => { onNavigate(); input.openSettings(bot) }}>{l.error} · {failure || error}</button>}
    </div>
  )
}
