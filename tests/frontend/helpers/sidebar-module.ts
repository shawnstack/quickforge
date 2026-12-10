import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function read(relative: string) {
  return readFileSync(join(process.cwd(), relative), 'utf8')
}

export const sidebarModule = {
  chatSidebar: read('src/components/sidebar/ChatSidebar.tsx'),
  types: read('src/components/sidebar/chat-sidebar/sidebar-types.ts'),
  classes: read('src/components/sidebar/chat-sidebar/sidebar-classes.ts'),
  utils: read('src/components/sidebar/chat-sidebar/sidebar-utils.ts'),
  sessionRow: read('src/components/sidebar/chat-sidebar/SidebarSessionRow.tsx'),
  sessionDisplayControls: read('src/components/sidebar/chat-sidebar/SessionDisplayControls.tsx'),
  sessionTitleMarquee: read('src/components/sidebar/chat-sidebar/SessionTitleMarquee.tsx'),
  sessionHoverTip: read('src/components/sidebar/chat-sidebar/SessionHoverTip.tsx'),
  viewSortMenu: read('src/components/sidebar/chat-sidebar/ViewSortMenu.tsx'),
  projectMenu: read('src/components/sidebar/chat-sidebar/ProjectMenu.tsx'),
  searchDialog: read('src/components/sidebar/chat-sidebar/SidebarSearchDialog.tsx'),
  headerNav: read('src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx'),
  footer: read('src/components/sidebar/chat-sidebar/SidebarFooter.tsx'),
  pinnedSection: read('src/components/sidebar/chat-sidebar/SidebarPinnedSection.tsx'),
  projectsSection: read('src/components/sidebar/chat-sidebar/SidebarProjectsSection.tsx'),
  conversationsSection: read('src/components/sidebar/chat-sidebar/SidebarConversationsSection.tsx'),
  overlays: read('src/components/sidebar/chat-sidebar/SidebarOverlays.tsx'),
  useSidebarResize: read('src/components/sidebar/chat-sidebar/useSidebarResize.ts'),
  useSidebarSessionDisplay: read('src/components/sidebar/chat-sidebar/useSidebarSessionDisplay.ts'),
  useSidebarInteractions: read('src/components/sidebar/chat-sidebar/useSidebarInteractions.ts'),
  useSidebarDragAndDrop: read('src/components/sidebar/chat-sidebar/useSidebarDragAndDrop.ts'),
  sortableItems: read('src/components/sidebar/chat-sidebar/SortableSidebarItems.tsx'),
}

export const sidebarModuleSource = Object.values(sidebarModule).join('\n')
