import { t } from '@/lib/i18n'

export const INLINE_EDITOR_HOST_CLASS = 'quickforge-inline-editor-host'
export const INLINE_EDITOR_CLASS = 'quickforge-inline-editor'
export const MESSAGE_DOOMED_CLASS = 'quickforge-message-doomed'
export const REMOVAL_DIVIDER_CLASS = 'quickforge-removal-divider'
export const EDITING_ATTR = 'quickforgeEditing'
export const EDITING_SELECTOR = '[data-quickforge-editing="true"]'

const ROW_SELECTOR = ':is(.qf-message, .qf-user-message, .qf-assistant-message)'
const CONTAINER_SELECTOR = '.user-message-container, .qf-user-message-bubble'

const INFO_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6h.01"/></svg>'
const SEND_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>'

type EditorElements = {
  host: HTMLElement
  textarea: HTMLTextAreaElement
  cancel: HTMLButtonElement
  submit: HTMLButtonElement
  divider: HTMLElement | null
  followers: HTMLElement[]
  dispose: () => void
}

const editors = new WeakMap<HTMLElement, EditorElements>()

export type InlineMessageEditorOptions = {
  row: HTMLElement
  initialText: string
  onSubmit: (text: string) => Promise<boolean>
}

function isRow(element: Element | null): element is HTMLElement {
  return Boolean(element && element.matches(ROW_SELECTOR))
}

function collectFollowers(row: HTMLElement): HTMLElement[] {
  const followers: HTMLElement[] = []
  let node: Element | null = row.nextElementSibling
  while (node) {
    if (isRow(node)) followers.push(node)
    node = node.nextElementSibling
  }
  return followers
}

function resizeTextarea(textarea: HTMLTextAreaElement) {
  textarea.style.height = 'auto'
  const contentHeight = textarea.scrollHeight
  const minHeight = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
    ? Number.parseFloat(window.getComputedStyle(textarea).minHeight) || 0
    : 0
  const next = Math.min(Math.max(contentHeight, minHeight), 15 * 16)
  textarea.style.height = next > 0 ? `${next}px` : ''
}

function editorElementsOf(row: HTMLElement): EditorElements | undefined {
  return editors.get(row)
}

/** 该行是否正处于就地编辑态。 */
export function isInlineMessageEditorOpen(row: HTMLElement): boolean {
  return editors.has(row)
}

/** 当前面板里是否有任意消息处于就地编辑态。 */
export function hasInlineMessageEditor(panel: HTMLElement): boolean {
  return Boolean(panel.querySelector(`.${INLINE_EDITOR_CLASS}`))
}

/**
 * 关闭（并还原）就地编辑器。
 *
 * 幂等：没有打开时是 no-op。关闭会清掉 doomed 预览与虚线说明，
 * 让「取消」不留下任何痕迹。
 */
export function closeInlineMessageEditor(row?: HTMLElement | null): void {
  if (!row) return
  const elements = editorElementsOf(row)
  if (!elements) return
  editors.delete(row)
  elements.dispose()

  const container = row.querySelector<HTMLElement>(CONTAINER_SELECTOR)
  container?.classList.remove(INLINE_EDITOR_HOST_CLASS)
  elements.host.remove()
  elements.divider?.remove()
  elements.followers.forEach((follower) => follower.classList.remove(MESSAGE_DOOMED_CLASS))
  delete row.dataset[EDITING_ATTR]
}

/** 关闭面板内所有就地编辑器（流式开始、只读切换、面板重建时调用）。 */
export function closeInlineMessageEditors(panel: HTMLElement): void {
  panel.querySelectorAll<HTMLElement>(EDITING_SELECTOR).forEach((row) => {
    closeInlineMessageEditor(row)
  })
  panel.querySelectorAll<HTMLElement>(`.${INLINE_EDITOR_CLASS}`).forEach((node) => {
    const row = node.closest<HTMLElement>(ROW_SELECTOR)
    if (row && editors.has(row)) closeInlineMessageEditor(row)
    else node.remove()
  })
}

