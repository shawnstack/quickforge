import type { MessageWithUsage } from '../chat-utils'
import { replaceSvg } from '../chat-utils'
import { t } from '@/lib/i18n'
import { describeTurnError, translateErrorMessage } from '@/lib/error-messages'
import { errorDetailsChevronIcon, errorWarningIcon, retryIcon } from './icons'
import {
  runTurnErrorRetry,
  turnErrorKeyOf,
  type RetryActionResult,
  type TurnErrorTracker,
  type TurnErrorView,
} from './turn-error-state'

/**
 * 回合终态错误的一行式轻量错误行。
 *
 * 聊天面板把失败的回合渲染为红色错误块（`div.bg-destructive/10` +
 * `<strong>Error:</strong>` + 原始英文 errorMessage）。本装饰器不触碰该 React
 * 节点（子节点 / className 都保持 React 原状），只把它内联 `display:none` 隐藏，
 * 并在其旁插入一个**装饰层自建**的、与「已停止 / 重新连接中 / 模型重试中」同族的
 * 轻量行：
 *
 *     ⚠ 生成失败 · <译文或原文>  [重试] [详情]
 *
 * 所有权边界（修复 `removeChild` NotFoundError）：React 仍把红块及其子节点当作
 * 自己渲染的节点，装饰层一旦 `replaceChildren` / 改 className / 移除红块，React
 * 重渲染或卸载时就会对已不存在的子节点执行 `removeChild` 而崩溃。因此：红块只读、
 * 只隐藏；行 / 重试 / 详情 / 升级提示全部是装饰层自建节点。
 *
 * - 数据层 `errorMessage` 原文不动（持久化 / 去重 / trace 比较依赖原文）；
 * - 「重试」常显在错误旁（不依赖 hover），「详情」就地展开 mono 原文——仅在
 *   已知规则命中（译文 ≠ 原文）时渲染，未匹配错误行内即原文；
 * - 重试中呈现「⟳ 正在重试…」过渡（view.retrying），重试后仍失败追加
 *   琥珀升级提示行 + 内联「切换模型」（view.escalated）；
 * - 只有尾部终态错误挂动作；历史错误仅改写呈现（icon + 一句话，无按钮）。
 * 先例：`decorateAssistantStoppedText` 对 aborted 标签的同位样式改写。
 */

/** 失败回合合成的错误 assistant 消息（stopReason=error 且带 errorMessage）。 */
export function isErrorMessage(message: MessageWithUsage): boolean {
  if (message.role !== 'assistant') return false
  const { stopReason, errorMessage } = message as { stopReason?: unknown; errorMessage?: unknown }
  return stopReason === 'error' && typeof errorMessage === 'string' && errorMessage.length > 0
}

const ERROR_LINE_CLASS = 'quickforge-error-line'
const ERROR_RETRYING_CLASS = 'quickforge-error-retrying'
const ERROR_ESCALATE_CLASS = 'quickforge-error-escalate'
const ERROR_DETAILS_CLASS = 'quickforge-error-details'
const ERROR_DETAILS_OPEN_CLASS = 'quickforge-error-details-open'

type TurnErrorRowOptions = {
  message: MessageWithUsage
  terminal: boolean
  disabled: boolean
  view: TurnErrorView
  tracker?: TurnErrorTracker
  onRetry: (() => RetryActionResult) | null
  onSwitchModel?: (anchor?: HTMLElement) => void
}

function createSwitchModelButton(onSwitchModel?: (anchor?: HTMLElement) => void): HTMLElement {
  const link = document.createElement('button')
  link.type = 'button'
  link.dataset.quickforgeAction = 'error-switch-model'
  link.className = 'quickforge-error-switch-model'
  link.title = t('errorSwitchModel')
  link.setAttribute('aria-label', t('errorSwitchModel'))
  link.textContent = t('errorSwitchModel')
  link.onclick = (event) => {
    event.stopPropagation()
    onSwitchModel?.(link)
  }
  return link
}

function createRetryButton(options: TurnErrorRowOptions): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.quickforgeAction = 'error-retry'
  button.className = 'quickforge-error-retry'
  button.title = t('retry')
  button.setAttribute('aria-label', t('retry'))
  replaceSvg(button, retryIcon)
  button.append(document.createTextNode(t('retry')))
  button.disabled = options.disabled
  button.onclick = (event) => {
    event.stopPropagation()
    if (button.disabled || !options.onRetry) return
    const errorKey = turnErrorKeyOf(options.message)
    options.tracker?.noteRetryClicked(errorKey)
    const host = button.closest<HTMLElement>('assistant-message, .qf-assistant-message')
    if (host) {
      decorateTurnErrorRow(host, {
        ...options,
        view: { retrying: true, escalated: false, retryCount: options.view.retryCount },
      })
    }
    runTurnErrorRetry(
      () => options.onRetry?.(),
      () => {
        const cancelled = options.tracker ? options.tracker.cancelRetry(errorKey) : true
        if (!cancelled || !host) return
        const row = host.querySelector<HTMLElement>(`.${ERROR_LINE_CLASS}`)
        if (!row || !row.className.split(/\s+/).includes(ERROR_RETRYING_CLASS)) return
        if (row.dataset.quickforgeErrorKey && row.dataset.quickforgeErrorKey !== errorKey) return
        const restoredView = options.tracker
          ? options.tracker.observe(true, false, errorKey)
          : { ...options.view, retrying: false }
        decorateTurnErrorRow(host, {
          ...options,
          view: restoredView,
        })
      },
    )
  }
  return button
}

