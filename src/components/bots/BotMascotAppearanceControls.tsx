import { useState } from 'react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { BotMascot as BotMascotSettings } from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import {
  MASCOT_COAT_OPTIONS,
  MASCOT_DEFAULT,
  MASCOT_PALETTES,
  MASCOT_SERIES_OPTIONS,
  getMascotSeries,
  getMascotShapesBySeries,
  mascotSupportsCoat,
  type MascotSeriesId,
} from './mascot/mascot-geometry'

/** 助手形象的系列化外观选择器：系列切换、款型网格、纸面质感（按系列显隐）与防呆点缀色盘。 */
export function BotMascotAppearanceControls({
  mascotDraft,
  onChange,
}: {
  mascotDraft: BotMascotSettings
  onChange: (next: BotMascotSettings | ((prev: BotMascotSettings) => BotMascotSettings)) => void
}) {
  const currentSeries = getMascotSeries(mascotDraft.shape)
  const [browsingSeries, setBrowsingSeries] = useState<MascotSeriesId | null>(null)
  const activeSeries = browsingSeries ?? currentSeries

  const seriesShapes = getMascotShapesBySeries(activeSeries)
  const showCoatControl = mascotSupportsCoat(mascotDraft.shape)
  const activeCoat = mascotDraft.coat ?? MASCOT_DEFAULT.coat

  return (
    <>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-[11px] leading-4 text-muted-foreground">{t('botMascotSeries')}</span>
        <div
          className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-1"
          role="tablist"
          aria-label={t('botMascotSeries')}
        >
          {MASCOT_SERIES_OPTIONS.map((series) => {
            const selected = activeSeries === series.id
            const count = getMascotShapesBySeries(series.id).length
            return (
              <button
                key={series.id}
                type="button"
                role="tab"
                data-mascot-series={series.id}
                aria-selected={selected}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] leading-5 transition-[background-color,border-color,color]',
                  selected
                    ? 'border-border bg-background font-medium text-foreground'
                    : 'border-transparent bg-transparent text-muted-foreground hover:text-foreground',
                )}
                onClick={() => setBrowsingSeries(series.id)}
              >
                <span>{t(series.labelKey)}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{count}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="mb-3 grid grid-cols-3 gap-2" role="group" aria-label={t('botMascotShape')}>
        {seriesShapes.map((option) => {
          const active = mascotDraft.shape === option.id
          const label = t(option.labelKey)
          return (
            <button
              key={option.id}
              type="button"
              data-mascot-shape={option.id}
              className={cn(
                'flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs transition-[background-color,border-color,color]',
                active
                  ? 'border-primary bg-muted/60 font-medium text-foreground'
                  : 'border-border bg-transparent text-muted-foreground hover:border-muted-foreground/50 hover:bg-muted hover:text-foreground',
              )}
              aria-pressed={active}
              onClick={() => {
                setBrowsingSeries(null)
                onChange((prev) => ({ ...prev, shape: option.id }))
              }}
            >
              <BotMascot
                state="idle"
                size={28}
                look={{ ...mascotDraft, shape: option.id, animated: false }}
                className="shrink-0"
              />
              <span className="truncate text-[11px] leading-4">{label}</span>
            </button>
          )
        })}
      </div>

      {showCoatControl ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-[11px] leading-4 text-muted-foreground">{t('botMascotCoat')}</span>
          <div
            className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-1"
            role="group"
            aria-label={t('botMascotCoat')}
          >
            {MASCOT_COAT_OPTIONS.map((option) => {
              const active = activeCoat === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  data-mascot-coat={option.id}
                  className={cn(
                    'rounded-md border px-2.5 py-0.5 text-[11px] leading-5 transition-[background-color,border-color,color]',
                    active
                      ? 'border-border bg-background font-medium text-foreground'
                      : 'border-transparent bg-transparent text-muted-foreground hover:text-foreground',
                  )}
                  aria-pressed={active}
                  onClick={() => onChange((prev) => ({ ...prev, coat: option.id }))}
                >
                  {t(option.labelKey)}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('botMascotPalette')}>
        {MASCOT_PALETTES.map((palette) => {
          const active = mascotDraft.body.toUpperCase() === palette.body.toUpperCase()
          const label = t(palette.labelKey)
          return (
            <button
              key={palette.id}
              type="button"
              data-mascot-palette={palette.id}
              className={cn(
                'size-6 rounded-full border transition-[box-shadow,border-color]',
                active
                  ? 'border-[color-mix(in_oklab,var(--ring)_70%,transparent)] ring-2 ring-[color-mix(in_oklab,var(--ring)_45%,transparent)]'
                  : 'border-border hover:border-muted-foreground/50',
              )}
              style={{ backgroundColor: palette.body }}
              aria-label={label}
              aria-pressed={active}
              title={label}
              onClick={() => onChange((prev) => ({ ...prev, body: palette.body, eye: palette.eye }))}
            />
          )
        })}
      </div>

      <div className="flex items-center gap-3 py-2">
        <div className="min-w-0 flex-1 text-xs">{t('botMascotAccent')}</div>
        <span className="font-mono text-[11px] text-muted-foreground">{mascotDraft.body}</span>
        <input
          type="color"
          className="h-7 w-9 shrink-0 rounded-md border border-border bg-background p-0.5"
          value={mascotDraft.body}
          aria-label={t('botMascotAccent')}
          onChange={(event) => {
            const nextBody = event.target.value.toUpperCase()
            onChange((prev) => ({ ...prev, body: nextBody }))
          }}
        />
      </div>
    </>
  )
}
