import { agentAccessCheckIcon } from '@/components/chat/panel-decoration/icons'
import { t } from '@/lib/i18n'
import { modelDisplayLabel as modelLabel } from '@/lib/model-display-label'
import { createThinkingSlider, type ThinkingSliderHandle } from '@/lib/thinking-slider'
import { thinkingLevelLabel } from '@/lib/thinking-levels'
import {
  closeComposerModelMenu,
  createButton,
  createModelSettingsButton,
  getAnchor,
  groupModelsByProvider,
  modelsAreEqual,
  modelSupportsImages,
  positionMainMenu,
  type AnyModel,
  type ComposerModelMenuElement,
  type MenuItemOptions,
  type ModelSelectorHandle,
  type ModelSelectorOptions,
} from './custom-model-selector/helpers'
import { openMobileModelSelector } from './custom-model-selector/mobile-sheet'

export { closeComposerModelMenu }
export type { ModelSelectorHandle }

function createMenuItem(options: MenuItemOptions) {
  const item = createButton('quickforge-model-menu-item')
  item.setAttribute('role', 'menuitemradio')
  item.setAttribute('aria-checked', String(Boolean(options.selected)))
  if (options.disabled) item.disabled = true

  const label = document.createElement('span')
  label.className = 'quickforge-model-menu-item-label'
  const name = document.createElement('span')
  name.className = 'quickforge-model-menu-item-name'
  name.textContent = options.label
  label.append(name)
  if (options.capabilityLabel) {
    const capability = document.createElement('span')
    capability.className = 'quickforge-model-menu-item-capability'
    capability.textContent = options.capabilityLabel
    label.append(capability)
  }

  const checkSlot = document.createElement('span')
  checkSlot.className = 'quickforge-model-menu-item-check-slot'
  checkSlot.innerHTML = options.selected ? agentAccessCheckIcon : ''

  item.append(checkSlot, label)
  if (options.onPointerDown) item.onpointerdown = options.onPointerDown
  if (options.onPointerEnter) item.onpointerenter = options.onPointerEnter
  if (options.onClick) item.addEventListener('click', options.onClick)
  return item
}

/**
 * 表单场景的模型选择底部弹层（移动端专用）：
 * - 不渲染思考等级区
 * - 可通过 noneLabel 在列表顶部提供"无/继承"选项，点击后回调 onSelect(null)
 * 桌面端继续使用原生 select，由调用方按断点切换。
 */
export function openModelSheet(
  currentModel: AnyModel | null,
  models: AnyModel[],
  onSelect: (model: AnyModel | null) => void,
  options: ModelSelectorOptions = {},
) {
  const anchor = getAnchor(options.anchor)
  if (document.querySelector('.quickforge-model-menu, .quickforge-model-sheet-backdrop')) {
    closeComposerModelMenu(anchor)
    return
  }
  openMobileModelSelector(
    currentModel,
    models,
    onSelect,
    {
      ...options,
      onNoneSelect: options.noneLabel ? () => onSelect(null) : undefined,
    },
    anchor,
    createMenuItem,
  )
}

