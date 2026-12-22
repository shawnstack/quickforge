import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import { t } from '@/lib/i18n'
import { isExternalOnlyPresentationPath } from '../../workspace/artifact-preview-utils'
import { canOpenPresentationLocally } from '../../workspace/workspace-presentation'
import type { WorkspaceExternalOpenTarget } from '../../workspace/workspace-api'
import fileManagerIconUrl from '@/assets/icons/file-manager.svg'
import vscodeIconUrl from '@/assets/icons/vscode.svg'
import ideaIconUrl from '@/assets/icons/idea.svg'
import { positionFixedDropdown } from './floating-position'

export type OpenMenuDeps = {
  onOpenFilePreview?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
}

let activeOpenMenuCleanup: (() => void) | null = null

export function closeActiveOpenMenu() {
  activeOpenMenuCleanup?.()
  activeOpenMenuCleanup = null
}

/** 注册当前打开的外部/预览菜单关闭回调，保证 React 与命令式菜单全局互斥。 */
export function registerActiveOpenMenu(cleanup: () => void): () => void {
  closeActiveOpenMenu()
  activeOpenMenuCleanup = cleanup
  return () => {
    if (activeOpenMenuCleanup === cleanup) activeOpenMenuCleanup = null
  }
}

/** 打开菜单项图标：品牌图标用图片资源（img），预览用行内描边 SVG。 */
function createImageMenuIcon(url: string) {
  const icon = document.createElement('img')
  icon.className = 'quickforge-assistant-open-menu-icon'
  icon.src = url
  icon.alt = ''
  icon.draggable = false
  icon.setAttribute('aria-hidden', 'true')
  return icon
}

function createStrokeMenuIcon(pathMarkup: string) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('class', 'quickforge-assistant-open-menu-icon')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  icon.innerHTML = pathMarkup
  return icon
}

/**
 * 「打开｜▾」分裂按钮：主区点击直接预览（onOpenFilePreview），箭头区弹出
 * 菜单——文件预览 / 在文件管理器中显示，选择即执行。无预览能力（全局会话
 * 无项目上下文）时主区不渲染，整颗退化为纯菜单形态（wrapper 标记
 * -single，保留「打开 ▾」文字）。无任何可用动作时不渲染。菜单挂 wrapper
 * 内但用 fixed 视口定位（positionFixedDropdown），逃逸明细动画层
 * overflow:hidden 与消息列表滚动裁剪；pointerdown 在外、Escape、滚动/缩放
 * 即关闭；module 级互斥保证同时只有一个菜单。
 */
export function createOpenMenuControl(artifact: AiTurnArtifact, deps: OpenMenuDeps, compact: boolean) {
  const { onOpenFilePreview, onRevealFile } = deps
  if (!artifact.path || (!onOpenFilePreview && !onRevealFile)) return null

  const wrapper = document.createElement('span')
  wrapper.className = 'quickforge-assistant-open-action'

  const canPreview = Boolean(onOpenFilePreview && artifact.path)
  const presentation = isExternalOnlyPresentationPath(artifact.path)
  const download = presentation && !canOpenPresentationLocally()
  if (download && !canPreview) return null
  const primaryTitle = presentation ? t(download ? 'download' : 'presentationOpen') : t('assistantArtifactPreview')

  if (canPreview) {
    const main = document.createElement('button')
    main.type = 'button'
    main.className = `quickforge-assistant-artifact-card-open quickforge-assistant-open-main${compact ? ' quickforge-assistant-open-compact' : ''}`
    main.title = primaryTitle
    const label = document.createElement('span')
    label.textContent = download ? t('download') : t('assistantArtifactOpen')
    main.append(label)
    main.addEventListener('click', (event) => {
      event.stopPropagation()
      onOpenFilePreview?.(artifact.path ?? '')
    })
    if (download) {
      main.classList.remove('quickforge-assistant-open-main')
      wrapper.append(main)
      return wrapper
    }
    wrapper.append(main)
  } else {
    wrapper.classList.add('quickforge-assistant-open-single')
  }

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = `quickforge-assistant-artifact-card-open quickforge-assistant-open-menu-zone${compact ? ' quickforge-assistant-open-compact' : ''}`
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.setAttribute('aria-label', t('assistantArtifactOpenMenu'))
  const caret = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  caret.setAttribute('class', 'quickforge-assistant-open-caret')
  caret.setAttribute('viewBox', '0 0 24 24')
  caret.setAttribute('aria-hidden', 'true')
  caret.innerHTML = '<path d="m6 9 6 6 6-6"/>'
  if (!canPreview) {
    const label = document.createElement('span')
    label.textContent = t('assistantArtifactOpen')
    trigger.append(label)
  }
  trigger.append(caret)

  let cleanup: (() => void) | null = null

  const closeMenu = () => {
    cleanup?.()
    cleanup = null
    trigger.setAttribute('aria-expanded', 'false')
    if (activeOpenMenuCleanup === close) activeOpenMenuCleanup = null
  }
  activeOpenMenuCleanup = null

  const openMenu = () => {
    closeActiveOpenMenu()
    const menu = document.createElement('div')
    menu.className = 'quickforge-assistant-open-menu'
    menu.setAttribute('role', 'menu')

    const items: Array<{ label: string; icon: HTMLElement | SVGElement; action: () => void }> = []
    if (onOpenFilePreview && artifact.path) {
      items.push({
        label: primaryTitle,
        icon: createStrokeMenuIcon('<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>'),
        action: () => onOpenFilePreview(artifact.path ?? ''),
      })
    }
    if (onRevealFile && artifact.path) {
      const targets: Array<{ target: WorkspaceExternalOpenTarget; label: string; iconUrl: string }> = [
        { target: 'explorer', label: t('assistantArtifactReveal'), iconUrl: fileManagerIconUrl },
        { target: 'vscode', label: t('openInVSCode'), iconUrl: vscodeIconUrl },
        { target: 'idea', label: t('openInIDEA'), iconUrl: ideaIconUrl },
      ]
      for (const { target, label, iconUrl } of targets) {
        items.push({
          label,
          icon: createImageMenuIcon(iconUrl),
          action: () => onRevealFile?.(artifact.path ?? '', target),
        })
      }
    }
    items.forEach((item) => {
      const menuItem = document.createElement('button')
      menuItem.type = 'button'
      menuItem.className = 'quickforge-assistant-open-menu-item'
      menuItem.setAttribute('role', 'menuitem')
      const label = document.createElement('span')
      label.textContent = item.label
      menuItem.append(item.icon, label)
      menuItem.addEventListener('click', (event) => {
        event.stopPropagation()
        closeMenu()
        item.action()
      })
      menu.append(menuItem)
    })

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target || wrapper.contains(target)) return
      closeMenu()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeMenu()
    }
    const handleScrollOrResize = () => closeMenu()
    cleanup = () => {
      menu.remove()
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('scroll', handleScrollOrResize, true)
      window.removeEventListener('resize', handleScrollOrResize)
    }
    activeOpenMenuCleanup = closeMenu

    wrapper.append(menu)
    positionFixedDropdown(trigger, menu)
    trigger.setAttribute('aria-expanded', 'true')
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('scroll', handleScrollOrResize, true)
    window.addEventListener('resize', handleScrollOrResize)
  }

  trigger.addEventListener('click', (event) => {
    event.stopPropagation()
    if (cleanup) closeMenu()
    else openMenu()
  })

  wrapper.append(trigger)
  return wrapper
}
