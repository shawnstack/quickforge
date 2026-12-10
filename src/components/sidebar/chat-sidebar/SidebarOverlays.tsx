import type {
  ProjectInfo,
  SidebarSessionSortMode,
  SidebarSessionViewMode,
} from '@/lib/types'
import { SessionHoverTip } from './SessionHoverTip'
import { ViewSortMenu } from './ViewSortMenu'
import { ProjectMenu } from './ProjectMenu'
import { SidebarSearchDialog, type SidebarSearchResult } from './SidebarSearchDialog'
import type {
  ChatSidebarProps,
  HoveredSessionTipState,
  SidebarMenuPosition,
} from './sidebar-types'

type SidebarOverlaysProps = {
  hoveredSessionTip: HoveredSessionTipState | null
  searchableSessions: SidebarSearchResult[]
  currentSessionHoverInfo?: ChatSidebarProps['currentSessionHoverInfo']
  viewSortMenuOpen: boolean
  viewSortMenuPosition: SidebarMenuPosition | null
  sessionViewMode: SidebarSessionViewMode
  sessionSortMode: SidebarSessionSortMode
  onSelectViewMode: (mode: SidebarSessionViewMode) => void
  onSelectSortMode: (mode: SidebarSessionSortMode) => void
  openProjectMenuProject?: ProjectInfo
  projectMenuPosition: SidebarMenuPosition | null
  confirmingDeleteProjectId: string | null
  onOpenProjectInExplorer?: (project: ProjectInfo) => void
  onOpenProjectSkills: (project: ProjectInfo) => void
  onCloseProjectMenu: () => void
  onRequestDeleteProject: (event: React.MouseEvent<HTMLButtonElement>, projectId: string) => void
  onConfirmDeleteProject: (event: React.MouseEvent<HTMLButtonElement>, projectId: string) => void
  searchOpen: boolean
  searchQuery: string
  searchResults: SidebarSearchResult[]
  loadingSessionId?: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  onSearchQueryChange: (value: string) => void
  onCloseSearch: () => void
  onSelectSearchResult: (sessionId: string) => void
}

/** 统一装配侧栏的悬浮提示、视图排序菜单、项目菜单与会话搜索弹层。 */
export function SidebarOverlays({
  hoveredSessionTip,
  searchableSessions,
  currentSessionHoverInfo,
  viewSortMenuOpen,
  viewSortMenuPosition,
  sessionViewMode,
  sessionSortMode,
  onSelectViewMode,
  onSelectSortMode,
  openProjectMenuProject,
  projectMenuPosition,
  confirmingDeleteProjectId,
  onOpenProjectInExplorer,
  onOpenProjectSkills,
  onCloseProjectMenu,
  onRequestDeleteProject,
  onConfirmDeleteProject,
  searchOpen,
  searchQuery,
  searchResults,
  loadingSessionId,
  searchInputRef,
  onSearchQueryChange,
  onCloseSearch,
  onSelectSearchResult,
}: SidebarOverlaysProps) {
  const hoveredSession = hoveredSessionTip
    ? searchableSessions.find((item) => item.session.id === hoveredSessionTip.sessionId)?.session
    : undefined

  return (
    <>
      {hoveredSessionTip && hoveredSession ? (
        <SessionHoverTip
          position={{ x: hoveredSessionTip.x, y: hoveredSessionTip.y }}
          session={hoveredSession}
          hoverInfo={currentSessionHoverInfo}
        />
      ) : null}

      {viewSortMenuOpen && viewSortMenuPosition ? (
        <ViewSortMenu
          position={viewSortMenuPosition}
          sessionViewMode={sessionViewMode}
          sessionSortMode={sessionSortMode}
          onSelectViewMode={onSelectViewMode}
          onSelectSortMode={onSelectSortMode}
        />
      ) : null}

      {openProjectMenuProject && projectMenuPosition ? (
        <ProjectMenu
          position={projectMenuPosition}
          project={openProjectMenuProject}
          confirmingDelete={confirmingDeleteProjectId === openProjectMenuProject.id}
          canOpenInExplorer={Boolean(onOpenProjectInExplorer)}
          onOpenInExplorer={(project) => {
            onCloseProjectMenu()
            onOpenProjectInExplorer?.(project)
          }}
          onOpenProjectSkills={(project) => {
            onCloseProjectMenu()
            onOpenProjectSkills(project)
          }}
          onRequestDelete={onRequestDeleteProject}
          onConfirmDelete={onConfirmDeleteProject}
        />
      ) : null}

      {searchOpen ? (
        <SidebarSearchDialog
          query={searchQuery}
          results={searchResults}
          loadingSessionId={loadingSessionId}
          inputRef={searchInputRef}
          onQueryChange={onSearchQueryChange}
          onClose={onCloseSearch}
          onSelectResult={onSelectSearchResult}
        />
      ) : null}
    </>
  )
}
