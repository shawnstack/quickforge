import { slashIcons } from './slash-icons'
import { t } from '@/lib/i18n'
import type { MessageEditorElement } from './chat-utils'

type SlashInvocationKind = 'skill' | 'agent'

export type SlashInvocation = {
  kind: SlashInvocationKind
  name: string
  cmd: string
}

const SLASH_INVOCATION_TEXT_CLASS = 'quickforge-slash-source-text'

const SLASH_INVOCATION_PATTERN = /^\/(skill|agent)[\s]+(\S+)(?=\s|$)/i

/**
 * 解析文本开头的 slash 调用前缀；name 后必须紧跟空格或行尾（避免打字中途闪切）。
 * cmd 保留用户实际输入的大小写，长度与原文前缀严格一致（幽灵层按 cmd.length 切片）。
 */
export function parseSlashInvocationPrefix(text: string): SlashInvocation | null {
  const match = SLASH_INVOCATION_PATTERN.exec(text)
  if (!match) return null
  return {
    kind: match[1].toLowerCase() as SlashInvocationKind,
    name: match[2],
    cmd: `/${match[1]} ${match[2]}`,
  }
}

/** 当前文本是否仍是该 cmd 的有效选中态：大小写不敏感前缀匹配 + 词边界（空格/行尾）。 */
export function slashInvocationPrefixMatches(text: string, cmd: string): boolean {
  if (!text.toLowerCase().startsWith(cmd.toLowerCase())) return false
  const next = text.charAt(cmd.length)
  return next === '' || /\s/.test(next)
}

type SlashChipTextPlan = {
  invocation: SlashInvocation
  prefix: string
  rest: string
}

export function planSlashChipText(content: string): SlashChipTextPlan | null {
  const invocation = parseSlashInvocationPrefix(content)
  if (!invocation) return null
  const after = content.slice(invocation.cmd.length)
  const space = after.startsWith(' ') ? ' ' : ''
  return { invocation, prefix: content.slice(0, invocation.cmd.length) + space, rest: after.slice(space.length) }
}

/** 光标对齐补偿：spacer 宽度 = max(0, 前缀文本宽度 - chip 实际宽度)。 */
export function slashChipSpacerWidth(prefixWidth: number, chipWidth: number): number {
  const prefix = Number.isFinite(prefixWidth) ? prefixWidth : 0
  const chip = Number.isFinite(chipWidth) ? chipWidth : 0
  return Math.max(0, prefix - chip)
}

// ---------------------------------------------------------------------------
// 共享 chip 元素（输入框覆盖层 + 消息流装饰）
// ---------------------------------------------------------------------------

/** 创建 chip 元素：quickforge-slash-chip + kind 变体，title 为完整命令原文。 */
export function createSlashChipElement(invocation: SlashInvocation): HTMLElement {
  const chip = document.createElement('span')
  chip.className = `quickforge-slash-chip quickforge-slash-chip-${invocation.kind}`
  const icon = document.createElement('span')
  icon.className = 'quickforge-slash-chip-icon'
  icon.innerHTML = slashIcons[invocation.kind]
  const name = document.createElement('span')
  name.className = 'quickforge-slash-chip-name'
  name.textContent = invocation.name
  chip.append(icon, name)
  chip.title = invocation.cmd
  chip.setAttribute(
    'aria-label',
    `${t(invocation.kind === 'skill' ? 'slashGroupSkills' : 'slashGroupAgents')} · ${invocation.name}`,
  )
  return chip
}

type SlashChipTextMetrics = {
  fontFamily: string
  fontSize: string
  fontWeight: string
  letterSpacing: string
  lineHeight: string
  tabSize: string
  paddingTop: string
  paddingRight: string
  paddingBottom: string
  paddingLeft: string
}

