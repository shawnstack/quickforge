import { useEffect, useRef, useState } from 'react'
import { MASCOT_DURATIONS, type MascotStateId } from './mascot-geometry'

export const MASCOT_PRAISE_WORDS = [
  '谢谢', '感谢', '太棒', '棒极了', '厉害', '好样的', '干得漂亮', '真不错', '靠谱', '点赞',
  'thank', 'thanks', 'nice', 'great', 'good job', 'well done', 'awesome', 'perfect',
] as const

/** 判断一条消息是否在夸 bot（不区分大小写）。 */
export function containsPraise(text: string): boolean {
  const lower = text.toLowerCase()
  return MASCOT_PRAISE_WORDS.some((word) => lower.includes(word))
}

export const MASCOT_STRETCH_FIRST_MS = 35_000
export const MASCOT_STRETCH_GAP_MIN_MS = 35_000
export const MASCOT_STRETCH_GAP_MAX_MS = 55_000
export const MASCOT_YAWN_AFTER_MS = 180_000
export const MASCOT_PEEK_LINGER_MS = 2_500

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * @param enabled       bot 模式且输入框上方那只显示且开了动画
 * @param businessState useMascotState 的业务状态（不含动作）
 * @param strolling     正在溜达（walk 占住 data-state，小动作不抢）
 * @param activeBotId   当前 bot；切换（含进入）时打招呼
 * @param praiseCounter 发送的消息里带夸奖词时 +1；在下一个 happy 窗口（回答完成）换成 pleased
 */
export function useMascotActions(
  enabled: boolean,
  businessState: MascotStateId,
  strolling: boolean,
  activeBotId: string | null | undefined,
  praiseCounter: number,
): MascotStateId | null {
  const botId = activeBotId ?? null
  const idle = enabled && businessState === 'idle' && !strolling
  const [wave, setWave] = useState(false)
  const [ambient, setAmbient] = useState<'stretch' | 'yawn' | null>(null)
  const [peeking, setPeeking] = useState(false)
  const [pendingPraiseBot, setPendingPraiseBot] = useState<string | null | undefined>(undefined)
  const pendingPraise = pendingPraiseBot !== undefined && pendingPraiseBot === botId
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const seenBotRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) {
      seenBotRef.current = undefined
      return
    }
    if (seenBotRef.current === undefined) {
      seenBotRef.current = botId
      return
    }
    if (seenBotRef.current === botId) return
    seenBotRef.current = botId
    setWave(true)
    const stop = window.setTimeout(() => setWave(false), MASCOT_DURATIONS.wave * 1000)
    return () => {
      window.clearTimeout(stop)
      if (mountedRef.current) setWave(false)
    }
  }, [enabled, botId])

  useEffect(() => {
    if (!idle || prefersReducedMotion()) return
    let gapTimer: number | undefined
    let actTimer: number | undefined
    let yawned = false

    const schedule = (delayMs: number) => {
      gapTimer = window.setTimeout(() => {
        const act = (!yawned && Date.now() - startedAt >= MASCOT_YAWN_AFTER_MS) ? 'yawn' : 'stretch'
        if (act === 'yawn') yawned = true
        setAmbient(act)
        actTimer = window.setTimeout(() => {
          setAmbient(null)
          schedule(MASCOT_STRETCH_GAP_MIN_MS
            + Math.random() * (MASCOT_STRETCH_GAP_MAX_MS - MASCOT_STRETCH_GAP_MIN_MS))
        }, MASCOT_DURATIONS[act] * 1000)
      }, delayMs)
    }

    const startedAt = Date.now()
    schedule(MASCOT_STRETCH_FIRST_MS)
    return () => {
      if (gapTimer !== undefined) window.clearTimeout(gapTimer)
      if (actTimer !== undefined) window.clearTimeout(actTimer)
      if (mountedRef.current) setAmbient(null)
    }
  }, [idle])

  useEffect(() => {
    if (!enabled) return
    let lingerTimer: number | undefined
    const inComposer = (target: EventTarget | null) => {
      const el = target instanceof HTMLElement ? target : null
      if (!el) return false
      const composer = el.closest('.quickforge-composer')
      return Boolean(composer && (el instanceof HTMLTextAreaElement || el.isContentEditable))
    }
    const onInput = (e: Event) => {
      if (!inComposer(e.target)) return
      const value = e.target instanceof HTMLTextAreaElement ? e.target.value
        : (e.target instanceof HTMLElement ? e.target.textContent : '') ?? ''
      if (!value.trim()) return
      setPeeking(true)
      if (lingerTimer !== undefined) window.clearTimeout(lingerTimer)
      lingerTimer = window.setTimeout(() => setPeeking(false), MASCOT_PEEK_LINGER_MS)
    }
    document.addEventListener('input', onInput)
    return () => {
      document.removeEventListener('input', onInput)
      if (lingerTimer !== undefined) window.clearTimeout(lingerTimer)
      if (mountedRef.current) setPeeking(false)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    return () => {
      if (mountedRef.current) setPendingPraiseBot(undefined)
    }
  }, [enabled])

  const lastPraiseCounterRef = useRef(0)
  useEffect(() => {
    if (praiseCounter <= lastPraiseCounterRef.current) return
    lastPraiseCounterRef.current = praiseCounter
    const targetBotId = botId
    const mark = window.setTimeout(() => setPendingPraiseBot(targetBotId), 0)
    return () => window.clearTimeout(mark)
  }, [praiseCounter, botId])
  useEffect(() => {
    if (!enabled || !pendingPraise || businessState !== 'happy') return
    const done = window.setTimeout(() => setPendingPraiseBot(undefined), MASCOT_DURATIONS.pleased * 1000)
    return () => {
      window.clearTimeout(done)
      if (mountedRef.current) setPendingPraiseBot(undefined)
    }
  }, [enabled, pendingPraise, businessState])

  if (!enabled) return null
  if (peeking && idle) return 'peek'
  if (wave && idle) return 'wave'
  if (ambient && idle) return ambient
  if (pendingPraise && businessState === 'happy') return 'pleased'
  return null
}
