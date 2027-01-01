/* eslint-disable react-refresh/only-export-components -- exports the two menu halves (trigger + popover) plus their shared controller hook. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Shield, SlidersHorizontal } from 'lucide-react'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { t } from '@/lib/i18n'
import type { AgentAccessMode } from '@/lib/types'
import type { CapabilitySuggestion } from '../capability-suggestions'

const PlusIcon = (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </svg>
)

const AttachmentIcon = (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  </svg>
)

const PluginsIcon = (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7.5 4.5h5a1.5 1.5 0 0 1 1.5 1.5v2h1a2.5 2.5 0 0 1 0 5h-1v2a1.5 1.5 0 0 1-1.5 1.5h-2v1a2.5 2.5 0 0 1-5 0v-1h-2A1.5 1.5 0 0 1 2 15.5v-3h1a2 2 0 1 0 0-4H2v-2A1.5 1.5 0 0 1 3.5 5h2v-1a2.5 2.5 0 0 1 5 0v.5Z" />
  </svg>
)

const BackIcon = (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m15 18-6-6 6-6" />
  </svg>
)

const PLUGIN_ROW_ICONS: Record<CapabilitySuggestion['iconKind'], ReactElement> = {
  plugin: PluginsIcon,
  document: (
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.4 2.8h6.1L15.8 7v10.2H5.4z" /><path d="M11.4 2.9V7h4.1" /><path d="M7.6 10.2h5" /><path d="M7.6 13h4.3" />
    </svg>
  ),
  spreadsheet: (
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.4" y="4" width="13.2" height="12.2" rx="1.5" /><path d="M3.4 8h13.2" /><path d="M7.8 4v12.2" /><path d="M12.2 4v12.2" /><path d="M3.4 12h13.2" />
    </svg>
  ),
  presentation: (
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4.2h14" /><rect x="4.2" y="4.2" width="11.6" height="8.4" rx="1.2" /><path d="M10 12.6v3.2" /><path d="m7.2 17 2.8-1.2 2.8 1.2" /><path d="M7.1 9.5 9 7.7l1.5 1.3 2.4-2.5" />
    </svg>
  ),
  skill: PluginsIcon,
  tool: PluginsIcon,
  command: PluginsIcon,
}

export type ComposerPlusView = 'main' | 'plugins'

export type ComposerPlusMenuController = {
  open: boolean
  view: ComposerPlusView
  triggerRef: RefObject<HTMLButtonElement | null>
  toggle: () => void
  close: () => void
  setView: (view: ComposerPlusView) => void
}

/**
 * Shared state for the trigger (left control row) and the popover (next to the
 * editor card). `onBeforeOpen` closes the other composer popovers: they are
 * mutually exclusive with this one.
 */
export function useComposerPlusMenu(onBeforeOpen?: () => void): ComposerPlusMenuController {
  const [open, setOpen] = useState(false)
  const [view, setViewState] = useState<ComposerPlusView>('main')
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const close = useCallback(() => setOpen(false), [])
  const toggle = useCallback(() => {
    setOpen((wasOpen) => {
      if (wasOpen) return false
      onBeforeOpen?.()
      return true
    })
    setViewState('main')
  }, [onBeforeOpen])
  const setView = useCallback((next: ComposerPlusView) => setViewState(next), [])

  return useMemo(
    () => ({ open, view, triggerRef, toggle, close, setView }),
    [close, open, setView, toggle, view],
  )
}

export type ComposerPlusTriggerProps = {
  controller: ComposerPlusMenuController
  disabled?: boolean
  showAccessWarning?: boolean
}

