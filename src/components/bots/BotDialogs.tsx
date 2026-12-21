import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Loader2, Pencil, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { showConfirm } from '@/components/ui/confirm-dialog'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import {
  DEFAULT_HEARTBEAT_MINUTES,
  fetchBot,
  patchBot,
  type BotMascot as BotMascotSettings,
  type BotSummary,
} from './bots-data'
import { BotMascot } from './mascot/BotMascot'
import {
  isMascotCatAccessory,
  isMascotDeskbotAccessory,
  isMascotShape,
  isMascotTopper,
  type MascotStateId,
} from './mascot/mascot-geometry'
import { resolveMascotTitle } from './mascot/mascot-state'
import { BotMascotAppearanceControls } from './BotMascotAppearanceControls'
import { BotReflectionSection } from './BotReflectionSection'
import {
  DIALOG_CARD,
  DIALOG_FIELD,
  DIALOG_GHOST,
  DIALOG_OVERLAY,
} from './bot-dialog-styles'
import {
  BotFeedSection,
  BotHeartbeatIntervalFields,
  BotHeartbeatStatusSummary,
  BotHeartbeatTemplateSection,
  BotMemorySection,
  BotWorkspaceSection,
  SwitchRow,
} from './BotSettingsSections'

export { NewBotDialog } from './NewBotDialog'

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
  remoteClient,
  onClose,
  onChanged,
  onDeleted,
}: {
  bot: BotSummary | null
  remoteClient?: boolean
  onClose: () => void
  onChanged: (bot: BotSummary) => void
  onDeleted: (botId: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detailBot, setDetailBot] = useState<BotSummary | null>(null)
  const [mascotDraft, setMascotDraft] = useState<BotMascotSettings>(() => normalizeDraftMascot(bot?.mascot))
  const [previewState, setPreviewState] = useState<MascotStateId>('idle')
  const mascotTimer = useRef<number | null>(null)
  const pendingMascotRef = useRef<BotMascotSettings | null>(null)
  const botIdRef = useRef<string | null>(bot?.id ?? null)
  const onChangedRef = useRef(onChanged)
  const detailRequestSeq = useRef(0)
  const [memoryRefresh, setMemoryRefresh] = useState(0)
  const refreshMemory = useCallback(() => setMemoryRefresh((version) => version + 1), [])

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

  const reloadDetail = useCallback(() => {
    if (!botId) return
    const requestSeq = ++detailRequestSeq.current
    void fetchBot(botId)
      .then((fresh) => {
        if (detailRequestSeq.current !== requestSeq) return
        setDetailBot(fresh)
      })
      .catch(() => {})
  }, [botId])

  useEffect(() => {
    reloadDetail()
  }, [reloadDetail])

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
      const updated = await patchBot(botId, patch)
      setDetailBot(updated)
      onChanged(updated)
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

  const activeBot = detailBot && detailBot.id === bot.id ? { ...bot, ...detailBot } : bot
  const heartbeat = activeBot.heartbeat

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
                />
                {renamePending ? (
                  <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
                ) : (
                  <>
                    <button
                      type="button"
                      className={cn(DIALOG_GHOST, 'size-7 px-0')}
                      onClick={() => void submitRename()}
                      aria-label={t('save')}
                      title={t('save')}
                    >
                      <Check className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      className={cn(DIALOG_GHOST, 'size-7 px-0')}
                      onClick={cancelRename}
                      aria-label={t('cancel')}
                      title={t('cancel')}
                    >
                      <X className="size-3.5" />
                    </button>
                  </>
                )}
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

            <BotMascotAppearanceControls mascotDraft={mascotDraft} onChange={scheduleMascotSave} />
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
              intervalMinutes={heartbeat?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES}
              disabled={busy}
              onCommit={commitHeartbeatInterval}
            />
            <BotHeartbeatStatusSummary
              botId={bot.id}
              heartbeat={heartbeat}
              busy={busy || activeBot.busy || activeBot.status === 'running'}
              onError={setError}
              onWoke={reloadDetail}
            />
          </section>

          <BotReflectionSection key={bot.id} botId={bot.id} onMemoryChange={refreshMemory} />
          <BotFeedSection
            botId={bot.id}
            heartbeatEnabled={heartbeat?.enabled !== false}
            onError={setError}
            onWoke={reloadDetail}
          />
          <BotHeartbeatTemplateSection botId={bot.id} onError={setError} />
          <BotMemorySection botId={bot.id} refresh={memoryRefresh} onError={setError} />
          <BotWorkspaceSection
            botId={bot.id}
            workspacePath={bot.workspacePath}
            remoteClient={remoteClient}
            onError={setError}
          />

          {error ? <div className="mt-4 text-xs leading-5 text-destructive">{error}</div> : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
          <div>
            <button
              type="button"
              className={cn(DIALOG_GHOST, 'hover:border-[color-mix(in_oklab,var(--destructive)_50%,transparent)] hover:bg-destructive/10 hover:text-destructive')}
              disabled={busy}
              onClick={async () => {
                if (!botId) return
                const confirmed = await showConfirm({
                  title: t('botDeleteConfirmTitle', { name: bot.name }),
                  description: t('botDeleteConfirmDescription'),
                  confirmLabel: t('botDelete'),
                  cancelLabel: t('cancel'),
                  variant: 'destructive',
                })
                if (!confirmed) return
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
