import type { Api, Model } from '@earendil-works/pi-ai'
import { t } from '@/lib/i18n'
import { modelDisplayLabel as modelLabel } from '@/lib/model-display-label'
import type { ThinkingSliderLevel } from '@/lib/thinking-slider'

export type AnyModel = Model<Api>

export type ModelSelectorOptions = {
  anchor?: HTMLElement | null
  onOpenModelSettings?: () => void
  modelLabelOverride?: (model: AnyModel) => string
  noneLabel?: string
  onNoneSelect?: () => void
  thinkingLevel?: ThinkingSliderLevel
  onThinkingLevelChange?: (level: ThinkingSliderLevel) => void
  thinkingDisabled?: boolean
}

export type ComposerModelMenuElement = HTMLDivElement & {
  __quickforgeCleanup?: () => void
  __quickforgeOwnerAnchor?: HTMLElement
}

export type ModelSelectorHandle = {
  isOpen: () => boolean
  updateModels: (models: readonly AnyModel[]) => void
  setThinkingLevel?: (level: ThinkingSliderLevel) => void
  setThinkingDisabled?: (disabled: boolean) => void
}

export type MenuItemOptions = {
  label: string
  selected?: boolean
  disabled?: boolean
  capabilityLabel?: string
  onPointerDown?: (event: PointerEvent) => void
  onPointerEnter?: () => void
  onClick?: (event: MouseEvent) => void
}

export type ModelGroup = {
  provider: string
  models: AnyModel[]
  custom: boolean
}

type ModelWithReference = AnyModel & {
  quickforgeModelRef?: { source?: string }
}

/**
 * Model identity check (same contract as pi-ai's `modelsAreEqual`).
 *
 * Kept local on purpose: importing that helper pulled the entire multi-provider
 * runtime into the browser entry chunk, while the menu only needs identity.
 */
export function modelsAreEqual(a: AnyModel | null | undefined, b: AnyModel | null | undefined): boolean {
  return Boolean(a && b && a.id === b.id && a.provider === b.provider)
}

export function createButton(className: string, text = '') {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.textContent = text
  return button
}

function ownedComposerModelMenus(anchor: HTMLElement) {
  return Array.from(document.querySelectorAll<ComposerModelMenuElement>('.quickforge-model-menu, .quickforge-model-sheet-backdrop'))
    .filter((menu) => menu.__quickforgeOwnerAnchor === anchor)
}

export function closeComposerModelMenu(anchor?: HTMLElement | null, scoped = false) {
  const menus = scoped
    ? anchor ? ownedComposerModelMenus(anchor) : []
    : Array.from(document.querySelectorAll<ComposerModelMenuElement>('.quickforge-model-menu, .quickforge-model-sheet-backdrop'))
  menus.forEach((menu) => {
    menu.__quickforgeCleanup?.()
    menu.remove()
  })
  anchor?.setAttribute('aria-expanded', 'false')
}

export function createModelSettingsButton(onOpenModelSettings: () => void, anchor?: HTMLElement | null) {
  const button = createButton('quickforge-model-settings-link', t('modelSelectorCustomModelSettings'))
  button.setAttribute('aria-label', t('modelSelectorCustomModelSettingsAriaLabel'))
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    closeComposerModelMenu(anchor)
    onOpenModelSettings()
  })
  return button
}

export function getAnchor(anchor?: HTMLElement | null) {
  return anchor ?? document.querySelector<HTMLElement>('.quickforge-model-trigger')
}

export function positionMainMenu(menu: HTMLElement, anchor?: HTMLElement | null) {
  const trigger = getAnchor(anchor)
  const width = Math.min(336, window.innerWidth - 24)
  menu.style.width = `${width}px`
  const measuredHeight = menu.offsetHeight || 360

  if (!trigger) {
    menu.style.left = `${Math.max(12, Math.round((window.innerWidth - width) / 2))}px`
    menu.style.top = `${Math.max(12, Math.round((window.innerHeight - measuredHeight) / 2))}px`
    return
  }

  const rect = trigger.getBoundingClientRect()
  const gap = 8
  const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))
  const preferredTop = rect.top - measuredHeight - gap
  const fallbackTop = rect.bottom + gap
  const top = preferredTop >= 12
    ? preferredTop
    : Math.min(fallbackTop, window.innerHeight - measuredHeight - 12)
  menu.style.left = `${left}px`
  menu.style.top = `${Math.max(12, top)}px`
}

export function groupModelsByProvider(models: readonly AnyModel[]): ModelGroup[] {
  const groups = new Map<string, ModelGroup>()
  for (const model of models) {
    const provider = model.provider || ''
    const existing = groups.get(provider)
    const isCustom = (model as ModelWithReference).quickforgeModelRef?.source === 'custom'
    if (existing) {
      existing.models.push(model)
      existing.custom = existing.custom || isCustom
    } else {
      groups.set(provider, { provider, models: [model], custom: isCustom })
    }
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      models: [...group.models].sort((a, b) => modelLabel(a).localeCompare(modelLabel(b))),
    }))
    .sort((a, b) => {
      if (a.custom !== b.custom) return a.custom ? -1 : 1
      return a.provider.localeCompare(b.provider)
    })
}

/** 视觉能力来自 `Model.input` 含 'image'，是仓库里唯一的能力信号。 */
export function modelSupportsImages(model: AnyModel): boolean {
  const input = (model as AnyModel & { input?: string[] }).input
  return Array.isArray(input) && input.includes('image')
}