export type SlashChipEnv = {
  /** 读取 textarea 的字体/行高/缩进度量（幽灵层换行与 textarea 保持一致）。 */
  getFont(element: HTMLElement): SlashChipTextMetrics
  /** 按字体度量文本宽度（canvas.measureText）。 */
  measure(text: string, metrics: SlashChipTextMetrics): number
  /** chip 渲染后的实际宽度。 */
  measureElementWidth(element: HTMLElement): number
  /** 监听元素尺寸变化（字号设置/自动增高重同步），返回取消函数。 */
  observeResize(element: HTMLElement, callback: () => void): () => void
}

const FONT_METRIC_KEYS = [
  'fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight',
  'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
] as const

const EMPTY_METRICS: SlashChipTextMetrics = {
  fontFamily: '',
  fontSize: '',
  fontWeight: '',
  letterSpacing: '',
  lineHeight: '',
  tabSize: '',
  paddingTop: '',
  paddingRight: '',
  paddingBottom: '',
  paddingLeft: '',
}

let measureContext: CanvasRenderingContext2D | null | undefined

function defaultMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext !== undefined) return measureContext
  measureContext = null
  try {
    const canvas = document.createElement('canvas')
    measureContext = canvas.getContext?.('2d') ?? null
  } catch {
    measureContext = null
  }
  return measureContext
}

const defaultEnv: SlashChipEnv = {
  getFont(element) {
    const win = typeof window !== 'undefined' ? window : undefined
    if (!win?.getComputedStyle) return EMPTY_METRICS
    const style = win.getComputedStyle(element)
    return {
      fontFamily: style.fontFamily ?? '',
      fontSize: style.fontSize ?? '',
      fontWeight: style.fontWeight ?? '',
      letterSpacing: style.letterSpacing ?? '',
      lineHeight: style.lineHeight ?? '',
      tabSize: style.tabSize ?? '',
      paddingTop: style.paddingTop ?? '',
      paddingRight: style.paddingRight ?? '',
      paddingBottom: style.paddingBottom ?? '',
      paddingLeft: style.paddingLeft ?? '',
    }
  },
  measure(text, metrics) {
    const ctx = defaultMeasureContext()
    if (!ctx) return 0
    try {
      ctx.font = `${metrics.fontWeight} ${metrics.fontSize} ${metrics.fontFamily}`.trim()
      const withSpacing = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
      if (metrics.letterSpacing) withSpacing.letterSpacing = metrics.letterSpacing
      return ctx.measureText(text).width
    } catch {
      return 0
    }
  },
  measureElementWidth(element) {
    const rect = element.getBoundingClientRect?.()
    return element.offsetWidth ?? rect?.width ?? 0
  },
  observeResize(element, callback) {
    if (typeof ResizeObserver === 'undefined') return () => {}
    const observer = new ResizeObserver(() => callback())
    observer.observe(element)
    return () => observer.disconnect()
  },
}

type SlashInvocationChip = {
  /** 进入选中态并挂覆盖层（显式选中 / 自动 engage 共用；重置 dismissed）。 */
  engage(invocation: SlashInvocation): void
  isActive(): boolean
  getInvocation(): SlashInvocation | null
  /** Escape 后同前缀不再自动 engage（显式 engage 会重置）。 */
  isDismissed(cmd: string): boolean
  /** 每次输入同步入口：前缀失配自毁（文本不动），匹配则同步幽灵文本与几何。 */
  update(text?: string): void
  /** 退出选中态：仅卸覆盖层与状态，不改文本；记住 dismissed 前缀。 */
  clear(): void
  /** 从 textarea 删除 cmd 前缀（含紧随一个空格），保留其余任务文本并聚焦。 */
  removePrefix(): void
  /** 彻底清理：覆盖层、事件监听、textarea class。 */
  cleanup(): void
}