function createDetailsToggle(): HTMLElement {
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.dataset.quickforgeAction = 'error-details'
  toggle.className = 'quickforge-error-details-toggle'
  toggle.title = t('errorDetailsLabel')
  toggle.setAttribute('aria-label', t('errorDetailsLabel'))
  toggle.setAttribute('aria-expanded', 'false')
  replaceSvg(toggle, errorDetailsChevronIcon)
  toggle.append(document.createTextNode(t('errorDetailsLabel')))
  toggle.onclick = (event) => {
    event.stopPropagation()
    const host = toggle.closest<HTMLElement>('assistant-message, .qf-assistant-message')
    const details = host?.querySelector<HTMLElement>(`.${ERROR_DETAILS_CLASS}`)
    if (!details) return
    const open = details.classList.toggle(ERROR_DETAILS_OPEN_CLASS)
    toggle.setAttribute('aria-expanded', String(open))
  }
  return toggle
}

/** 行内容按呈现形态整体重建；签名不变则跳过（幂等，语言切换签名变化会重建）。 */
function rowPresentationSignature(options: TurnErrorRowOptions, display: string): string {
  const { terminal, disabled, view } = options
  return [
    view.retrying ? 'retrying' : 'error',
    display,
    String(terminal),
    String(disabled),
    String(view.escalated),
    String(view.retryCount),
    t('errorLinePrefix'),
  ].join('|')
}

function applyRowChildren(
  row: HTMLElement,
  options: TurnErrorRowOptions,
  display: string,
  detailsAvailable: boolean,
  tone: 'warn' | 'danger',
  kind: string,
) {
  const { terminal, view, onRetry, tracker } = options

  row.className = view.retrying
    ? `${ERROR_LINE_CLASS} ${ERROR_RETRYING_CLASS}`
    : ERROR_LINE_CLASS
  row.dataset.tone = view.retrying || !terminal ? 'muted' : tone
  row.dataset.errorKind = kind
  row.replaceChildren()

  const top = document.createElement('div')
  top.className = 'quickforge-error-top'

  const icon = document.createElement('span')
  icon.className = 'quickforge-error-icon'
  replaceSvg(icon, view.retrying ? retryIcon : errorWarningIcon)
  top.append(icon)

  const text = document.createElement('span')
  text.className = 'quickforge-error-text'
  text.textContent = view.retrying
    ? t('errorRetryingLabel')
    : `${t('errorLinePrefix')} · ${display}`
  top.append(text)

  if (terminal && !view.retrying && onRetry) {
    top.append(createRetryButton({ ...options, tracker }))
  }

  if (terminal && !view.retrying && detailsAvailable) {
    top.append(createDetailsToggle())
  }

  row.append(top)
}

export function decorateTurnErrorRow(element: HTMLElement, options: TurnErrorRowOptions) {
  const { message, terminal, view } = options

  const existingRow = element.querySelector<HTMLElement>(`.${ERROR_LINE_CLASS}`)
  if (!isErrorMessage(message)) {
    existingRow?.remove()
    element.querySelector(`.${ERROR_ESCALATE_CLASS}`)?.remove()
    element.querySelector(`.${ERROR_DETAILS_CLASS}`)?.remove()
    return
  }
  const raw = (message as { errorMessage?: unknown }).errorMessage
  if (typeof raw !== 'string' || !raw) return
  const translated = translateErrorMessage(raw)
  const descriptor = describeTurnError(raw)
  const display = translated || raw

  const block = element.querySelector<HTMLElement>('.bg-destructive\\/10')
  if (block) block.style.display = 'none'

  const row = existingRow ?? document.createElement('div')
  if (!existingRow) {
    row.className = ERROR_LINE_CLASS
    element.append(row)
  }

  const signature = rowPresentationSignature(options, display)
  row.dataset.quickforgeErrorKey = turnErrorKeyOf(message)
  if (row.dataset.quickforgeErrorSignature !== signature) {
    row.dataset.quickforgeErrorSignature = signature
    applyRowChildren(row, options, display, translated !== raw, descriptor.tone, descriptor.kind)
    element.querySelector(`.${ERROR_DETAILS_CLASS}`)?.classList.remove(ERROR_DETAILS_OPEN_CLASS)
  }

  const host = row.parentElement ?? element
  const previousEscalate = element.querySelector<HTMLElement>(`.${ERROR_ESCALATE_CLASS}`)
  const previousDetails = element.querySelector<HTMLElement>(`.${ERROR_DETAILS_CLASS}`)
  const showEscalate = terminal && view.escalated && !view.retrying
  const showDetails = terminal && !view.retrying && translated !== raw

  if (showEscalate) {
    const escalateText = t('errorRetryEscalate', { count: String(view.retryCount) })
    const escalate = previousEscalate ?? document.createElement('div')
    escalate.className = ERROR_ESCALATE_CLASS
    if (escalate.dataset.quickforgeEscalateText !== escalateText) {
      escalate.dataset.quickforgeEscalateText = escalateText
      escalate.replaceChildren(
        document.createTextNode(escalateText),
        createSwitchModelButton(options.onSwitchModel),
      )
    }
    if (!previousEscalate) host.append(escalate)
  } else {
    previousEscalate?.remove()
  }

  if (showDetails) {
    const details = previousDetails ?? document.createElement('div')
    details.className = ERROR_DETAILS_CLASS
    const pre = details.querySelector('pre') ?? document.createElement('pre')
    if (pre.textContent !== raw) pre.textContent = raw
    if (!pre.parentElement) details.append(pre)
    if (!previousDetails) host.append(details)
  } else {
    previousDetails?.remove()
  }
}