export function ComposerPlusTrigger({ controller, disabled = false, showAccessWarning = false }: ComposerPlusTriggerProps) {
  const { open, triggerRef, toggle } = controller
  const mobileViewport = useMobileViewport()
  return (
    <button
      ref={triggerRef}
      type="button"
      className="quickforge-plus-inline relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent text-muted-foreground"
      title={t('composerAddMenu')}
      aria-label={t('composerAddMenu')}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={disabled}
      onPointerDown={mobileViewport ? undefined : (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (disabled) return
        toggle()
      }}
      onClick={(event) => {
        event.stopPropagation()
        if (!mobileViewport) {
          event.preventDefault()
          return
        }
        if (disabled) return
        toggle()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'ArrowDown') return
        event.preventDefault()
        event.stopPropagation()
        if (disabled) return
        toggle()
      }}
    >
      {PlusIcon}
      {showAccessWarning ? <span className="quickforge-plus-warn-dot" aria-hidden="true" /> : null}
    </button>
  )
}

const PLUS_MENU_WIDTH = 320
const PLUS_MENU_GAP = 8
const PLUS_MENU_EDGE = 12
const PLUS_MENU_FALLBACK_HEIGHT = 120
const PLUS_MENU_MIN_MAX_HEIGHT = 140
const PLUS_MENU_PREFER_BELOW_HEIGHT = 180

export type PlusPopoverAnchor = {
  left: number
  top: number
  width: number
  maxHeight: number
  placement: 'top' | 'bottom'
}

/** Measure fixed popover coordinates from the trigger rect, flipping above when space below is tight. */
export function positionPlusPopover(
  rect: { left: number; top: number; bottom: number; width: number },
  measuredHeight: number,
  viewport: { width: number; height: number },
): PlusPopoverAnchor {
  const width = Math.min(PLUS_MENU_WIDTH, Math.max(160, viewport.width - PLUS_MENU_EDGE * 2))
  const left = Math.max(PLUS_MENU_EDGE, Math.min(rect.left, viewport.width - width - PLUS_MENU_EDGE))
  const height = measuredHeight > 0 ? measuredHeight : PLUS_MENU_FALLBACK_HEIGHT
  const spaceBelow = viewport.height - rect.bottom - PLUS_MENU_GAP - PLUS_MENU_EDGE
  const spaceAbove = rect.top - PLUS_MENU_GAP - PLUS_MENU_EDGE

  if (spaceBelow >= height || (spaceBelow >= PLUS_MENU_PREFER_BELOW_HEIGHT && spaceBelow >= spaceAbove)) {
    const maxHeight = Math.max(PLUS_MENU_MIN_MAX_HEIGHT, Math.floor(spaceBelow))
    const visibleHeight = Math.min(height, maxHeight)
    const top = Math.max(
      PLUS_MENU_EDGE,
      Math.min(rect.bottom + PLUS_MENU_GAP, viewport.height - visibleHeight - PLUS_MENU_EDGE),
    )
    return { left, top, width, maxHeight, placement: 'bottom' }
  }

  const maxHeight = Math.max(PLUS_MENU_MIN_MAX_HEIGHT, Math.floor(spaceAbove))
  const visibleHeight = Math.min(height, maxHeight)
  const top = Math.max(PLUS_MENU_EDGE, rect.top - visibleHeight - PLUS_MENU_GAP)
  return { left, top, width, maxHeight, placement: 'top' }
}

function PlusMenuItem({
  className,
  icon,
  label,
  description,
  pluginName,
  selectOnClick = false,
  onSelect,
}: {
  className?: string
  icon: ReactElement
  label: string
  description?: string
  pluginName?: string
  selectOnClick?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`quickforge-plus-popover-item${className ? ` ${className}` : ''}`}
      data-quickforge-plugin-name={pluginName}
      onPointerDown={selectOnClick ? undefined : (event) => {
        event.preventDefault()
        event.stopPropagation()
        onSelect()
      }}
      onClick={selectOnClick ? (event) => {
        event.stopPropagation()
        onSelect()
      } : undefined}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        onSelect()
      }}
    >
      <span className="quickforge-plus-popover-item-icon">{icon}</span>
      <span className="quickforge-plus-popover-item-main">
        <span className="quickforge-plus-popover-item-label">{label}</span>
        {description ? <span className="quickforge-plus-popover-item-description">{description}</span> : null}
      </span>
    </button>
  )
}