export function openCustomOnlyModelSelector(
  currentModel: AnyModel | null,
  initialModels: AnyModel[],
  onSelect: (model: AnyModel) => void,
  _onEditModel?: (model: AnyModel) => void,
  options: ModelSelectorOptions = {},
): ModelSelectorHandle | null {
  const anchor = getAnchor(options.anchor)
  if (document.querySelector('.quickforge-model-menu, .quickforge-model-sheet-backdrop')) {
    closeComposerModelMenu(anchor)
    return null
  }
  if (window.innerWidth <= 768) {
    return openMobileModelSelector(currentModel, initialModels, onSelect, options, anchor, createMenuItem)
  }

  let models = initialModels
  let selectedModel = currentModel

  const menu = document.createElement('div') as ComposerModelMenuElement
  menu.className = 'quickforge-model-menu'
  if (anchor) menu.__quickforgeOwnerAnchor = anchor
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', t('selectCustomModel'))

  let thinkingSlider: ThinkingSliderHandle | null = null

  const renderMenu = () => {
    thinkingSlider?.destroy()
    thinkingSlider = null
    menu.replaceChildren()

    if (options.onOpenModelSettings) {
      const top = document.createElement('div')
      top.className = 'quickforge-model-menu-top'
      top.append(createModelSettingsButton(options.onOpenModelSettings, anchor))
      menu.append(top)
    }

    const scroll = document.createElement('div')
    scroll.className = 'quickforge-model-menu-scroll'
    scroll.setAttribute('role', 'group')
    menu.append(scroll)

    const groups = groupModelsByProvider(models)
    for (const group of groups) {
      const head = document.createElement('div')
      head.className = 'quickforge-model-menu-group'
      const badge = document.createElement('span')
      badge.className = 'quickforge-model-menu-group-badge'
      badge.setAttribute('aria-hidden', 'true')
      badge.textContent = (group.provider.trim()[0] ?? '?').toUpperCase()
      const name = document.createElement('span')
      name.className = 'quickforge-model-menu-group-name'
      name.textContent = group.provider || t('model')
      const count = document.createElement('span')
      count.className = 'quickforge-model-menu-group-count'
      count.textContent = t('modelsCount').replace('{count}', String(group.models.length))
      head.append(badge, name, count)
      scroll.append(head)

      for (const model of group.models) {
        scroll.append(createMenuItem({
          label: options.modelLabelOverride ? options.modelLabelOverride(model) : modelLabel(model),
          selected: modelsAreEqual(selectedModel, model),
          capabilityLabel: modelSupportsImages(model) ? t('modelVisionCapability') : undefined,
          onPointerDown: (event) => {
            event.preventDefault()
            event.stopPropagation()
            selectedModel = model
            onSelect(model)
            closeComposerModelMenu(anchor)
          },
        }))
      }
    }

    if (groups.length === 0) {
      const note = document.createElement('div')
      note.className = 'quickforge-model-menu-note'
      note.textContent = t('noModelAdded')
      scroll.append(note)
    }

    if (options.thinkingLevel && options.onThinkingLevelChange) {
      const onChange = options.onThinkingLevelChange
      thinkingSlider = createThinkingSlider({
        level: options.thinkingLevel,
        title: t('thinkingLevel'),
        labelFor: (level) => thinkingLevelLabel(level),
        disabled: options.thinkingDisabled,
        onChange: (level) => onChange(level),
      })
      menu.append(thinkingSlider.element)
    }
  }

  const close = () => closeComposerModelMenu(anchor)
  const dismiss = (event: Event) => {
    if (event.type === 'resize' || event.type === 'scroll') {
      positionMainMenu(menu, anchor)
      return
    }
    if (event instanceof KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
    } else {
      const target = event.target as Node
      if (menu.contains(target) || anchor?.contains(target)) return
    }
    close()
  }

  menu.__quickforgeCleanup = () => {
    thinkingSlider?.destroy()
    thinkingSlider = null
    document.removeEventListener('pointerdown', dismiss, true)
    document.removeEventListener('keydown', dismiss, true)
    window.removeEventListener('resize', dismiss, true)
    window.removeEventListener('scroll', dismiss, true)
  }
  menu.addEventListener('pointerdown', (event) => event.stopPropagation())

  renderMenu()
  document.body.append(menu)
  positionMainMenu(menu, anchor)
  anchor?.setAttribute('aria-expanded', 'true')
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('keydown', dismiss, true)
  window.addEventListener('resize', dismiss, true)
  window.addEventListener('scroll', dismiss, true)

  return {
    isOpen: () => document.body.contains(menu),
    updateModels: (nextModels) => {
      if (!document.body.contains(menu)) return
      models = [...nextModels]
      renderMenu()
      positionMainMenu(menu, anchor)
    },
    setThinkingLevel: (level) => {
      thinkingSlider?.setLevel(level)
    },
    setThinkingDisabled: (disabled) => {
      thinkingSlider?.setDisabled(disabled)
    },
  }
}