export function createSlashInvocationChip(options: { panel: HTMLElement; env?: Partial<SlashChipEnv> }): SlashInvocationChip {
  const { panel } = options
  const env: SlashChipEnv = { ...defaultEnv, ...options.env }

  let invocation: SlashInvocation | null = null
  let dismissedCmd: string | null = null
  let composing = false
  let preeditText: string | null = null

  let editor: MessageEditorElement | null = null
  let textarea: HTMLTextAreaElement | null = null
  let shell: HTMLElement | null = null
  let overlay: HTMLElement | null = null
  let ghost: HTMLElement | null = null
  let chipEl: HTMLElement | null = null
  let spacer: HTMLElement | null = null
  let textNode: Text | null = null
  let preeditEl: HTMLElement | null = null
  let stopTextareaResizeObserve: (() => void) | null = null
  let stopShellResizeObserve: (() => void) | null = null
  let lastAppliedFont: SlashChipTextMetrics | null = null
  let lastGeometry: { left: string; top: string; width: string | null; height: string | null } | null = null
  let scrollSyncFrame: number | null = null

  const cancelScheduledScrollSync = () => {
    if (scrollSyncFrame === null) return
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(scrollSyncFrame)
    }
    scrollSyncFrame = null
  }

  const sameFontMetrics = (a: SlashChipTextMetrics | null, b: SlashChipTextMetrics) =>
    Boolean(a && FONT_METRIC_KEYS.every((key) => a[key] === b[key]))

  const readText = () => {
    const currentEditor = panel.querySelector<MessageEditorElement>('.qf-message-editor')
    const currentTextarea = currentEditor?.querySelector<HTMLTextAreaElement>('textarea')
    return currentEditor?.value ?? currentTextarea?.value ?? ''
  }

  const resolveTargets = () => {
    editor = panel.querySelector<MessageEditorElement>('.qf-message-editor')
    textarea = editor?.querySelector<HTMLTextAreaElement>('textarea') ?? null
    shell = (editor?.closest('.quickforge-composer-shell') as HTMLElement | null) ?? null
    return Boolean(editor && textarea && shell)
  }

  const handleCompositionStart = (event?: { data?: string }) => {
    composing = true
    preeditText = event?.data ?? ''
    if (invocation) render(readText())
  }

  const handleCompositionUpdate = (event?: { data?: string }) => {
    if (!composing) return
    preeditText = event?.data ?? ''
    if (invocation) render(readText())
  }

  const handleCompositionEnd = (event?: { data?: string }) => {
    composing = false
    const finalText = event?.data
    const text = readText()
    preeditText = null
    if (!invocation) return
    if (finalText && !text.includes(finalText)) {
      render(`${text}${finalText}`)
      return
    }
    update(text)
  }

  const handleScroll = () => {
    if (!ghost || !textarea) return
    if (typeof textarea.scrollTop === 'number' && typeof ghost.scrollTop === 'number') ghost.scrollTop = textarea.scrollTop
  }

  const scheduleScrollSync = () => {
    if (!ghost || !textarea) return
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      handleScroll()
      return
    }
    if (scrollSyncFrame !== null) return
    scrollSyncFrame = window.requestAnimationFrame(() => {
      scrollSyncFrame = null
      handleScroll()
    })
  }

  const handleSelectionChange = () => {
    if (!invocation || composing || !textarea) return
    if (typeof textarea.isConnected === 'boolean' && !textarea.isConnected) return
    const start = textarea.selectionStart
    if (typeof start !== 'number') return
    if (start < invocation.cmd.length) {
      if (overlay) overlay.style.display = 'none'
      textarea.classList.remove(SLASH_INVOCATION_TEXT_CLASS)
    } else {
      if (overlay) overlay.style.display = ''
      textarea.classList.add(SLASH_INVOCATION_TEXT_CLASS)
    }
  }

  const handleChipPointerDown = (event?: { preventDefault?: () => void }) => {
    event?.preventDefault?.()
    if (!textarea) return
    const text = textarea.value ?? ''
    textarea.focus?.()
    textarea.selectionStart = text.length
    textarea.selectionEnd = text.length
  }

  const attachListeners = () => {
    if (!textarea) return
    textarea.addEventListener('compositionstart', handleCompositionStart)
    textarea.addEventListener('compositionupdate', handleCompositionUpdate)
    textarea.addEventListener('compositionend', handleCompositionEnd)
    textarea.addEventListener('scroll', handleScroll)
    globalThis.document?.addEventListener?.('selectionchange', handleSelectionChange)
    stopTextareaResizeObserve = env.observeResize(textarea, () => {
      syncMetricsAndLayout()
    })
    const currentShell = shell
    if (currentShell && currentShell !== textarea) {
      stopShellResizeObserve = env.observeResize(currentShell, () => {
        syncMetricsAndLayout()
      })
    }
  }

  const detachListeners = () => {
    textarea?.removeEventListener?.('compositionstart', handleCompositionStart)
    textarea?.removeEventListener?.('compositionupdate', handleCompositionUpdate)
    textarea?.removeEventListener?.('compositionend', handleCompositionEnd)
    textarea?.removeEventListener?.('scroll', handleScroll)
    globalThis.document?.removeEventListener?.('selectionchange', handleSelectionChange)
    stopTextareaResizeObserve?.()
    stopTextareaResizeObserve = null
    stopShellResizeObserve?.()
    stopShellResizeObserve = null
  }

  const teardown = () => {
    cancelScheduledScrollSync()
    detachListeners()
    overlay?.remove()
    overlay = null
    ghost = null
    chipEl = null
    spacer = null
    textNode = null
    preeditEl = null
    lastAppliedFont = null
    lastGeometry = null
    textarea?.classList?.remove(SLASH_INVOCATION_TEXT_CLASS)
    invocation = null
    preeditText = null
  }

  const buildOverlay = () => {
    overlay = document.createElement('div')
    overlay.className = 'quickforge-slash-overlay'
    overlay.setAttribute('aria-hidden', 'true')
    ghost = document.createElement('div')
    ghost.className = 'quickforge-slash-ghost'
    overlay.append(ghost)
    shell?.append(overlay)
  }

  const renderChipContent = (next: SlashInvocation) => {
    if (!ghost) return
    chipEl?.remove()
    spacer?.remove()
    textNode?.remove()
    preeditEl?.remove()
    chipEl = createSlashChipElement(next)
    chipEl.addEventListener('pointerdown', handleChipPointerDown)
    spacer = document.createElement('span')
    spacer.className = 'quickforge-slash-spacer'
    textNode = document.createTextNode('')
    preeditEl = document.createElement('span')
    preeditEl.className = 'quickforge-slash-preedit'
    ghost.append(chipEl, spacer, textNode, preeditEl)
  }

  const syncGhostFont = (): SlashChipTextMetrics | null => {
    if (!ghost || !textarea) return null
    const metrics = env.getFont(textarea)
    if (!sameFontMetrics(lastAppliedFont, metrics)) {
      const style = ghost.style
      for (const key of FONT_METRIC_KEYS) style[key] = metrics[key]
      lastAppliedFont = metrics
    }
    return metrics
  }

  const syncGeometry = () => {
    if (!overlay || !shell || !textarea) return
    if (typeof shell.getBoundingClientRect !== 'function' || typeof textarea.getBoundingClientRect !== 'function') return
    const shellRect = shell.getBoundingClientRect()
    const textareaRect = textarea.getBoundingClientRect()
    const left = `${textareaRect.left - shellRect.left}px`
    const top = `${textareaRect.top - shellRect.top}px`
    const width = Number.isFinite(textarea.clientWidth) ? `${textarea.clientWidth}px` : null
    const height = Number.isFinite(textarea.clientHeight) ? `${textarea.clientHeight}px` : null
    if (
      lastGeometry
      && lastGeometry.left === left
      && lastGeometry.top === top
      && lastGeometry.width === width
      && lastGeometry.height === height
    ) {
      return
    }
    overlay.style.left = left
    overlay.style.top = top
    if (width !== null) overlay.style.width = width
    if (height !== null) overlay.style.height = height
    lastGeometry = { left, top, width, height }
  }

  const syncSpacer = (cachedMetrics?: SlashChipTextMetrics | null) => {
    if (!invocation || !spacer || !chipEl || !textarea) return
    const metrics = cachedMetrics ?? env.getFont(textarea)
    const prefixWidth = env.measure(invocation.cmd, metrics)
    const chipWidth = env.measureElementWidth(chipEl)
    spacer.style.width = `${slashChipSpacerWidth(prefixWidth, chipWidth)}px`
  }

  const syncMetricsAndLayout = () => {
    if (!invocation) return
    const metrics = syncGhostFont()
    syncGeometry()
    syncSpacer(metrics)
    handleScroll()
  }

  const render = (text: string, syncLayout = false) => {
    if (!invocation) return
    let taskText = text.slice(invocation.cmd.length)
    let preedit = ''
    if (composing && preeditText !== null) {
      if (preeditText && taskText.endsWith(preeditText)) {
        taskText = taskText.slice(0, taskText.length - preeditText.length)
      }
      preedit = preeditText
    }
    if (textNode && textNode.textContent !== taskText) textNode.textContent = taskText
    if (preeditEl && preeditEl.textContent !== preedit) preeditEl.textContent = preedit
    if (syncLayout) {
      syncMetricsAndLayout()
      return
    }
    scheduleScrollSync()
  }

  const engage = (next: SlashInvocation) => {
    detachListeners()
    if (!resolveTargets()) {
      teardown()
      return
    }
    const previous = invocation
    invocation = next
    dismissedCmd = null
    lastAppliedFont = null
    lastGeometry = null
    if (!overlay) buildOverlay()
    else if (overlay.parentElement !== shell) shell?.append(overlay)
    if (!chipEl || !previous || previous.cmd !== next.cmd || previous.kind !== next.kind) renderChipContent(next)
    attachListeners()
    textarea?.classList?.add(SLASH_INVOCATION_TEXT_CLASS)
    render(readText(), true)
  }

  const update = (text?: string) => {
    if (!invocation) return
    const value = text ?? readText()
    if (composing) {
      render(value)
      return
    }
    if (!slashInvocationPrefixMatches(value, invocation.cmd)) {
      teardown()
      return
    }
    let rebuilt = false
    const overlayDisconnected = !overlay || (typeof overlay.isConnected === 'boolean' ? !overlay.isConnected : !overlay.parentElement)
    const textareaDisconnected = !textarea || (typeof textarea.isConnected === 'boolean' && !textarea.isConnected)
    if (overlayDisconnected || textareaDisconnected) {
      detachListeners()
      if (!resolveTargets()) {
        teardown()
        return
      }
      overlay?.remove()
      overlay = null
      ghost = null
      chipEl = null
      spacer = null
      textNode = null
      lastAppliedFont = null
      lastGeometry = null
      buildOverlay()
      renderChipContent(invocation)
      attachListeners()
      textarea?.classList?.add(SLASH_INVOCATION_TEXT_CLASS)
      rebuilt = true
    }
    render(value, rebuilt)
  }

  const clear = () => {
    if (!invocation) return
    dismissedCmd = invocation.cmd.toLowerCase()
    teardown()
  }

  const removePrefix = () => {
    if (!invocation || !editor || !textarea) return
    const text = editor.value ?? textarea.value ?? ''
    if (!slashInvocationPrefixMatches(text, invocation.cmd)) {
      teardown()
      return
    }
    const end = invocation.cmd.length + (text.charAt(invocation.cmd.length) === ' ' ? 1 : 0)
    const remaining = text.slice(end)
    const editorElement = editor as MessageEditorElement & { requestUpdate?: () => void }
    editor.value = remaining
    editorElement.requestUpdate?.()
    editor.onInput?.(remaining)
    textarea.value = remaining
    if (typeof textarea.dispatchEvent === 'function' && typeof Event === 'function') {
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    }
    teardown()
    textarea.focus?.()
    textarea.selectionStart = 0
    textarea.selectionEnd = 0
  }

  return {
    engage,
    isActive: () => invocation !== null,
    getInvocation: () => invocation,
    isDismissed: (cmd: string) => dismissedCmd !== null && dismissedCmd === cmd.toLowerCase(),
    update,
    clear,
    removePrefix,
    cleanup: () => {
      dismissedCmd = null
      teardown()
    },
  }
}