export type ComposerPlusPopoverProps = {
  controller: ComposerPlusMenuController
  attachmentsEnabled: boolean
  pluginsEnabled: boolean
  availablePluginRows: () => CapabilitySuggestion[]
  selectPluginCapability: (pluginName: string) => void
  onPickAttachment: () => void
  mobileModelLabel?: string
  onOpenModelSelector?: () => void
  showAccessControl?: boolean
  agentAccessMode?: AgentAccessMode
  onOpenAccessMenu?: () => void
}

export function ComposerPlusPopover({
  controller,
  attachmentsEnabled,
  pluginsEnabled,
  availablePluginRows,
  selectPluginCapability,
  onPickAttachment,
  mobileModelLabel,
  onOpenModelSelector,
  showAccessControl = false,
  agentAccessMode = 'default',
  onOpenAccessMenu,
}: ComposerPlusPopoverProps) {
  const { open, view, setView, close, triggerRef } = controller
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [anchor, setAnchor] = useState<PlusPopoverAnchor | null>(null)
  const mobileViewport = useMobileViewport()

  useLayoutEffect(() => {
    if (!open || mobileViewport) return undefined
    const reposition = () => {
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const menuEl = popoverRef.current
      const measuredHeight = menuEl ? Math.max(menuEl.scrollHeight, menuEl.offsetHeight) : 0
      setAnchor(positionPlusPopover(
        { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width },
        measuredHeight,
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }
    reposition()
    window.addEventListener('resize', reposition, true)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition, true)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, view, triggerRef, mobileViewport])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (popoverRef.current?.contains(target ?? null)) return
      if (triggerRef.current?.contains(target ?? null)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        triggerRef.current?.focus()
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const items = Array.from(popoverRef.current?.querySelectorAll<HTMLButtonElement>('.quickforge-plus-popover-item') ?? [])
      if (items.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement)
      let nextIndex: number
      if (event.key === 'Home') nextIndex = 0
      else if (event.key === 'End') nextIndex = items.length - 1
      else if (event.key === 'ArrowDown') nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
      else nextIndex = currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length
      items[nextIndex]?.focus()
    }
    if (!mobileViewport) {
      document.addEventListener('pointerdown', onPointerDown, true)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      if (!mobileViewport) {
        document.removeEventListener('pointerdown', onPointerDown, true)
      }
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [close, open, triggerRef, mobileViewport])

  if (!open) return null

  const menuTitle = view === 'plugins' ? t('composerAddPlugins') : t('composerAddMenu')
  const menuItems = view === 'main' ? (
    <>
      {attachmentsEnabled ? (
        <PlusMenuItem
          icon={AttachmentIcon}
          label={t('composerAddAttachment')}
          selectOnClick={mobileViewport}
          onSelect={() => {
            close()
            onPickAttachment()
          }}
        />
      ) : null}
      {pluginsEnabled && availablePluginRows().length > 0 ? (
        <PlusMenuItem
          icon={PluginsIcon}
          label={t('composerAddPlugins')}
          selectOnClick={mobileViewport}
          onSelect={() => setView('plugins')}
        />
      ) : null}
    </>
  ) : (
    <>
      <PlusMenuItem
        className="quickforge-plus-popover-back"
        icon={BackIcon}
        label={t('composerAddBack')}
        selectOnClick={mobileViewport}
        onSelect={() => setView('main')}
      />
      {availablePluginRows().map((row) => (
        <PlusMenuItem
          key={`${row.pluginName}:${row.label}`}
          icon={PLUGIN_ROW_ICONS[row.iconKind] ?? PluginsIcon}
          label={row.label}
          description={row.description}
          pluginName={row.pluginName}
          selectOnClick={mobileViewport}
          onSelect={() => {
            selectPluginCapability(row.pluginName)
            close()
          }}
        />
      ))}
    </>
  )

  if (mobileViewport) {
    const pluginRows = pluginsEnabled ? availablePluginRows() : []
    const hasPlugins = pluginRows.length > 0
    const hasTiles = attachmentsEnabled || hasPlugins
    const hasSettingsRows = Boolean(onOpenModelSelector || (showAccessControl && onOpenAccessMenu))
    const isFullAccess = agentAccessMode === 'full-access'
    return (
      <MobileBottomSheet open ariaLabel={menuTitle} contentRef={popoverRef} onClose={close}>
        {view === 'main' ? (
          <div role="menu" aria-label={menuTitle} className="flex flex-col py-1">
            {hasTiles ? (
              <div className={`quickforge-mobile-plus-tiles${attachmentsEnabled && hasPlugins ? '' : ' quickforge-mobile-plus-tiles--single'}`}>
                {attachmentsEnabled ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="quickforge-plus-popover-item quickforge-mobile-plus-tile"
                    onClick={(event) => {
                      event.stopPropagation()
                      close()
                      onPickAttachment()
                    }}
                  >
                    {AttachmentIcon}
                    <span>{t('composerAddAttachment')}</span>
                  </button>
                ) : null}
                {hasPlugins ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="quickforge-plus-popover-item quickforge-mobile-plus-tile"
                    onClick={(event) => {
                      event.stopPropagation()
                      setView('plugins')
                    }}
                  >
                    {PluginsIcon}
                    <span>{t('composerAddPlugins')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {hasTiles && hasSettingsRows ? <div className="quickforge-mobile-sheet-sep" aria-hidden="true" /> : null}
            {onOpenModelSelector ? (
              <button
                type="button"
                role="menuitem"
                className="quickforge-plus-popover-item quickforge-mobile-plus-row"
                onClick={(event) => {
                  event.stopPropagation()
                  close()
                  // Delay until the current sheet unmounts so modal inert isolation settles cleanly.
                  window.requestAnimationFrame(() => onOpenModelSelector())
                }}
              >
                <SlidersHorizontal className="size-[18px] shrink-0 text-muted-foreground" />
                <span className="shrink-0 font-medium text-foreground">{t('mobileModelAndThinking')}</span>
                <span className="ml-auto flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                  {mobileModelLabel ? <span className="truncate">{mobileModelLabel}</span> : null}
                  <ChevronRight className="size-4 shrink-0 opacity-70" />
                </span>
              </button>
            ) : null}
            {showAccessControl && onOpenAccessMenu ? (
              <button
                type="button"
                role="menuitem"
                className="quickforge-plus-popover-item quickforge-mobile-plus-row"
                onClick={(event) => {
                  event.stopPropagation()
                  close()
                  window.requestAnimationFrame(() => onOpenAccessMenu())
                }}
              >
                <Shield className="size-[18px] shrink-0 text-muted-foreground" />
                <span className="shrink-0 font-medium text-foreground">{t('mobileAccessLabel')}</span>
                <span className={`ml-auto flex min-w-0 items-center gap-1 text-xs ${isFullAccess ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>
                  <span className="truncate">{isFullAccess ? t('agentAccessFullLabel') : t('agentAccessDefaultLabel')}</span>
                  <ChevronRight className="size-4 shrink-0 opacity-70" />
                </span>
              </button>
            ) : null}
          </div>
        ) : (
          <div role="menu" aria-label={menuTitle} className="flex flex-col py-1">
            {menuItems}
          </div>
        )}
      </MobileBottomSheet>
    )
  }

  const popover = (
    <div
      ref={popoverRef}
      className="quickforge-plus-popover quickforge-menu-in"
      role="menu"
      aria-label={menuTitle}
      data-placement={anchor?.placement ?? 'bottom'}
      style={anchor
        ? {
            left: `${anchor.left}px`,
            top: `${anchor.top}px`,
            width: `${anchor.width}px`,
            maxHeight: `${anchor.maxHeight}px`,
          }
        : { left: '-9999px', top: '-9999px', width: `${PLUS_MENU_WIDTH}px` }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="quickforge-plus-popover-header">
        {menuTitle}
      </div>
      {menuItems}
    </div>
  )

  return typeof document !== 'undefined' && document.body
    ? createPortal(popover, document.body)
    : popover
}
