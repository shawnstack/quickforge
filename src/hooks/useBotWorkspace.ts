import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createBot as createBotRequest,
  deleteBot as deleteBotRequest,
  ensureBotSessionOpen,
  fetchBots,
  formatBotIdleReason,
  reorderBots,
  wakeBot as wakeBotRequest,
  type BotMascot,
  type BotSummary,
  type CreateBotOptions,
} from '@/components/bots/bots-data'
import { containsPraise } from '@/components/bots/mascot/use-mascot-actions'
import { useMascotState } from '@/components/bots/mascot/use-mascot-state'
import { showAlert } from '@/components/ui/confirm-dialog'
import { t } from '@/lib/i18n'
import { useActiveLanHost } from '@/lib/lan-host-context'
import { logger } from '@/lib/logger'
import { useUIStore } from '@/stores/ui-store'

type BotAgentLike = {
  sessionId: string
  state: {
    isStreaming?: boolean
    errorMessage?: string | null
    pendingToolCalls?: Set<string> | string[]
    pendingToolApproval?: unknown
    pendingAsk?: unknown
  }
} | null | undefined

const BOTS_POLL_MS = 30_000

/** Bot 工作区状态：
 *
 *  一个 bot = 一条持久会话 + 一个独占目录。Bots 作为侧栏一级分区常驻显示，
 *  这里收拢 bot 列表的常驻加载 / 轮询 / 局域网主机热切换隔离 / 增删改 / 拖动排序 / 催醒，
 *  以及主区 Bot 吉祥物的状态派生。
 */
