import { useCallback, useEffect, useRef, useState } from 'react'
import { FolderOpen, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import {
  feedBot,
  fetchBotMemory,
  formatBotIdleReason,
  heartbeatIntervalMinutes,
  isBotConflict,
  openBotWorkspace,
  type BotMemory,
  saveBotMemory,
  splitHeartbeatInterval,
  type HeartbeatIntervalUnit,
} from './bots-data'
import { DIALOG_FIELD, DIALOG_GHOST } from './bot-dialog-styles'

export { BotHeartbeatStatusSummary, BotHeartbeatTemplateSection } from './BotHeartbeatSections'

const INTERVAL_PRESETS: Array<{ amount: number; unit: HeartbeatIntervalUnit }> = [
  { amount: 5, unit: 'minutes' },
  { amount: 15, unit: 'minutes' },
  { amount: 30, unit: 'minutes' },
  { amount: 1, unit: 'hours' },
  { amount: 6, unit: 'hours' },
  { amount: 1, unit: 'days' },
]

/** 档位归属判断用：把「数值 + 单位」折成分钟，和持久化的值比。 */
function minutesOf(amount: number, unit: HeartbeatIntervalUnit) {
  return heartbeatIntervalMinutes(amount, unit) ?? 0
}

function intervalUnitLabel(unit: HeartbeatIntervalUnit) {
  if (unit === 'days') return t('heartbeatUnitDays')
  if (unit === 'hours') return t('heartbeatUnitHours')
  return t('heartbeatUnitMinutes')
}

function minutesLabel(minutes: number) {
  if (minutes >= 1440 && minutes % 1440 === 0) return t('everyDays').replace('{count}', String(minutes / 1440))
  if (minutes >= 60 && minutes % 60 === 0) return t('everyHours').replace('{count}', String(minutes / 60))
  return t('everyMinutes').replace('{count}', String(minutes))
}

/**
 * 弹窗里的开关行：label 左、switch 右，hint 换行弱化。
 * 形象/心跳开关共用同一配方，避免各写一份 drift 出不同样式。
 */
export function SwitchRow({
  label,
  checked,
  disabled,
  onToggle,
  hint,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onToggle: () => void
  hint?: string
}) {
  return (
    <div className="border-b border-border py-2 last:border-b-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 text-xs">{label}</div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          disabled={disabled}
          className={cn(
            'relative h-5 w-9 shrink-0 rounded-full transition-colors',
            checked ? 'bg-primary' : 'bg-muted',
          )}
          onClick={onToggle}
        >
          <span
            className={cn(
              'absolute top-0.5 size-4 rounded-full bg-background shadow-sm transition-[left] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)',
              checked ? 'left-[1.125rem]' : 'left-0.5',
            )}
          />
        </button>
      </div>
      {hint ? <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{hint}</div> : null}
    </div>
  )
}

/** 心跳间隔输入与快捷预设组：失焦或回车校验后提交分钟值。 */
export function BotHeartbeatIntervalFields({
  intervalMinutes,
  disabled,
  onCommit,
}: {
  intervalMinutes: number
  disabled: boolean
  onCommit: (minutes: number) => void
}) {
  const [intervalDraft, setIntervalDraft] = useState(() => splitHeartbeatInterval(intervalMinutes))

  const commitInterval = useCallback((draft: { amount: string; unit: HeartbeatIntervalUnit }) => {
    const minutes = heartbeatIntervalMinutes(draft.amount, draft.unit)
    if (minutes === null) {
      setIntervalDraft(splitHeartbeatInterval(intervalMinutes))
      return
    }
    setIntervalDraft(splitHeartbeatInterval(minutes))
    if (minutes === intervalMinutes) return
    onCommit(minutes)
  }, [intervalMinutes, onCommit])

  const commitIntervalDraft = useCallback(() => commitInterval(intervalDraft), [commitInterval, intervalDraft])

  return (
    <>
      <div className="flex items-center gap-3 py-2">
        <div className="min-w-0 flex-1 text-xs">{t('botHeartbeatInterval')}</div>
        <input
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          className="h-7 w-16 rounded-lg border border-border bg-background px-2 text-right text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          value={intervalDraft.amount}
          disabled={disabled}
          aria-label={t('botHeartbeatInterval')}
          onChange={(event) => setIntervalDraft((draft) => ({ ...draft, amount: event.target.value }))}
          onBlur={commitIntervalDraft}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            commitIntervalDraft()
          }}
        />
        <select
          className="h-7 rounded-lg border border-border bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          value={intervalDraft.unit}
          disabled={disabled}
          aria-label={t('botHeartbeatIntervalUnit')}
          onChange={(event) => {
            const next = { ...intervalDraft, unit: event.target.value as HeartbeatIntervalUnit }
            setIntervalDraft(next)
            commitInterval(next)
          }}
        >
          <option value="minutes">{t('heartbeatUnitMinutes')}</option>
          <option value="hours">{t('heartbeatUnitHours')}</option>
          <option value="days">{t('heartbeatUnitDays')}</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {INTERVAL_PRESETS.map((preset) => {
          const active = minutesOf(preset.amount, preset.unit) === intervalMinutes
          return (
            <button
              key={`${preset.amount}${preset.unit}`}
              type="button"
              className={cn(
                'h-6 rounded-full border px-2 text-[11px] transition-colors disabled:cursor-not-allowed',
                active
                  ? 'border-[color-mix(in_oklab,var(--ring)_70%,transparent)] text-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
              disabled={disabled}
              aria-pressed={active}
              onClick={() => {
                const next = { amount: String(preset.amount), unit: preset.unit }
                setIntervalDraft(next)
                commitInterval(next)
              }}
            >
              {`${preset.amount} ${intervalUnitLabel(preset.unit)}`}
            </button>
          )
        })}
      </div>
      <div className="mt-1 text-[11px] leading-4 text-muted-foreground">
        {minutesLabel(intervalMinutes)}
      </div>
      <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{t('botHeartbeatHint')}</div>
    </>
  )
}

/** 投喂分区：往 bot 收件箱投递一条待处理指令；心跳关闭时提供立刻唤醒选项。 */
export function BotFeedSection({
  botId,
  heartbeatEnabled = true,
  onError,
  onWoke,
}: {
  botId: string
  heartbeatEnabled?: boolean
  onError: (message: string | null) => void
  onWoke?: () => void
}) {
  const [feedDraft, setFeedDraft] = useState('')
  const [feeding, setFeeding] = useState(false)
  const [fedMessage, setFedMessage] = useState<string | null>(null)

  const submitFeed = async (wakeNow: boolean) => {
    if (!botId || !feedDraft.trim()) return
    setFeeding(true)
    onError(null)
    try {
      const result = await feedBot(botId, feedDraft, wakeNow ? { wakeNow: true } : undefined)
      setFeedDraft('')
      if (wakeNow) {
        setFedMessage(
          result.wakeResult?.woke === false
            ? t('botWakeSkipped', { reason: formatBotIdleReason(result.wakeResult.reason) })
            : t('botFedWoke'),
        )
        onWoke?.()
      } else {
        setFedMessage(result.willWakeSoon === false || !heartbeatEnabled ? t('botFedAsleep') : t('botFed'))
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setFeeding(false)
    }
  }

  return (
    <section className="mb-5">
      <div className="mb-1 text-[11px] leading-4 text-muted-foreground">{t('botFeed')}</div>
      <textarea
        className={cn(DIALOG_FIELD, 'min-h-20 resize-y text-xs leading-5')}
        value={feedDraft}
        placeholder={t('botFeed')}
        onChange={(event) => {
          setFeedDraft(event.target.value)
          setFedMessage(null)
        }}
        aria-label={t('botFeed')}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={DIALOG_GHOST}
          disabled={feeding || !feedDraft.trim()}
          onClick={() => void submitFeed(false)}
        >
          {feeding ? <Loader2 className="size-4 animate-spin" /> : t('botFeed')}
        </button>
        {!heartbeatEnabled ? (
          <button
            type="button"
            className={DIALOG_GHOST}
            disabled={feeding || !feedDraft.trim()}
            onClick={() => void submitFeed(true)}
          >
            {feeding ? <Loader2 className="size-4 animate-spin" /> : t('botFeedWakeNow')}
          </button>
        ) : null}
        {fedMessage ? <span className="text-[11px] text-muted-foreground">{fedMessage}</span> : null}
      </div>
      <div className="mt-1 text-[11px] leading-4 text-muted-foreground">
        {heartbeatEnabled ? t('botFeedHint') : t('botFeedAsleepHint')}
      </div>
    </section>
  )
}

type BotMemoryProps = {
  botId: string
  refresh?: number
  onError: (message: string | null) => void
}

/** 记忆编辑分区：加载并保存当前 bot 的 MEMORY.md 内容。 */
export function BotMemorySection(props: BotMemoryProps) {
  return <BotMemoryEditor key={props.botId} {...props} />
}

function BotMemoryEditor({ botId, refresh, onError }: BotMemoryProps) {
  const [current, setCurrent] = useState<BotMemory | null>(null)
  const [draft, setDraft] = useState<{ text: string; base: BotMemory } | null>(null)
  const [failed, setFailed] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [savingMemory, setSavingMemory] = useState(false)
  const [memorySaved, setMemorySaved] = useState(false)
  const [conflict, setConflict] = useState(false)
  const onErrorRef = useRef(onError)
  const generation = useRef(0)

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  const memory = draft?.text ?? current?.content ?? ''
  const loadFailed = failed && !current
  const memoryLoading = !current && !loadFailed
  const changed = conflict || !!(draft && current && (draft.base.revision !== current.revision || draft.base.content !== current.content))

  useEffect(() => {
    if (!botId || savingMemory) return
    const id = ++generation.current
    fetchBotMemory(botId)
      .then((payload) => {
        if (id !== generation.current) return
        setCurrent(payload)
        setFailed(false)
        setDraft((old) => {
          if (!old || old.text === payload.content) return null
          return old.base.content === payload.content ? { ...old, base: payload } : old
        })
      })
      .catch((err) => {
        if (id !== generation.current) return
        setFailed(true)
        onErrorRef.current(err instanceof Error ? err.message : String(err))
      })
  }, [botId, reloadNonce, refresh, savingMemory])

  useEffect(() => () => { generation.current++ }, [])

  return (
    <section className="mb-5">
      <div className="mb-1 text-[11px] leading-4 text-muted-foreground">{t('botMemory')}</div>
      {memoryLoading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />{t('loading')}
        </div>
      ) : loadFailed ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
          <span>{t('requestFailed')}</span>
          <button
            type="button"
            className={cn(DIALOG_GHOST, 'h-6 px-2 text-[11px]')}
            onClick={() => {
              onError(null)
              setFailed(false)
              setReloadNonce((count) => count + 1)
            }}
          >
            {t('retry')}
          </button>
        </div>
      ) : (
        <textarea
          className={cn(DIALOG_FIELD, 'min-h-56 resize-y font-mono text-xs leading-5')}
          value={memory}
          spellCheck={false}
          onChange={(event) => {
            const text = event.target.value
            setDraft(current && (savingMemory || text !== current.content) ? { text, base: draft?.base ?? current } : null)
            setMemorySaved(false)
          }}
          aria-label={t('botMemory')}
        />
      )}
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          className={DIALOG_GHOST}
          disabled={savingMemory || !current || changed || !botId}
          onClick={async () => {
            if (!botId || !current || changed || savingMemory) return
            const id = ++generation.current
            setSavingMemory(true)
            setMemorySaved(false)
            onError(null)
            try {
              const result = await saveBotMemory(botId, memory, current.revision)
              if (id !== generation.current) return
              const saved = { ...current, content: memory, revision: result?.revision === undefined ? current.revision : result.revision }
              setCurrent(saved)
              setDraft((old) => old && old.text !== memory ? { ...old, base: saved } : null)
              setMemorySaved(true)
            } catch (err) {
              if (id !== generation.current) return
              if (isBotConflict(err)) setConflict(true)
              else onError(err instanceof Error ? err.message : String(err))
            } finally {
              if (id === generation.current) setSavingMemory(false)
            }
          }}
        >
          {savingMemory ? <Loader2 className="size-4 animate-spin" /> : t('save')}
        </button>
        {memorySaved && current && !draft && !changed ? <span className="text-[11px] text-muted-foreground">{t('saved')}</span> : null}
      </div>
      {changed && (
        <div className="mt-2 space-y-1 text-xs" role="alert">
          <div>{t('botMemoryConflict')}</div>
          <button type="button" className={cn(DIALOG_GHOST, 'h-7 px-2 text-xs')} onClick={() => {
            setConflict(false)
            setDraft(null)
            setCurrent(null)
            setFailed(false)
            setReloadNonce((count) => count + 1)
          }}>{t('botMemoryReload')}</button>
        </div>
      )}
      <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{t('botMemoryHint')}</div>
    </section>
  )
}

