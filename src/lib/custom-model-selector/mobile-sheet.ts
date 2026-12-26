import { agentAccessCheckIcon } from '@/components/chat/panel-decoration/icons'
import { resolveSheetSwipeOffset, shouldDismissSheetBySwipe } from '@/components/ui/mobile-bottom-sheet-helpers'
import { DIALOG_FOCUSABLE_SELECTOR } from '@/hooks/useDialogFocusTrap'
import { isolateModalAncestors } from '@/hooks/useModalIsolation'
import { t } from '@/lib/i18n'
import { modelDisplayLabel as modelLabel } from '@/lib/model-display-label'
import { createThinkingSlider, type ThinkingSliderHandle } from '@/lib/thinking-slider'
import { thinkingLevelLabel } from '@/lib/thinking-levels'
import {
  closeComposerModelMenu,
  createButton,
  createModelSettingsButton,
  modelsAreEqual,
  modelSupportsImages,
  type AnyModel,
  type ComposerModelMenuElement,
  type MenuItemOptions,
  type ModelSelectorHandle,
  type ModelSelectorOptions,
} from './helpers'

/** 打开移动端底部抽屉模型选择器，支持拖拽关闭、滚动防误触和可选思考滑杆。 */
export function openMobileModelSelector(
  currentModel: AnyModel | null,
  initialModels: AnyModel[],
  onSelect: (model: AnyModel) => void,
  options: ModelSelectorOptions,
  anchor: HTMLElement | null | undefined,
  createMenuItem: (options: MenuItemOptions) => HTMLButtonElement,
): ModelSelectorHandle {
  let models = initialModels
  let selectedModel = currentModel

  const backdrop = document.createElement('div') as ComposerModelMenuElement
  backdrop.className = 'quickforge-model-sheet-backdrop'
  if (anchor) backdrop.__quickforgeOwnerAnchor = anchor

  const sheet = document.createElement('div')
  sheet.className = 'quickforge-model-sheet'
  sheet.tabIndex = -1
  sheet.setAttribute('role', 'dialog')
  sheet.setAttribute('aria-modal', 'true')
  sheet.setAttribute('aria-label', t('selectCustomModel'))

  const dragZone = document.createElement('div')
  dragZone.className = 'quickforge-model-sheet-drag-zone'

  const handle = document.createElement('div')
  handle.className = 'quickforge-model-sheet-handle'
  dragZone.append(handle)

  const header = document.createElement('div')
  header.className = 'quickforge-model-sheet-header'

  const title = document.createElement('div')
  title.className = 'quickforge-model-sheet-title'
  title.textContent = t('selectCustomModel')

  const closeButton = createButton('quickforge-model-sheet-close', '×')
  closeButton.setAttribute('aria-label', t('close'))
  closeButton.title = t('close')
  closeButton.onpointerdown = (event) => event.stopPropagation()
  closeButton.onclick = () => closeComposerModelMenu(anchor)
  header.append(title, closeButton)

  const modelSectionLabel = document.createElement('div')
  modelSectionLabel.className = 'quickforge-model-sheet-section-label quickforge-model-sheet-model-label'
  modelSectionLabel.textContent = t('model')

  const modelList = document.createElement('div')
  modelList.className = 'quickforge-model-sheet-model-list'
  modelList.setAttribute('role', 'menu')
  modelList.setAttribute('aria-label', t('model'))

  const modelItems = new Map<HTMLButtonElement, AnyModel>()
  const SCROLL_SETTLE_MS = 150
  const TAP_SLOP_PX = 12
  let lastScrollAt = 0
  let pressPoint: { x: number; y: number; duringScroll: boolean } | null = null

  const isTapGesture = (event: MouseEvent) => {
    const press = pressPoint
    pressPoint = null
    if (!press) return true
    if (press.duringScroll) return false
    const x = Number.isFinite(event.clientX) ? event.clientX : press.x
    const y = Number.isFinite(event.clientY) ? event.clientY : press.y
    return Math.abs(x - press.x) <= TAP_SLOP_PX && Math.abs(y - press.y) <= TAP_SLOP_PX
  }

  const renderModelList = () => {
    modelItems.clear()
    modelList.replaceChildren()

    if (options.noneLabel) {
      const noneItem = createMenuItem({
        label: options.noneLabel,
        selected: selectedModel === null,
      })
      noneItem.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!isTapGesture(event)) return
        options.onNoneSelect?.()
        closeComposerModelMenu(anchor)
      })
      modelList.append(noneItem)
    }

    const sortedModels = [...models].sort((a, b) => modelLabel(a).localeCompare(modelLabel(b)))
    for (const model of sortedModels) {
      const item = createMenuItem({
        label: options.modelLabelOverride ? options.modelLabelOverride(model) : modelLabel(model),
        selected: modelsAreEqual(selectedModel, model),
        capabilityLabel: modelSupportsImages(model) ? t('modelVisionCapability') : undefined,
        onClick: (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (!isTapGesture(event)) return
          selectModel(model)
        },
      })
      modelItems.set(item, model)
      modelList.append(item)
    }
  }

  modelList.addEventListener('scroll', () => {
    lastScrollAt = Date.now()
  })
  modelList.addEventListener('pointerdown', (event) => {
    pressPoint = {
      x: event.clientX,
      y: event.clientY,
      duringScroll: Date.now() - lastScrollAt < SCROLL_SETTLE_MS,
    }
  })

  const selectModel = (model: AnyModel) => {
    selectedModel = model
    for (const [item, itemModel] of modelItems) {
      const selected = modelsAreEqual(itemModel, model)
      item.setAttribute('aria-checked', String(selected))
      const checkSlot = item.querySelector<HTMLElement>('.quickforge-model-menu-item-check-slot')
      if (checkSlot) checkSlot.innerHTML = selected ? agentAccessCheckIcon : ''
    }
    onSelect(model)
  }

  renderModelList()

  const settingsTop = options.onOpenModelSettings ? document.createElement('div') : null
  if (settingsTop && options.onOpenModelSettings) {
    settingsTop.className = 'quickforge-model-menu-top quickforge-model-sheet-top'
    settingsTop.append(createModelSettingsButton(options.onOpenModelSettings, anchor))
  }

  let thinkingSlider: ThinkingSliderHandle | null = null
  if (options.thinkingLevel && options.onThinkingLevelChange) {
    const onChange = options.onThinkingLevelChange
    thinkingSlider = createThinkingSlider({
      level: options.thinkingLevel,
      title: t('thinkingLevel'),
      labelFor: (level) => thinkingLevelLabel(level),
      disabled: options.thinkingDisabled,
      onChange: (level) => onChange(level),
    })
  }

  sheet.append(
    dragZone,
    header,
    ...(settingsTop ? [settingsTop] : []),
    modelSectionLabel,
    modelList,
    ...(thinkingSlider ? [thinkingSlider.element] : []),
  )
  sheet.addEventListener('pointerdown', (event) => event.stopPropagation())
  backdrop.addEventListener('pointerdown', (event) => {
    if (event.target === backdrop) closeComposerModelMenu(anchor)
  })

  let drag: { id: number | 'list'; x: number; y: number; offset: number | null } | null = null

  const moveDrag = (point: PointerEvent | Touch) => {
    if (!drag) return
    const dy = point.clientY - drag.y
    if (drag.offset === null) {
      const dx = Math.abs(point.clientX - drag.x)
      if (Math.max(dx, Math.abs(dy)) < TAP_SLOP_PX) return
      if (dy <= dx) {
        drag = null
        return
      }
      if (pressPoint) pressPoint.duringScroll = true
      sheet.setAttribute('data-dragging', 'true')
    }
    drag.offset = resolveSheetSwipeOffset(dy)
    sheet.style.translate = `0 ${drag.offset}px`
  }
  const finishDrag = (cancelled: boolean) => {
    const dismissSheet = !cancelled && shouldDismissSheetBySwipe(drag?.offset ?? 0)
    drag = null
    sheet.removeAttribute('data-dragging')
    sheet.style.translate = ''
    if (dismissSheet) closeComposerModelMenu(anchor)
  }
  const onDragStart = (event: PointerEvent) => {
    if (drag || event.button !== 0 || event.isPrimary === false) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, offset: null }
  }
  const onDragMove = (event: PointerEvent) => {
    if (drag && drag.id === event.pointerId) moveDrag(event)
  }
  const onDragEnd = (event: PointerEvent) => {
    if (drag && drag.id === event.pointerId) finishDrag(event.type === 'pointercancel')
  }
  const onListStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) return finishDrag(true)
    if (drag || modelList.scrollTop > 0 || pressPoint?.duringScroll) return
    const touch = event.touches[0]
    drag = { id: 'list', x: touch.clientX, y: touch.clientY, offset: null }
  }
  const onListMove = (event: TouchEvent) => {
    if (drag?.id !== 'list') return
    if (event.touches.length !== 1 || modelList.scrollTop > 0 || !event.cancelable) return finishDrag(true)
    const touch = event.touches[0]
    const pullingDown = touch.clientY - drag.y > Math.abs(touch.clientX - drag.x)
    if (drag.offset !== null || pullingDown) event.preventDefault()
    moveDrag(touch)
  }
  const onListEnd = (event: TouchEvent) => {
    if (drag?.id === 'list') finishDrag(event.type === 'touchcancel')
  }
  modelList.addEventListener('touchstart', onListStart, { passive: true })
  modelList.addEventListener('touchmove', onListMove, { passive: false })
  modelList.addEventListener('touchend', onListEnd)
  modelList.addEventListener('touchcancel', onListEnd)
  dragZone.addEventListener('pointerdown', onDragStart)
  header.addEventListener('pointerdown', onDragStart)
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
  window.addEventListener('pointercancel', onDragEnd)

  const previouslyFocused =
    typeof HTMLElement !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  let releaseIsolation: (() => void) | null = null

  const dismiss = (event: Event) => {
    if (event.type === 'resize') {
      if (window.innerWidth > 768) closeComposerModelMenu(anchor)
      return
    }
    if (!(event instanceof KeyboardEvent)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      closeComposerModelMenu(anchor)
      return
    }
    if (event.key === 'Tab') {
      const focusables = Array.from(
        sheet.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      const focusInsideSheet = active instanceof HTMLElement && sheet.contains(active)
      if (event.shiftKey) {
        if (active === first || !focusInsideSheet) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !focusInsideSheet) {
        event.preventDefault()
        first.focus()
      }
    }
  }
  backdrop.__quickforgeCleanup = () => {
    modelList.removeEventListener('touchstart', onListStart)
    modelList.removeEventListener('touchmove', onListMove)
    modelList.removeEventListener('touchend', onListEnd)
    modelList.removeEventListener('touchcancel', onListEnd)
    dragZone.removeEventListener('pointerdown', onDragStart)
    header.removeEventListener('pointerdown', onDragStart)
    thinkingSlider?.destroy()
    thinkingSlider = null
    document.removeEventListener('keydown', dismiss, true)
    window.removeEventListener('resize', dismiss, true)
    window.removeEventListener('pointermove', onDragMove)
    window.removeEventListener('pointerup', onDragEnd)
    window.removeEventListener('pointercancel', onDragEnd)
    releaseIsolation?.()
    releaseIsolation = null
    const restoreTarget = previouslyFocused?.isConnected ? previouslyFocused : anchor?.isConnected ? anchor : null
    if (restoreTarget && typeof restoreTarget.focus === 'function') {
      window.setTimeout(() => {
        if (restoreTarget.isConnected && typeof restoreTarget.focus === 'function') {
          restoreTarget.focus({ preventScroll: true })
        }
      }, 0)
    }
  }

  backdrop.append(sheet)
  document.body.append(backdrop)
  releaseIsolation = isolateModalAncestors(sheet)
  anchor?.setAttribute('aria-expanded', 'true')
  document.addEventListener('keydown', dismiss, true)
  window.addEventListener('resize', dismiss, true)
  const initialFocus =
    modelList.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])')
    ?? sheet.querySelector<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)
    ?? sheet
  if (typeof initialFocus.focus === 'function') {
    initialFocus.focus({ preventScroll: true })
  }

  return {
    isOpen: () => document.body.contains(backdrop),
    updateModels: (nextModels) => {
      if (!document.body.contains(backdrop)) return
      models = [...nextModels]
      renderModelList()
    },
    setThinkingLevel: (level) => {
      thinkingSlider?.setLevel(level)
    },
    setThinkingDisabled: (disabled) => {
      thinkingSlider?.setDisabled(disabled)
    },
  }
}
