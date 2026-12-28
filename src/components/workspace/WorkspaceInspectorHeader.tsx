import { Bot, Maximize, Minimize, PanelRight, Plus, SquareTerminal } from 'lucide-react'
import type { Dispatch, SetStateAction, RefObject } from 'react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { viewFromPanelKind } from './useInspectorTabs'
import type { WorkspacePanelTab, WorkspacePanelPrimaryTabKind } from './workspace-inspector-tabs'
import type { WorkspacePanelTabMeta } from './workspace-panel-tabs'
import { WorkspaceTabStrip } from './WorkspaceTabStrip'

type WorkspaceInspectorHeaderProps = {
  panelTabs: WorkspacePanelTab[]
  activePanelTab?: WorkspacePanelTab
  projectName?: string
  tabListOpen: boolean
  setTabListOpen: Dispatch<SetStateAction<boolean>>
  tabListRef: RefObject<HTMLDivElement | null>
  menuRef: RefObject<HTMLDivElement | null>
  menuOpen: boolean
  setMenuOpen: Dispatch<SetStateAction<boolean>>
  draggingPanelTabId?: string
  activatePanelTab: (tab: WorkspacePanelTab) => void
  closePanelTab: (id: string) => void
  closeOtherPanelTabs: () => void
  closeAllPanelTabs: () => void
  handlePanelTabDragStart: (event: DragStartEvent) => void
  finishPanelTabDrag: () => void
  handlePanelTabDragEnd: (event: DragEndEvent) => void
  openPanelTab: (kind: WorkspacePanelPrimaryTabKind, nextView?: ReturnType<typeof viewFromPanelKind>) => void
  onOpenAgentBrowser?: () => void
  agentBrowserActive?: boolean
  availablePanelTabItems: WorkspacePanelTabMeta[]
  fullscreen: boolean
  fullscreenAnimating: boolean
  globalTerminalOpen: boolean
  onShowGlobalTerminal?: () => void
  onOpenChange: (open: boolean) => void
  toggleFullscreen: (afterExit?: () => void) => void
}

export function WorkspaceInspectorHeader({ panelTabs, activePanelTab, projectName, tabListOpen, setTabListOpen, tabListRef, menuRef, menuOpen, setMenuOpen, draggingPanelTabId, activatePanelTab, closePanelTab, closeOtherPanelTabs, closeAllPanelTabs, handlePanelTabDragStart, finishPanelTabDrag, handlePanelTabDragEnd, openPanelTab, onOpenAgentBrowser, agentBrowserActive = false, availablePanelTabItems, fullscreen, fullscreenAnimating, globalTerminalOpen, onShowGlobalTerminal, onOpenChange, toggleFullscreen }: WorkspaceInspectorHeaderProps) {
  return (
    <div className={cn(
      'flex h-14 shrink-0 items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background pl-3 transition-opacity duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)',
      fullscreen ? 'pr-2' : 'pr-[5.5rem]',
      fullscreenAnimating ? 'opacity-0' : 'opacity-100',
    )}>
      <WorkspaceTabStrip
        panelTabs={panelTabs}
        activePanelTabId={activePanelTab?.id}
        projectName={projectName}
        tabListOpen={tabListOpen}
        setTabListOpen={setTabListOpen}
        tabListRef={tabListRef}
        draggingPanelTabId={draggingPanelTabId}
        activatePanelTab={activatePanelTab}
        closePanelTab={closePanelTab}
        closeOtherPanelTabs={closeOtherPanelTabs}
        closeAllPanelTabs={closeAllPanelTabs}
        handlePanelTabDragStart={handlePanelTabDragStart}
        finishPanelTabDrag={finishPanelTabDrag}
        handlePanelTabDragEnd={handlePanelTabDragEnd}
      />
      <div className="flex shrink-0 items-center gap-1">
        {panelTabs.length > 0 || fullscreen ? (
          <div ref={menuRef} className="relative shrink-0">
            <Button
              variant="ghost"
              size="icon"
              type="button"
              className="rounded-[10px] text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-40"
              onClick={() => setMenuOpen((value) => !value)}
              aria-label={t('rightPanelAddTab')}
              title={t('rightPanelAddTab')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <Plus className="size-[18px] stroke-[1.85]" />
            </Button>
            {menuOpen ? (
            <div className="absolute right-0 top-12 z-40 w-64 rounded-xl border border-border bg-popover p-1.5 shadow-quickforge" role="menu">
              {availablePanelTabItems.map((item) => {
                const Icon = item.icon
                const active = item.kind === activePanelTab?.kind && !(item.kind === 'browser' && agentBrowserActive)
                return (
                  <button
                    key={item.kind}
                    type="button"
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors',
                      active
                        ? 'bg-muted text-foreground'
                        : 'text-[color-mix(in_oklab,var(--foreground)_80%,transparent)] hover:bg-muted hover:text-foreground',
                    )}
                    onClick={() => openPanelTab(item.kind, viewFromPanelKind(item.kind))}
                    role="menuitem"
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </button>
                )
              })}
              {onOpenAgentBrowser ? (
                <button
                  type="button"
                  data-open-agent-browser-menu-item="true"
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors',
                    agentBrowserActive
                      ? 'bg-muted text-foreground'
                      : 'text-[color-mix(in_oklab,var(--foreground)_80%,transparent)] hover:bg-muted hover:text-foreground',
                  )}
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenAgentBrowser()
                  }}
                  role="menuitem"
                >
                  <Bot className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{t('liveBrowserAgentTabTitle')}</span>
                </button>
              ) : null}
            </div>
          ) : null}
          </div>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 rounded-[10px] text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-40"
          disabled={fullscreenAnimating}
          onClick={() => toggleFullscreen()}
          aria-label={fullscreen ? t('workspaceExitFullscreen') : t('workspaceFullscreen')}
          title={fullscreen ? t('workspaceExitFullscreen') : t('workspaceFullscreen')}
        >
          {fullscreen ? <Minimize className="size-[18px] stroke-[1.85]" /> : <Maximize className="size-[18px] stroke-[1.85]" />}
        </Button>
        {fullscreen ? (
          <>
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                'shrink-0 rounded-[10px] text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-40',
                globalTerminalOpen && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
              )}
              disabled={fullscreenAnimating || !onShowGlobalTerminal}
              onClick={() => toggleFullscreen(onShowGlobalTerminal)}
              aria-label={t('rightPanelTerminal')}
              title={t('rightPanelTerminal')}
            >
              <SquareTerminal className="size-[18px] stroke-[1.85]" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 rounded-[10px] bg-[var(--quickforge-sidebar-hover-bg)] text-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-40"
              disabled={fullscreenAnimating}
              onClick={() => toggleFullscreen(() => onOpenChange(false))}
              aria-label={t('workspaceCollapseRightPanel')}
              title={t('workspaceCollapseRightPanel')}
            >
              <PanelRight className="size-[18px] stroke-[1.85]" />
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )
}
