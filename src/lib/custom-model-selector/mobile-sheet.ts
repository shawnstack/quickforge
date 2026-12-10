import { agentAccessCheckIcon } from '@/components/chat/panel-decoration/icons'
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
  closeButton.onpointerdown = (event) => {
    event.preventDefault()
    event.stopPropagation()
    closeComposerModelMenu(anchor)
  }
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

  let dragStartY = 0
  let dragging = false
  let dragged = false
  let closeTimer: ReturnType<typeof setTimeout> | undefined

  const onDragStart = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    dragStartY = event.clientY
    dragging = true
    dragged = false
    sheet.style.transition = 'none'
  }
  const onDragMove = (event: PointerEvent) => {
    if (!dragging) return
    const dy = event.clientY - dragStartY
    if (dy > 0) {
      dragged = true
      sheet.style.transform = `translateY(${dy}px)`
      backdrop.style.background = `rgb(15 23 42 / ${Math.max(0, 0.34 * (1 - dy / 480))})`
    }
  }
  const onDragEnd = () => {
    if (!dragging) return
    dragging = false
    sheet.style.transition = 'transform 0.24s ease'
    const dy = dragged ? (Number.parseFloat(sheet.style.transform.replace(/[^0-9.-]/g, '')) || 0) : 0
    if (dy >= 112) {
      sheet.style.transform = 'translateY(110%)'
      backdrop.style.background = 'rgb(15 23 42 / 0)'
      closeTimer = setTimeout(() => closeComposerModelMenu(anchor), 220)
    } else {
      sheet.style.transform = ''
      backdrop.style.background = ''
    }
  }
  dragZone.addEventListener('pointerdown', onDragStart)
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
  window.addEventListener('pointercancel', onDragEnd)

  const dismiss = (event: Event) => {
    if (event.type === 'resize') {
      if (window.innerWidth > 768) closeComposerModelMenu(anchor)
      return
    }
    if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return
    event.preventDefault()
    closeComposerModelMenu(anchor)
  }
  backdrop.__quickforgeCleanup = () => {
    if (closeTimer) clearTimeout(closeTimer)
    thinkingSlider?.destroy()
    thinkingSlider = null
    document.removeEventListener('keydown', dismiss, true)
    window.removeEventListener('resize', dismiss, true)
    window.removeEventListener('pointermove', onDragMove)
    window.removeEventListener('pointerup', onDragEnd)
    window.removeEventListener('pointercancel', onDragEnd)
  }

  backdrop.append(sheet)
  document.body.append(backdrop)
  anchor?.setAttribute('aria-expanded', 'true')
  document.addEventListener('keydown', dismiss, true)
  window.addEventListener('resize', dismiss, true)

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