export function useBotWorkspace(context: {
  needsModelSetup: boolean
  currentSessionId: string | undefined
  agent: BotAgentLike
  completedSessionIds: ReadonlySet<string>
  startNewDefaultSession: () => void
}) {
  const { currentSessionId, agent, completedSessionIds, startNewDefaultSession } = context

  const botMode = useUIStore((s) => s.botMode)
  const setBotMode = useUIStore((s) => s.setBotMode)
  const activeLanHost = useActiveLanHost()
  const activeHostKey = activeLanHost?.id ?? 'local'
  const lastHostKeyRef = useRef(activeHostKey)
  const [bots, setBots] = useState<BotSummary[]>([])
  const [botsLoading, setBotsLoading] = useState(true)
  const [botsError, setBotsError] = useState<string | null>(null)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [newBotPending, setNewBotPending] = useState(false)
  const [newBotError, setNewBotError] = useState<string | null>(null)
  const [botSettings, setBotSettings] = useState<BotSummary | null>(null)
  const botsSeqRef = useRef(0)

  /** refresh 只在仍是最新一次写入时落状态：序号被更新的 refresh 或本地写入推进过就丢弃响应。 */
  const refreshBots = useCallback(async (): Promise<BotSummary[]> => {
    botsSeqRef.current += 1
    const seq = botsSeqRef.current
    try {
      const list = await fetchBots()
      if (botsSeqRef.current !== seq) return list
      setBots(list)
      setBotsError(null)
      return list
    } catch (error) {
      if (botsSeqRef.current === seq) setBotsError(error instanceof Error ? error.message : String(error))
      return []
    } finally {
      if (botsSeqRef.current === seq) setBotsLoading(false)
    }
  }, [])

  useEffect(() => {
    const hostChanged = lastHostKeyRef.current !== activeHostKey
    lastHostKeyRef.current = activeHostKey
    // 切换局域网主机时递增代次丢弃旧主机在途响应，清空旧列表后再拉取目标主机的 bots。
    if (hostChanged) {
      botsSeqRef.current += 1
      setBots([])
      setBotsError(null)
      setBotsLoading(true)
      setBotSettings(null)
    }
    const timer = setTimeout(() => { void refreshBots() }, 0)
    const poll = window.setInterval(() => { void refreshBots() }, BOTS_POLL_MS)
    return () => {
      clearTimeout(timer)
      window.clearInterval(poll)
    }
  }, [activeHostKey, refreshBots])

  const openBotSession = useCallback(async (bot: BotSummary) => {
    try {
      const sessionId = await ensureBotSessionOpen(bot.id)
      useUIStore.getState().requestOpenSession(sessionId, { skipMetadataPrecheck: true })
    } catch (error) {
      void showAlert(error instanceof Error ? error.message : t('sessionNotFound'))
    }
  }, [])

  const openNewBotDialog = useCallback(() => {
    setNewBotError(null)
    setNewBotOpen(true)
  }, [])

  const closeNewBotDialog = useCallback(() => {
    setNewBotOpen(false)
  }, [])

  const handleCreateBot = useCallback(async (
    name: string,
    mascot?: Partial<BotMascot>,
    extra?: Pick<CreateBotOptions, 'goal' | 'heartbeat'>,
  ) => {
    setNewBotPending(true)
    setNewBotError(null)
    try {
      const bot = await createBotRequest(name, {
        ...(mascot ? { mascot } : {}),
        ...(extra ?? {}),
      })
      botsSeqRef.current += 1
      setBots((previous) => [...previous, bot])
      setNewBotOpen(false)
      useUIStore.getState().setBotsCollapsed(false)
      setBotMode(true)
      void openBotSession(bot)
    } catch (error) {
      setNewBotError(error instanceof Error ? error.message : String(error))
    } finally {
      setNewBotPending(false)
    }
  }, [setBotMode, openBotSession])

  const handleBotChanged = useCallback((bot: BotSummary) => {
    setBotSettings((current) => (current?.id === bot.id ? { ...current, ...bot } : current))
    botsSeqRef.current += 1
    setBots((previous) => previous.map((item) => (item.id === bot.id ? { ...item, ...bot } : item)))
  }, [])

  const handleDeleteBot = useCallback(async (botId: string) => {
    try {
      await deleteBotRequest(botId)
      const deleted = bots.find((bot) => bot.id === botId)
      const remaining = bots.filter((bot) => bot.id !== botId)
      botsSeqRef.current += 1
      setBots(remaining)
      setBotSettings(null)
      if (deleted?.sessionId && deleted.sessionId === currentSessionId) {
        const nextBot = remaining.find((bot) => bot.sessionId) ?? remaining[0]
        if (nextBot) {
          void openBotSession(nextBot)
        } else {
          setBotMode(false)
          startNewDefaultSession()
        }
      }
    } catch (error) {
      setBotsError(error instanceof Error ? error.message : String(error))
    }
  }, [bots, currentSessionId, openBotSession, setBotMode, startNewDefaultSession])

  const handleWakeBot = useCallback(async (bot: BotSummary) => {
    setBotsError(null)
    try {
      const result = await wakeBotRequest(bot.id)
      if (result && result.woke === false) {
        void showAlert(t('botWakeSkipped', { reason: formatBotIdleReason(result.reason) }))
      }
      void refreshBots()
    } catch (error) {
      setBotsError(error instanceof Error ? error.message : String(error))
    }
  }, [refreshBots])

  const handleReorderBots = useCallback(async (orderedIds: string[]) => {
    botsSeqRef.current += 1
    setBots((previous) => {
      const byId = new Map(previous.map((bot) => [bot.id, bot]))
      const next: BotSummary[] = []
      for (const id of orderedIds) {
        const bot = byId.get(id)
        if (bot) {
          next.push(bot)
          byId.delete(id)
        }
      }
      return [...next, ...byId.values()]
    })
    try {
      const list = await reorderBots(orderedIds)
      if (list.length > 0) {
        botsSeqRef.current += 1
        setBots(list)
      }
    } catch (error) {
      logger.error('Failed to reorder bots:', error)
      void refreshBots()
    }
  }, [refreshBots])

  const activeBotId = useMemo(
    () => bots.find((bot) => bot.sessionId && bot.sessionId === currentSessionId)?.id,
    [bots, currentSessionId],
  )

  const botShell = useMemo(() => ({
    bots,
    activeBotId,
    loading: botsLoading,
    error: botsError,
    onSelect: openBotSession,
    onOpenSettings: setBotSettings,
    onWake: handleWakeBot,
    onReorder: handleReorderBots,
    onStartNew: openNewBotDialog,
  }), [
    bots,
    activeBotId,
    botsLoading,
    botsError,
    openBotSession,
    handleWakeBot,
    handleReorderBots,
    openNewBotDialog,
  ])

  const activeBot = useMemo(
    () => bots.find((bot) => bot.id === activeBotId) ?? null,
    [bots, activeBotId],
  )
  const activeBotSessionId = agent?.sessionId ?? null
  const agentState = agent?.state as
    | {
        isStreaming?: boolean
        errorMessage?: string | null
        pendingToolCalls?: Set<string> | string[]
        pendingToolApproval?: unknown
        pendingAsk?: unknown
      }
    | undefined
  const pendingToolCalls = agentState?.pendingToolCalls
  const pendingToolCount = pendingToolCalls instanceof Set
    ? pendingToolCalls.size
    : (pendingToolCalls?.length ?? 0)
  const mascotState = useMascotState({
    error:
      agentState?.errorMessage ??
      (activeBot?.heartbeat?.enabled !== false ? activeBot?.heartbeat?.lastError : null) ??
      null,
    waitingForUser: Boolean(agentState?.pendingToolApproval) || Boolean(agentState?.pendingAsk),
    toolRunning: pendingToolCount > 0,
    streaming: Boolean(agentState?.isStreaming),
    justCompleted: Boolean(activeBotSessionId && completedSessionIds.has(activeBotSessionId)),
    paused: activeBot?.heartbeat?.enabled === false,
  })
  const composerMascotVisible = activeBot ? activeBot.mascot.showOnComposer !== false : true
  const [mascotPraiseCounter, setMascotPraiseCounter] = useState(0)
  const handleComposerSend = useCallback((text: string) => {
    if (containsPraise(text)) setMascotPraiseCounter((n) => n + 1)
  }, [])

  return {
    botMode,
    botShell,
    activeBot,
    mascotState,
    mascotPraiseCounter,
    composerMascotVisible,
    handleComposerSend,
    newBotOpen,
    newBotPending,
    newBotError,
    closeNewBotDialog,
    handleCreateBot,
    botSettings,
    openBotSettings: setBotSettings,
    closeBotSettings: setBotSettings,
    handleBotChanged,
    handleDeleteBot,
  }
}