export function openInlineMessageEditor(options: InlineMessageEditorOptions): void {
  const { row, initialText, onSubmit } = options
  if (editorElementsOf(row)) return
  const container = row.querySelector<HTMLElement>(CONTAINER_SELECTOR)
  if (!container) return

  const followers = collectFollowers(row)

  const host = document.createElement('div')
  host.className = INLINE_EDITOR_CLASS

  const textarea = document.createElement('textarea')
  textarea.className = `${INLINE_EDITOR_CLASS}-input`
  textarea.value = initialText
  textarea.rows = 1
  textarea.setAttribute('aria-label', t('editMessage'))
  host.append(textarea)

  const footer = document.createElement('div')
  footer.className = `${INLINE_EDITOR_CLASS}-footer`

  const tip = document.createElement('span')
  tip.className = `${INLINE_EDITOR_CLASS}-tip`

  const tipTrigger = document.createElement('button')
  tipTrigger.type = 'button'
  tipTrigger.className = `${INLINE_EDITOR_CLASS}-tip-trigger`
  tipTrigger.title = t('editMessageTipLabel')
  tipTrigger.setAttribute('aria-label', t('editMessageTipLabel'))
  tipTrigger.setAttribute('aria-expanded', 'false')
  tipTrigger.innerHTML = INFO_ICON

  const tipBody = document.createElement('span')
  tipBody.className = `${INLINE_EDITOR_CLASS}-tip-body`
  tipBody.setAttribute('role', 'tooltip')

  const tipWarning = document.createElement('span')
  tipWarning.className = `${INLINE_EDITOR_CLASS}-tip-warning`
  tipWarning.textContent = followers.length
    ? t('editMessageRemovesFollowing', { count: followers.length })
    : t('editMessageNoFollowers')

  const tipKeys = document.createElement('span')
  tipKeys.className = `${INLINE_EDITOR_CLASS}-tip-keys`
  tipKeys.textContent = t('editMessageKeyHint')

  tipBody.append(tipWarning, tipKeys)
  tip.append(tipTrigger, tipBody)

  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = `${INLINE_EDITOR_CLASS}-cancel`
  cancel.textContent = t('cancel')

  const submit = document.createElement('button')
  submit.type = 'button'
  submit.className = `${INLINE_EDITOR_CLASS}-submit`
  submit.innerHTML = `${t('editMessageSend')}${SEND_ICON}`

  footer.append(tip, cancel, submit)
  host.append(footer)

  let divider: HTMLElement | null = null
  if (followers.length) {
    divider = document.createElement('div')
    divider.className = REMOVAL_DIVIDER_CLASS
    divider.textContent = t('removalDividerLabel', { count: followers.length })
    followers[0].before(divider)
    followers.forEach((follower) => follower.classList.add(MESSAGE_DOOMED_CLASS))
  }

  container.classList.add(INLINE_EDITOR_HOST_CLASS)
  container.append(host)
  row.dataset[EDITING_ATTR] = 'true'

  const closeTip = () => {
    tip.dataset.open = 'false'
    tipTrigger.setAttribute('aria-expanded', 'false')
  }
  // 默认向上弹；靠近消息区顶部时翻到按钮下方，避免被滚动容器裁掉。
  const placeTip = () => {
    const triggerTop = tipTrigger.getBoundingClientRect().top
    const scroller = tip.closest<HTMLElement>('.qf-scroll-container')
    const boundaryTop = scroller ? scroller.getBoundingClientRect().top : 0
    tip.dataset.placement = triggerTop - boundaryTop < 150 ? 'below' : 'above'
  }
  const onDocumentPointerDown = (event: Event) => {
    if (!tip.contains(event.target as Node)) closeTip()
  }
  tipTrigger.addEventListener('click', (event) => {
    event.stopPropagation()
    placeTip()
    const open = tip.dataset.open !== 'true'
    tip.dataset.open = String(open)
    tipTrigger.setAttribute('aria-expanded', String(open))
  })
  tip.addEventListener('mouseenter', placeTip)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)

  editors.set(row, {
    host,
    textarea,
    cancel,
    submit,
    divider,
    followers,
    dispose: () => document.removeEventListener('pointerdown', onDocumentPointerDown, true),
  })

  let submitting = false

  const close = () => {
    if (submitting) return
    closeInlineMessageEditor(row)
  }

  const handleSubmit = async () => {
    if (submitting) return
    const text = textarea.value.trim()
    if (!text) {
      textarea.focus()
      return
    }
    submitting = true
    textarea.readOnly = true
    cancel.disabled = true
    submit.disabled = true
    submit.textContent = t('editMessageSending')
    let ok: boolean
    try {
      ok = await onSubmit(text)
    } catch {
      ok = false
    } finally {
      submitting = false
    }
    if (!ok) {
      textarea.readOnly = false
      cancel.disabled = false
      submit.disabled = false
      submit.innerHTML = `${t('editMessageSend')}${SEND_ICON}`
      textarea.focus()
      return
    }
    closeInlineMessageEditor(row)
  }

  textarea.addEventListener('input', () => resizeTextarea(textarea))
  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void handleSubmit()
    }
  })
  cancel.addEventListener('click', (event) => {
    event.stopPropagation()
    close()
  })
  submit.addEventListener('click', (event) => {
    event.stopPropagation()
    void handleSubmit()
  })

  resizeTextarea(textarea)
  textarea.focus()
  const end = textarea.value.length
  textarea.setSelectionRange(end, end)
}

/** 供测试与调试读取当前编辑器节点。 */
export function queryInlineMessageEditor(panel: HTMLElement): HTMLElement | null {
  return panel.querySelector<HTMLElement>(`.${INLINE_EDITOR_CLASS}`)
}
