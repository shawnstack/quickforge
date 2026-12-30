import { useRef, useState, type Dispatch, type SetStateAction, type RefObject } from 'react'
import { Download, Loader2, Maximize, Minimize, PanelRight, Plus, SquareTerminal, Trash2 } from 'lucide-react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import { Button } from '@/components/ui/button'
import { ExportOptionsPopover } from '@/components/chat/export/ExportMenuPopover'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { viewFromPanelKind } from './useInspectorTabs'
import { useSideChatExport } from './useSideChatExport'
import type { SideChatAgent } from './side-chat-agent'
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
  availablePanelTabItems: WorkspacePanelTabMeta[]
  fullscreen: boolean
  fullscreenAnimating: boolean
  globalTerminalOpen: boolean
  onShowGlobalTerminal?: () => void
  onOpenChange: (open: boolean) => void
  toggleFullscreen: (afterExit?: () => void) => void
  sideChatExport?: { agent: SideChatAgent; revision: number; sessionId?: string; sessionTitle?: string; onClear?: () => void }
}

export function WorkspaceInspectorHeader({ panelTabs, activePanelTab, projectName, tabListOpen, setTabListOpen, tabListRef, menuRef, menuOpen, setMenuOpen, draggingPanelTabId, activatePanelTab, closePanelTab, closeOtherPanelTabs, closeAllPanelTabs, handlePanelTabDragStart, finishPanelTabDrag, handlePanelTabDragEnd, openPanelTab, availablePanelTabItems, fullscreen, fullscreenAnimating, globalTerminalOpen, onShowGlobalTerminal, onOpenChange, toggleFullscreen, sideChatExport }: WorkspaceInspectorHeaderProps) {
  const { sideChatExportReady, sideChatCanChooseQuestions, sideChatExporting, handleExportSideChat } = useSideChatExport(sideChatExport)
  const [sideChatExportMenuOpen, setSideChatExportMenuOpen] = useState(false)
  const sideChatExportButtonRef = useRef<HTMLButtonElement | null>(null)
  const showSideChatExport = activePanelTab?.kind === 'side-chat' && Boolean(sideChatExport)
  const exportMenuVisible = showSideChatExport && sideChatCanChooseQuestions && sideChatExportMenuOpen && !sideChatExporting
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
        {showSideChatExport ? (
          <>
            {sideChatExport?.onClear ? (
              <Button
                variant="ghost"
                size="icon"
                type="button"
                className="shrink-0 rounded-[10px] text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-40"
                disabled={!sideChatExportReady || sideChatExporting}
                onClick={() => {
                  setSideChatExportMenuOpen(false)
                  sideChatExport.onClear?.()
                }}
                aria-label={t('sideChatClear')}
                title={t('sideChatClear')}
                data-quickforge-action="clear-side-chat"
              >
                <Trash2 className="size-[17px] stroke-[1.85]" />
              </Button>
            ) : null}
            <Button
              ref={sideChatExportButtonRef}
              variant="ghost"
              size="icon"
              type="button"
              className={cn(
                'shrink-0 rounded-[10px] text-muted-foreground hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground disabled:opacity-40',
                exportMenuVisible && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground',
              )}
              disabled={!sideChatExportReady || sideChatExporting}
              onClick={() => {
                if (sideChatCanChooseQuestions) {
                  setSideChatExportMenuOpen((value) => !value)
                  return
                }
                void handleExportSideChat({ includeQuestions: true })
              }}
              aria-label={sideChatExporting ? t('exportBusy') : t('exportHtml')}
              title={sideChatExporting ? t('exportBusy') : t('exportHtml')}
              aria-haspopup={sideChatCanChooseQuestions ? 'menu' : undefined}
              aria-expanded={sideChatCanChooseQuestions ? exportMenuVisible : undefined}
              data-quickforge-action="export-side-chat"
            >
              {sideChatExporting ? <Loader2 className="size-[18px] animate-spin" /> : <Download className="size-[18px] stroke-[1.85]" />}
            </Button>
            <ExportOptionsPopover
              open={exportMenuVisible}
              anchorRef={sideChatExportButtonRef}
              align="end"
              ariaLabel={t('exportHtml')}
              onClose={() => setSideChatExportMenuOpen(false)}
              onSelect={(includeQuestions) => void handleExportSideChat({ includeQuestions })}
            />
          </>
        ) : null}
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
                const active = item.kind === activePanelTab?.kind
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