/** 工作空间分区：展示本地目录并在系统文件管理器中打开（远端客户端隐藏本机打开动作）。 */
export function BotWorkspaceSection({
  botId,
  workspacePath,
  remoteClient,
  onError,
}: {
  botId: string
  workspacePath: string
  remoteClient?: boolean
  onError: (message: string | null) => void
}) {
  const [openingWorkspace, setOpeningWorkspace] = useState(false)

  return (
    <section>
      <div className="mb-1 text-[11px] leading-4 text-muted-foreground">{t('botWorkspace')}</div>
      <div className="truncate rounded-lg border border-border px-3 py-2 font-mono text-xs leading-5 text-muted-foreground">
        {workspacePath}
      </div>
      {!remoteClient ? (
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            className={cn(DIALOG_GHOST, 'gap-1.5')}
            disabled={openingWorkspace || !botId}
            onClick={async () => {
              if (!botId) return
              setOpeningWorkspace(true)
              onError(null)
              try {
                await openBotWorkspace(botId)
              } catch (err) {
                onError(err instanceof Error ? err.message : String(err))
              } finally {
                setOpeningWorkspace(false)
              }
            }}
          >
            {openingWorkspace ? <Loader2 className="size-4 animate-spin" /> : <FolderOpen className="size-4" />}
            {t('openInExplorer')}
          </button>
        </div>
      ) : null}
      <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{t('botWorkspaceHint')}</div>
    </section>
  )
}
