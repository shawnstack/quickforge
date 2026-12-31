import { useRef, useState } from 'react'
import { Loader2, Shuffle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import {
  DIALOG_CARD,
  DIALOG_FIELD,
  DIALOG_GHOST,
  DIALOG_OVERLAY,
  DIALOG_PRIMARY,
} from './bot-dialog-styles'
import type { BotMascot as BotMascotSettings, BotSummary, CreateBotOptions } from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import {
  MASCOT_SERIES_OPTIONS,
  getMascotSeries,
  getMascotSeriesMeta,
  getMascotShapeMeta,
  getMascotShapesBySeries,
  pickDistinctInitialMascot,
  pickRandomMascotPreset,
  type MascotAppearancePreset,
  type MascotSeriesId,
} from './mascot/mascot-geometry'
import { SwitchRow } from './BotSettingsSections'

export type NewBotExtraOptions = Pick<CreateBotOptions, 'goal' | 'heartbeat'>

/** 新建 bot：问名字、可选职责与心跳初态、按系列挑选初始形象与随机外观（自动错开已有 bot）。 */
export function NewBotDialog({
  open,
  existingBots,
  pending,
  error,
  onCancel,
  onCreate,
}: {
  open: boolean
  existingBots?: ReadonlyArray<Pick<BotSummary, 'mascot'>>
  pending?: boolean
  error?: string | null
  onCancel: () => void
  onCreate: (name: string, mascot?: Partial<BotMascotSettings>, extra?: NewBotExtraOptions) => void
}) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [autoHeartbeatOverride, setAutoHeartbeatOverride] = useState<boolean | null>(null)
  const [mascotDraft, setMascotDraft] = useState<MascotAppearancePreset>(() =>
    pickDistinctInitialMascot(existingBots),
  )
  const [activeSeries, setActiveSeries] = useState<MascotSeriesId>(() =>
    getMascotSeries(mascotDraft.shape),
  )
  const panelRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)

  useDialogFocusTrap(panelRef, { enabled: open })
  useModalIsolation(overlayRef, { enabled: open })

  const trimmed = name.trim()
  const trimmedGoal = goal.trim()
  const autoHeartbeat = autoHeartbeatOverride ?? Boolean(trimmedGoal)

  if (!open) return null

  const activeShapeMeta = getMascotShapeMeta(mascotDraft.shape)
  const activeSeriesMeta = getMascotSeriesMeta(activeShapeMeta.series)
  const seriesShapes = getMascotShapesBySeries(activeSeries)

  const submitCreate = () => {
    if (!trimmed || pending) return
    onCreate(trimmed, mascotDraft, {
      ...(trimmedGoal ? { goal: trimmedGoal } : {}),
      heartbeat: { enabled: autoHeartbeat },
    })
  }

  return (
    <div ref={overlayRef} className={DIALOG_OVERLAY} role="dialog" aria-modal="true" aria-label={t('newBot')}>
      <div ref={panelRef} className={cn(DIALOG_CARD, 'max-w-md')}>
        <div className="px-5 pt-4 pb-2">
          <div className="text-sm font-semibold">{t('newBot')}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{t('newBotHint')}</div>
        </div>
        <div className="flex flex-col gap-3 px-5 pb-4">
          <input
            className={DIALOG_FIELD}
            value={name}
            autoFocus
            placeholder={t('newBotNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitCreate()
              if (event.key === 'Escape') onCancel()
            }}
            aria-label={t('newBotName')}
          />
          <textarea
            className={cn(DIALOG_FIELD, 'min-h-16 resize-y text-xs leading-5')}
            value={goal}
            rows={2}
            placeholder={t('newBotGoalPlaceholder')}
            onChange={(event) => setGoal(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onCancel()
            }}
            aria-label={t('newBotGoal')}
          />
          <div className="rounded-lg border border-border px-3 py-1">
            <SwitchRow
              label={t('newBotAutoHeartbeat')}
              checked={autoHeartbeat}
              onToggle={() => setAutoHeartbeatOverride(!autoHeartbeat)}
              hint={t('newBotAutoHeartbeatHint')}
            />
          </div>
          <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2">
            <BotMascot
              state="idle"
              size={44}
              look={{ ...mascotDraft, animated: true }}
              className="shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-foreground">
                {t(activeShapeMeta.labelKey)}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
                <span>{t(activeSeriesMeta.labelKey)}</span>
                <span>·</span>
                <span
                  className="inline-block size-2.5 rounded-full border border-border"
                  style={{ backgroundColor: mascotDraft.body }}
                />
                <span className="font-mono">{mascotDraft.body}</span>
              </div>
            </div>
            <button
              type="button"
              data-mascot-randomize
              className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
              onClick={() => {
                const next = pickRandomMascotPreset(mascotDraft)
                setMascotDraft(next)
                setActiveSeries(getMascotSeries(next.shape))
              }}
            >
              <Shuffle className="size-3" />
              <span>{t('botMascotRandomize')}</span>
            </button>
          </div>
          <div
            className="inline-flex w-fit items-center gap-0.5 rounded-lg bg-muted p-1"
            role="tablist"
            aria-label={t('botMascotSeries')}
          >
            {MASCOT_SERIES_OPTIONS.map((series) => {
              const selected = activeSeries === series.id
              return (
                <button
                  key={series.id}
                  type="button"
                  role="tab"
                  data-mascot-series={series.id}
                  aria-selected={selected}
                  className={cn(
                    'rounded-md border px-2.5 py-0.5 text-[11px] leading-5 transition-[background-color,border-color,color]',
                    selected
                      ? 'border-border bg-background font-medium text-foreground'
                      : 'border-transparent bg-transparent text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => setActiveSeries(series.id)}
                >
                  {t(series.labelKey)}
                </button>
              )
            })}
          </div>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label={t('botMascotShape')}>
            {seriesShapes.map((option) => {
              const active = mascotDraft.shape === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  data-mascot-shape={option.id}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-[background-color,border-color,color]',
                    active
                      ? 'border-primary bg-muted/60 font-medium text-foreground'
                      : 'border-border bg-transparent text-muted-foreground hover:border-muted-foreground/50 hover:bg-muted hover:text-foreground',
                  )}
                  aria-pressed={active}
                  onClick={() => setMascotDraft((prev) => ({ ...prev, shape: option.id }))}
                >
                  <BotMascot
                    state="idle"
                    size={28}
                    look={{ ...mascotDraft, shape: option.id, animated: false }}
                    className="shrink-0"
                  />
                  <span className="truncate text-[11px] leading-4">{t(option.labelKey)}</span>
                </button>
              )
            })}
          </div>
          <div className="truncate text-[11px] leading-4 text-muted-foreground">
            {t('newBotWorkspace').replace('{path}', '~/.quickforge/bots/')}
          </div>
          {error ? <div className="text-xs leading-5 text-destructive">{error}</div> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" className={DIALOG_GHOST} onClick={onCancel}>{t('cancel')}</button>
          <button
            type="button"
            className={DIALOG_PRIMARY}
            disabled={!trimmed || pending}
            onClick={submitCreate}
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : t('create')}
          </button>
        </div>
      </div>
    </div>
  )
}
