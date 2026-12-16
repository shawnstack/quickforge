import { t } from '@/lib/i18n'
import type { ContextUsageInfo } from './chat-utils'
import { formatTokens } from './chat-utils'

export type ContextUsageTipData = {
  usage: ContextUsageInfo
  contextWindow: number
  stale: boolean
  compacted: boolean
  compacting: boolean
  canCompact: boolean
}

export function createContextUsageTipController(
  getBreakdownRows: (breakdown?: ContextUsageInfo['breakdown']) => Array<[string, string]>,
) {
  let tip: HTMLDivElement | null = null
  let trigger: HTMLElement | null = null
  let data: ContextUsageTipData | null = null
  let compactAction: (() => void) | undefined
  let dataSignature = ''
  let boundTrigger: HTMLElement | null = null
  let positionFrame: number | null = null

  const handleTriggerKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    if (tip) close()
    else open()
  }
  const handleTriggerClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (tip) close()
    else open()
  }

  const unbindTrigger = () => {
    if (!boundTrigger) return
    boundTrigger.removeEventListener('keydown', handleTriggerKeyDown)
    boundTrigger.removeEventListener('click', handleTriggerClick)
    boundTrigger = null
  }

  const cancelPositionFrame = () => {
    if (positionFrame === null) return
    if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(positionFrame)
    positionFrame = null
  }

  const removeTip = () => {
    cancelPositionFrame()
    tip?.remove()
    tip = null
    trigger?.setAttribute('aria-expanded', 'false')
    trigger?.removeAttribute('aria-controls')
  }

  const positionTip = () => {
    if (!trigger || !tip) return
    const rect = trigger.getBoundingClientRect()
    const margin = 12
    const gap = 8
    const { width, height } = tip.getBoundingClientRect()
    let left = rect.right - width
    left = Math.min(Math.max(margin, left), window.innerWidth - width - margin)
    let top = rect.top - gap - height
    if (top < margin) top = rect.bottom + gap
    tip.style.left = `${Math.round(left)}px`
    tip.style.top = `${Math.round(top)}px`
  }

  const addRow = (container: HTMLElement, label: string, value: string, subtle = false) => {
    const row = document.createElement('div')
    row.className = subtle ? 'quickforge-context-usage-tip-row is-subtle' : 'quickforge-context-usage-tip-row'
    const labelElement = document.createElement('span')
    labelElement.textContent = label
    const valueElement = document.createElement('span')
    valueElement.textContent = value
    row.append(labelElement, valueElement)
    container.append(row)
  }

  const renderTip = () => {
    const hadFocusInside = Boolean(tip && document.activeElement && tip.contains(document.activeElement))
    removeTip()
    if (!trigger || !data) return
    const { usage, contextWindow, stale, compacted } = data
    const popover = document.createElement('div')
    popover.className = 'quickforge-context-usage-tip'
    popover.id = 'quickforge-context-usage-tip'
    popover.setAttribute('role', 'dialog')
    popover.setAttribute('aria-label', t('contextUsageTitle'))

    const header = document.createElement('div')
    header.className = 'quickforge-context-usage-tip-header'
    const heading = document.createElement('span')
    heading.textContent = t('contextUsageTitle')
    const percent = document.createElement('span')
    percent.className = 'quickforge-context-usage-tip-percent'
    percent.style.color = usage.color
    percent.textContent = `${usage.percent}%`
    header.append(heading, percent)

    const coreRows = document.createElement('div')
    coreRows.className = 'quickforge-context-usage-tip-section'
    addRow(coreRows, t('contextUsageInputLabel'), `${formatTokens(usage.inputTokens)} / ${formatTokens(contextWindow)}`)

    popover.append(header, coreRows)

    const breakdown = usage.breakdown
    const breakdownRows = getBreakdownRows(breakdown)
    if (breakdownRows.length > 0) {
      const details = document.createElement('div')
      details.className = 'quickforge-context-usage-tip-section quickforge-context-usage-tip-details'
      const detailsTitle = document.createElement('div')
      detailsTitle.className = 'quickforge-context-usage-tip-section-title'
      detailsTitle.textContent = t('contextUsageLocalBreakdownTitle')
      details.append(detailsTitle)
      for (const [label, value] of breakdownRows) addRow(details, label, value, true)
      popover.append(details)
    }

    const meta = document.createElement('div')
    meta.className = 'quickforge-context-usage-tip-meta'
    const scope = compacted ? t('contextUsageScopeCompactedShort') : t('contextUsageScopeFullShort')
    meta.textContent = stale ? `${t('contextUsageStaleShort')} · ${scope}` : scope
    popover.append(meta)

    let compactButton: HTMLButtonElement | null = null
    if (compactAction) {
      compactButton = document.createElement('button')
      compactButton.type = 'button'
      compactButton.className = 'quickforge-context-usage-tip-compact'
      compactButton.dataset.compacting = data.compacting ? 'true' : 'false'
      compactButton.disabled = data.compacting || data.canCompact === false
      compactButton.textContent = data.compacting ? t('contextUsageCompacting') : t('contextUsageCompactAction')
      compactButton.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        compactAction?.()
      })
      popover.append(compactButton)
    }

    document.body.append(popover)
    tip = popover
    trigger.setAttribute('aria-expanded', 'true')
    trigger.setAttribute('aria-controls', popover.id)
    positionTip()
    if (hadFocusInside) {
      if (compactButton && !compactButton.disabled) compactButton.focus()
      else trigger?.focus()
    }
  }

  const open = () => {
    renderTip()
  }

  const close = () => {
    removeTip()
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (!tip) return
    const target = event.target as Node | null
    if (target && (trigger?.contains(target) || tip.contains(target))) return
    close()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !tip) return
    event.preventDefault()
    close()
    trigger?.focus()
  }

  const handlePositionChange = () => {
    if (!tip) return
    if (typeof window.requestAnimationFrame !== 'function') {
      positionTip()
      return
    }
    if (positionFrame !== null) return
    positionFrame = window.requestAnimationFrame(() => {
      positionFrame = null
      positionTip()
    })
  }

  document.addEventListener('pointerdown', handlePointerDown, true)
  document.addEventListener('keydown', handleKeyDown, true)
  window.addEventListener('scroll', handlePositionChange, true)
  window.addEventListener('resize', handlePositionChange)

  const bind = (nextTrigger: HTMLElement, nextData: ContextUsageTipData, onCompact?: () => void) => {
    const nextDataSignature = JSON.stringify(nextData)
    const dataChanged = dataSignature !== nextDataSignature
    data = nextData
    dataSignature = nextDataSignature
    const actionChanged = compactAction !== onCompact
    compactAction = onCompact
    if (trigger !== nextTrigger) {
      unbindTrigger()
      trigger = nextTrigger
      boundTrigger = nextTrigger
      nextTrigger.tabIndex = 0
      nextTrigger.setAttribute('role', 'button')
      nextTrigger.setAttribute('aria-haspopup', 'dialog')
      nextTrigger.setAttribute('aria-expanded', 'false')
      nextTrigger.addEventListener('keydown', handleTriggerKeyDown)
      nextTrigger.addEventListener('click', handleTriggerClick)
    } else if (tip && (dataChanged || actionChanged)) {
      renderTip()
    }
  }

  const cleanup = () => {
    removeTip()
    unbindTrigger()
    document.removeEventListener('pointerdown', handlePointerDown, true)
    document.removeEventListener('keydown', handleKeyDown, true)
    window.removeEventListener('scroll', handlePositionChange, true)
    window.removeEventListener('resize', handlePositionChange)
  }

  return { bind, close, cleanup }
}
