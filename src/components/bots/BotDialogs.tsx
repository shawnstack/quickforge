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
import { MASCOT_PALETTES } from './mascot/mascot-geometry'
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
  const [mascotDraft, setMascotDraft] = useState<BotMascotSettings>(
    bot?.mascot ?? { body: '#0B0B0C', eye: '#FFFFFF', animated: true, showOnComposer: true },
  )
  const mascotTimer = useRef<number | null>(null)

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
    if (mascotTimer.current !== null) window.clearTimeout(mascotTimer.current)
    mascotTimer.current = window.setTimeout(() => {
      mascotTimer.current = null
      void update({ mascot: next })
    }, 350)
  }, [update])

  useEffect(() => () => {
    if (mascotTimer.current !== null) window.clearTimeout(mascotTimer.current)
  }, [])

  const panelRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  useDialogFocusTrap(panelRef, { enabled: Boolean(bot) })
  useModalIsolation(overlayRef, { enabled: Boolean(bot) })

  if (!bot) return null

  const heartbeat = bot.heartbeat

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
            <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('botMascotPalette')}>
              {MASCOT_PALETTES.map((palette) => {
                const active = mascotDraft.body === palette.body && mascotDraft.eye === palette.eye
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
                    aria-label={palette.id}
                    aria-pressed={active}
                    title={palette.id}
                    onClick={() => scheduleMascotSave({ ...mascotDraft, body: palette.body, eye: palette.eye })}
                  />
                )
              })}
            </div>
            {([
              ['botMascotBody', 'body'],
              ['botMascotEye', 'eye'],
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
            <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{t('botDeleteHint')}</div>
          </div>
          <button type="button" className={DIALOG_GHOST} onClick={onClose}>{t('close')}</button>
        </div>
      </div>
    </div>
  )
}
