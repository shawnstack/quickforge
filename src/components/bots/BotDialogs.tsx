import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Pencil } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import {
  patchBot,
  type BotMascot as BotMascotSettings,
  type BotSummary,
} from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import {
  MASCOT_CAT_ACCESSORY_OPTIONS,
  MASCOT_DESKBOT_ACCESSORY_OPTIONS,
  MASCOT_PALETTES,
  MASCOT_SHAPE_OPTIONS,
  MASCOT_TOPPER_OPTIONS,
  isMascotCatAccessory,
  isMascotDeskbotAccessory,
  isMascotShape,
  isMascotTopper,
  type MascotStateId,
} from './mascot/mascot-geometry'
import { resolveMascotTitle } from './mascot/mascot-state'
import {
  DIALOG_CARD,
  DIALOG_FIELD,
  DIALOG_GHOST,
  DIALOG_OVERLAY,
} from './bot-dialog-styles'
import {
  BotFeedSection,
  BotHeartbeatIntervalFields,
  BotMemorySection,
  BotWorkspaceSection,
  SwitchRow,
} from './BotSettingsSections'

export { NewBotDialog } from './NewBotDialog'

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

const PREVIEW_STATE_OPTIONS: ReadonlyArray<{
  id: MascotStateId
  labelKey: Parameters<typeof t>[0]
}> = [
  { id: 'idle', labelKey: 'botMascotStateIdle' },
  { id: 'thinking', labelKey: 'botMascotStateThinking' },
  { id: 'working', labelKey: 'botMascotStateWorking' },
  { id: 'happy', labelKey: 'botMascotStateHappy' },
  { id: 'sleepy', labelKey: 'botMascotStateSleepy' },
  { id: 'waiting', labelKey: 'botMascotStateWaiting' },
  { id: 'alert', labelKey: 'botMascotStateAlert' },
]

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

const DEFAULT_MASCOT_DRAFT: BotMascotSettings = {
  shape: 'mochi',
  topper: 'ahoge',
  catAccessory: 'classic',
  deskbotAccessory: 'antenna',
  body: '#0B0B0C',
  eye: '#FFFFFF',
  animated: true, showOnComposer: true,
}

function normalizeDraftMascot(input?: Partial<BotMascotSettings> | null): BotMascotSettings {
  return {
    shape: isMascotShape(input?.shape) ? input.shape : DEFAULT_MASCOT_DRAFT.shape,
    topper: isMascotTopper(input?.topper) ? input.topper : DEFAULT_MASCOT_DRAFT.topper,
    catAccessory: isMascotCatAccessory(input?.catAccessory) ? input.catAccessory : DEFAULT_MASCOT_DRAFT.catAccessory,
    deskbotAccessory: isMascotDeskbotAccessory(input?.deskbotAccessory) ? input.deskbotAccessory : DEFAULT_MASCOT_DRAFT.deskbotAccessory,
    body: typeof input?.body === 'string' && HEX_COLOR_PATTERN.test(input.body) ? input.body : DEFAULT_MASCOT_DRAFT.body,
    eye: typeof input?.eye === 'string' && HEX_COLOR_PATTERN.test(input.eye) ? input.eye : DEFAULT_MASCOT_DRAFT.eye,
    animated: typeof input?.animated === 'boolean' ? input.animated : DEFAULT_MASCOT_DRAFT.animated,
    showOnComposer: typeof input?.showOnComposer === 'boolean' ? input.showOnComposer : DEFAULT_MASCOT_DRAFT.showOnComposer,
  }
}

