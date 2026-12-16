import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { BotMascot as BotMascotSettings } from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import {
  MASCOT_CAT_ACCESSORY_OPTIONS,
  MASCOT_DESKBOT_ACCESSORY_OPTIONS,
  MASCOT_PALETTES,
  MASCOT_SHAPE_OPTIONS,
  MASCOT_TOPPER_OPTIONS,
} from './mascot/mascot-geometry'

const PALETTE_LABEL_KEYS: Record<string, Parameters<typeof t>[0]> = {
  ink: 'botMascotPaletteInk',
  inverse: 'botMascotPaletteInverse',
  indigo: 'botMascotPaletteIndigo',
  tangerine: 'botMascotPaletteTangerine',
  mint: 'botMascotPaletteMint',
  grape: 'botMascotPaletteGrape',
  butter: 'botMascotPaletteButter',
  slate: 'botMascotPaletteSlate',
}

/** 助手形象的外观选择器：形态、分形态饰件、预设色盘与自定义颜色。 */
export function BotMascotAppearanceControls({
  mascotDraft,
  onChange,
}: {
  mascotDraft: BotMascotSettings
  onChange: (next: BotMascotSettings) => void
}) {
  const secondColorLabelKey: Parameters<typeof t>[0] =
    mascotDraft.shape === 'deskbot' ? 'botMascotScreenGlow' : 'botMascotEye'

  return (
    <>
      <div className="mb-2.5 grid grid-cols-4 gap-2" role="group" aria-label={t('botMascotShape')}>
        {MASCOT_SHAPE_OPTIONS.map((option) => {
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
              onClick={() => onChange({ ...mascotDraft, shape: option.id })}
            >
              <BotMascot
                state="idle"
                size={34}
                look={{ ...mascotDraft, shape: option.id, animated: false }}
                className="shrink-0"
              />
              <span className="truncate text-[11px] leading-4">{label}</span>
            </button>
          )
        })}
      </div>
      {mascotDraft.shape === 'mochi' ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('botMascotTopper')}>
          <span className="mr-1 text-[11px] leading-4 text-muted-foreground">{t('botMascotTopper')}</span>
          {MASCOT_TOPPER_OPTIONS.map((option) => {
            const active = mascotDraft.topper === option.id
            return (
              <button
                key={option.id}
                type="button"
                data-mascot-topper={option.id}
                className={cn(
                  'rounded-md border px-2.5 py-0.5 text-[11px] leading-5 transition-[background-color,border-color,color]',
                  active
                    ? 'border-primary bg-primary font-medium text-primary-foreground'
                    : 'border-border bg-transparent text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
                )}
                aria-pressed={active}
                onClick={() => onChange({ ...mascotDraft, topper: option.id })}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
      ) : null}
      {mascotDraft.shape === 'cat' ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('botMascotCatAccessory')}>
          <span className="mr-1 text-[11px] leading-4 text-muted-foreground">{t('botMascotCatAccessory')}</span>
          {MASCOT_CAT_ACCESSORY_OPTIONS.map((option) => {
            const active = mascotDraft.catAccessory === option.id
            return (
              <button
                key={option.id}
                type="button"
                data-mascot-cat-accessory={option.id}
                className={cn(
                  'rounded-md border px-2.5 py-0.5 text-[11px] leading-5 transition-[background-color,border-color,color]',
                  active
                    ? 'border-primary bg-primary font-medium text-primary-foreground'
                    : 'border-border bg-transparent text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
                )}
                aria-pressed={active}
                onClick={() => onChange({ ...mascotDraft, catAccessory: option.id })}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
      ) : null}
      {mascotDraft.shape === 'deskbot' ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('botMascotDeskbotAccessory')}>
          <span className="mr-1 text-[11px] leading-4 text-muted-foreground">{t('botMascotDeskbotAccessory')}</span>
          {MASCOT_DESKBOT_ACCESSORY_OPTIONS.map((option) => {
            const active = mascotDraft.deskbotAccessory === option.id
            return (
              <button
                key={option.id}
                type="button"
                data-mascot-deskbot-accessory={option.id}
                className={cn(
                  'rounded-md border px-2.5 py-0.5 text-[11px] leading-5 transition-[background-color,border-color,color]',
                  active
                    ? 'border-primary bg-primary font-medium text-primary-foreground'
                    : 'border-border bg-transparent text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
                )}
                aria-pressed={active}
                onClick={() => onChange({ ...mascotDraft, deskbotAccessory: option.id })}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
      ) : null}
      <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('botMascotPalette')}>
        {MASCOT_PALETTES.map((palette) => {
          const active = mascotDraft.body === palette.body && mascotDraft.eye === palette.eye
          const labelKey = PALETTE_LABEL_KEYS[palette.id]
          const label = labelKey ? t(labelKey) : palette.id
          return (
            <button
              key={palette.id}
              type="button"
              className={cn(
                'size-6 rounded-full border transition-[box-shadow,border-color]',
                active
                  ? 'border-[color-mix(in_oklab,var(--ring)_70%,transparent)] ring-2 ring-[color-mix(in_oklab,var(--ring)_45%,transparent)]'
                  : 'border-border hover:border-muted-foreground/50',
              )}
              style={{ backgroundColor: palette.body, boxShadow: `inset 0 0 0 3px ${palette.eye}` }}
              aria-label={label}
              aria-pressed={active}
              title={label}
              onClick={() => onChange({ ...mascotDraft, body: palette.body, eye: palette.eye })}
            />
          )
        })}
      </div>
      {([
        ['botMascotBody', 'body'],
        [secondColorLabelKey, 'eye'],
      ] as const).map(([labelKey, field]) => (
        <div key={field} className="flex items-center gap-3 border-b border-border py-2 last:border-b-0">
          <div className="min-w-0 flex-1 text-xs">{t(labelKey)}</div>
          <span className="font-mono text-[11px] text-muted-foreground">{mascotDraft[field]}</span>
          <input
            type="color"
            className="h-7 w-9 shrink-0 rounded-md border border-border bg-background p-0.5"
            value={mascotDraft[field]}
            aria-label={t(labelKey)}
            onChange={(event) => onChange({ ...mascotDraft, [field]: event.target.value.toUpperCase() })}
          />
        </div>
      ))}
    </>
  )
}
