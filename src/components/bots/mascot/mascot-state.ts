import { t } from '@/lib/i18n'
import type { MascotStateId } from './mascot-geometry'

export type MascotBodyTone = 'light' | 'dark' | 'mid'

export type MascotSignals = {
  error?: string | null
  waitingForUser?: boolean
  toolRunning?: boolean
  streaming?: boolean
  justCompleted?: boolean
  paused?: boolean
}

const MASCOT_STATE_TITLE_KEYS: Record<MascotStateId, Parameters<typeof t>[0]> = {
  idle: 'botMascotStateIdle',
  thinking: 'botMascotStateThinking',
  working: 'botMascotStateWorking',
  happy: 'botMascotStateHappy',
  sleepy: 'botMascotStateSleepy',
  waiting: 'botMascotStateWaiting',
  alert: 'botMascotStateAlert',
  walk: 'botMascotStateWalk',
  peek: 'botMascotStatePeek',
  wave: 'botMascotStateWave',
  stretch: 'botMascotStateStretch',
  yawn: 'botMascotStateYawn',
  pleased: 'botMascotStatePleased',
  surprise: 'botMascotStateSurprise',
}

function linearizeChannel(value: number): number {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** 按 WCAG 相对亮度将球身色分为浅/深/中，用于深浅主题下浮空符号的对比度兜底。 */
export function resolveMascotBodyTone(hex: string): MascotBodyTone {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!match) return 'mid'
  const raw = match[1]
  const r = linearizeChannel(parseInt(raw.slice(0, 2), 16))
  const g = linearizeChannel(parseInt(raw.slice(2, 4), 16))
  const b = linearizeChannel(parseInt(raw.slice(4, 6), 16))
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  if (luminance >= 0.55) return 'light'
  if (luminance <= 0.14) return 'dark'
  return 'mid'
}

/**
 * 纯函数：状态信号 → 动作。优先级从上到下，
 * 越靠上越「需要人知道」，所以出错和等审批压过正在干活。
 */
export function resolveMascotState(signals: MascotSignals): MascotStateId {
  if (signals.error) return 'alert'
  if (signals.waitingForUser) return 'waiting'
  if (signals.toolRunning) return 'working'
  if (signals.streaming) return 'thinking'
  if (signals.justCompleted) return 'happy'
  if (signals.paused) return 'sleepy'
  return 'idle'
}

/** 生成宠物多语言提示文案：alert 区分出错与等待确认，其余全部走 i18n 词典。 */
export function resolveMascotTitle(
  state: MascotStateId,
  signals?: Pick<MascotSignals, 'error' | 'waitingForUser'>,
): string {
  if (state === 'alert') {
    if (signals?.error) return t('botMascotStateError')
    if (signals?.waitingForUser) return t('botMascotStateWaiting')
  }
  return t(MASCOT_STATE_TITLE_KEYS[state])
}

function scrollAndFocusElement(element: HTMLElement): void {
  element.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const focusable = element.querySelector<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )
  if (focusable) {
    focusable.focus({ preventScroll: true })
  } else if (element.tabIndex >= 0) {
    element.focus({ preventScroll: true })
  }
}

/** 点击 waiting / alert 态大宠物时，在对话区平滑定位到待处理卡片或错误提示。 */
export function locateChatMascotTarget(kind: 'waiting' | 'error'): boolean {
  if (typeof document === 'undefined') return false
  const container = document.querySelector<HTMLElement>('.qf-scroll-container')
  const scope: ParentNode = container ?? document
  if (kind === 'waiting') {
    const cards = scope.querySelectorAll<HTMLElement>(
      '[data-tool-approval], [data-pending-ask], .quickforge-approval-card, .quickforge-ask-card',
    )
    const target = cards[cards.length - 1]
    if (target) {
      scrollAndFocusElement(target)
      return true
    }
    if (container) {
      const buttons = container.querySelectorAll<HTMLElement>('button:not([disabled])')
      const lastButton = buttons[buttons.length - 1]
      if (lastButton) {
        scrollAndFocusElement(lastButton)
        return true
      }
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
      return true
    }
    return false
  }

  const errors = scope.querySelectorAll<HTMLElement>(
    '.quickforge-error-line, [data-error-banner], [role="alert"]',
  )
  const target = errors[errors.length - 1]
  if (target) {
    scrollAndFocusElement(target)
    return true
  }
  if (container) {
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
    return true
  }
  return false
}