/** bot 设置弹窗：形象、节拍、投喂、记忆、工作空间。全是这个 bot 独享的东西。 */
export function BotSettingsDialog({
  bot,
  onClose,
  onChanged,
  onDeleted,
}: {
  bot: BotSummary | null
  onClose: () => void
  onChanged: (bot: BotSummary) => void
  onDeleted: (botId: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mascotDraft, setMascotDraft] = useState<BotMascotSettings>(() => normalizeDraftMascot(bot?.mascot))
  const [previewState, setPreviewState] = useState<MascotStateId>('idle')
  const mascotTimer = useRef<number | null>(null)
  const pendingMascotRef = useRef<BotMascotSettings | null>(null)
  const botIdRef = useRef<string | null>(bot?.id ?? null)
  const onChangedRef = useRef(onChanged)

  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [renamePending, setRenamePending] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)

  const cancelRename = useCallback(() => {
    setRenaming(false)
    setRenameError(null)
  }, [])

  const startRename = useCallback(() => {
    if (!bot) return
    setNameDraft(bot.name)
    setRenameError(null)
    setRenaming(true)
  }, [bot])

  const submitRename = useCallback(async () => {
    if (!bot || renamePending) return
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === bot.name) {
      cancelRename()
      return
    }
    setRenamePending(true)
    setRenameError(null)
    try {
      const updated = await patchBot(bot.id, { name: trimmed })
      onChanged(updated)
      setRenaming(false)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err))
    } finally {
      setRenamePending(false)
    }
  }, [bot, nameDraft, renamePending, cancelRename, onChanged])

  const botId = bot?.id ?? null

  useEffect(() => {
    if (!bot) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [bot, onClose])

  const update = useCallback(async (patch: Parameters<typeof patchBot>[1]) => {
    if (!botId) return
    setBusy(true)
    setError(null)
    try {
      onChanged(await patchBot(botId, patch))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [botId, onChanged])

  const commitHeartbeatInterval = useCallback((minutes: number) => {
    void update({ heartbeat: { intervalMinutes: minutes } })
  }, [update])

  const scheduleMascotSave = useCallback((next: BotMascotSettings) => {
    setMascotDraft(next)
    pendingMascotRef.current = next
    if (mascotTimer.current !== null) window.clearTimeout(mascotTimer.current)
    mascotTimer.current = window.setTimeout(() => {
      mascotTimer.current = null
      const payload = pendingMascotRef.current
      pendingMascotRef.current = null
      if (payload) void update({ mascot: payload })
    }, 350)
  }, [update])

  useEffect(() => {
    botIdRef.current = botId
    onChangedRef.current = onChanged
  }, [botId, onChanged])

  useEffect(() => () => {
    if (mascotTimer.current !== null) {
      window.clearTimeout(mascotTimer.current)
      mascotTimer.current = null
    }
    const pending = pendingMascotRef.current
    pendingMascotRef.current = null
    if (pending && botIdRef.current) {
      void patchBot(botIdRef.current, { mascot: pending })
        .then((updated) => onChangedRef.current(updated))
        .catch(() => {})
    }
  }, [])

  const panelRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  useDialogFocusTrap(panelRef, { enabled: Boolean(bot) })
  useModalIsolation(overlayRef, { enabled: Boolean(bot) })

  if (!bot) return null

  const heartbeat = bot.heartbeat
  const secondColorLabelKey: Parameters<typeof t>[0] =
    mascotDraft.shape === 'deskbot' ? 'botMascotScreenGlow' : 'botMascotEye'

  return (
    <div
      ref={overlayRef}
      className={DIALOG_OVERLAY}
      role="dialog"
      aria-modal="true"
      aria-label={t('botSettings')}
    >
      <button type="button" className="absolute inset-0 cursor-default" aria-label={t('close')} onClick={onClose} />
      <div ref={panelRef} className={cn(DIALOG_CARD, 'relative max-w-xl')}>
        <div className="flex items-center gap-3 border-b border-border px-5 py-3">
          <BotMascot state="idle" size={44} look={mascotDraft} className="shrink-0" />
          <div className="min-w-0 flex-1">
            {!renaming ? (
              <button
                type="button"
                className="flex min-w-0 items-center gap-1.5 text-left"
                onClick={startRename}
                aria-label={t('botRename')}
                title={t('botRename')}
              >
                <span className="truncate text-sm font-semibold">{bot.name}</span>
                <Pencil className="size-3 shrink-0 text-muted-foreground/50 transition-colors hover:text-muted-foreground" />
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <input
                  className={cn(DIALOG_FIELD, 'h-8 min-w-0 flex-1 px-2 py-1 text-sm')}
                  value={nameDraft}
                  autoFocus
                  disabled={renamePending}
                  maxLength={40}
                  aria-label={t('newBotName')}
                  onChange={(event) => setNameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void submitRename()
                    }
                    if (event.key === 'Escape') {
                      event.stopPropagation()
                      cancelRename()
                    }
                  }}
                  onBlur={cancelRename}
                />
                {renamePending ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" /> : null}
              </div>
            )}
            <div className="text-[11px] leading-4 text-muted-foreground">{t('botSettings')}</div>
            {renameError ? <div className="text-[11px] leading-4 text-destructive">{renameError}</div> : null}
          </div>
          <button type="button" className={DIALOG_GHOST} onClick={onClose}>{t('close')}</button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <section className="mb-5">
            <div className="mb-2 text-[11px] leading-4 text-muted-foreground">{t('botMascot')}</div>
            <div
              data-mascot-playground
              className="mb-3 flex items-center gap-3.5 rounded-xl border border-border bg-muted/50 p-3"
            >
              <div className="flex size-[84px] shrink-0 items-center justify-center overflow-visible rounded-lg bg-background">
                <BotMascot
                  state={previewState}
                  size={68}
                  look={mascotDraft}
                  title={resolveMascotTitle(previewState)}
                  interactive
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap gap-1.5" role="group" aria-label={t('botMascotPreviewStates')}>
                  {PREVIEW_STATE_OPTIONS.map((option) => {
                    const active = previewState === option.id
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-mascot-preview-state={option.id}
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-[11px] leading-4 transition-[background-color,border-color,color]',
                          active
                            ? 'border-primary bg-primary font-medium text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
                        )}
                        aria-pressed={active}
                        onClick={() => setPreviewState(option.id)}
                      >
                        {t(option.labelKey)}
                      </button>
                    )
                  })}
                </div>
                <div className="text-[11px] leading-4 text-muted-foreground">{t('botMascotPreviewHint')}</div>
              </div>
            </div>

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
                    onClick={() => scheduleMascotSave({ ...mascotDraft, shape: option.id })}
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
                      onClick={() => scheduleMascotSave({ ...mascotDraft, topper: option.id })}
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
                      onClick={() => scheduleMascotSave({ ...mascotDraft, catAccessory: option.id })}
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
                      onClick={() => scheduleMascotSave({ ...mascotDraft, deskbotAccessory: option.id })}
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
                    onClick={() => scheduleMascotSave({ ...mascotDraft, body: palette.body, eye: palette.eye })}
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
                  onChange={(event) => scheduleMascotSave({ ...mascotDraft, [field]: event.target.value.toUpperCase() })}
                />
              </div>
            ))}
            <SwitchRow
              label={t('botMascotAnimated')}
              checked={mascotDraft.animated}
              onToggle={() => scheduleMascotSave({ ...mascotDraft, animated: !mascotDraft.animated })}
              hint={t('botMascotAnimatedHint')}
            />
            <SwitchRow
              label={t('botMascotComposer')}
              checked={mascotDraft.showOnComposer !== false}
              onToggle={() => scheduleMascotSave({ ...mascotDraft, showOnComposer: mascotDraft.showOnComposer === false })}
              hint={t('botMascotComposerHint')}
            />
          </section>

          <section className="mb-5">
            <div className="mb-1 text-[11px] leading-4 text-muted-foreground">{t('botHeartbeat')}</div>
            <SwitchRow
              label={t('botHeartbeatEnabled')}
              checked={heartbeat?.enabled !== false}
              disabled={busy}
              onToggle={() => void update({ heartbeat: { enabled: heartbeat?.enabled === false } })}
            />
            <SwitchRow
              label={t('botHeartbeatAlwaysWake')}
              checked={heartbeat?.alwaysWake === true}
              disabled={busy}
              onToggle={() => void update({ heartbeat: { alwaysWake: !(heartbeat?.alwaysWake === true) } })}
              hint={t('botHeartbeatAlwaysWakeHint')}
            />
            <BotHeartbeatIntervalFields
              intervalMinutes={heartbeat?.intervalMinutes ?? 60}
              disabled={busy}
              onCommit={commitHeartbeatInterval}
            />
          </section>

          <BotFeedSection botId={bot.id} onError={setError} />
          <BotMemorySection botId={bot.id} onError={setError} />
          <BotWorkspaceSection botId={bot.id} workspacePath={bot.workspacePath} onError={setError} />

          {error ? <div className="mt-4 text-xs leading-5 text-destructive">{error}</div> : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
          <div>
            <button
              type="button"
              className={cn(DIALOG_GHOST, 'text-destructive hover:text-destructive')}
              disabled={busy}
              onClick={() => {
                if (!botId) return
                onDeleted(botId)
              }}
            >
              {t('botDelete')}
            </button>
            <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{t('botDeleteHint')}</div>
          </div>
          <button type="button" className={DIALOG_GHOST} onClick={onClose}>{t('close')}</button>
        </div>
      </div>
    </div>
  )
}
