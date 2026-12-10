import { ChevronRight, MessageSquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { QuickForgeSessionMetadata, SidebarSessionSortMode } from '@/lib/types'
import {
  chevronClass,
  collapseInnerClass,
  collapsePanelClass,
  collapsePanelClosedClass,
  collapsePanelOpenClass,
  draggableSectionTitleClass,
  sectionActionButtonClass,
  sectionHeaderClass,
} from './sidebar-classes'
import { formatSessionTime } from './sidebar-utils'
import { SessionDisplayControls } from './SessionDisplayControls'
import { SidebarSessionRow } from './SidebarSessionRow'
import type {
  SidebarSectionDragHandleProps,
  SidebarSessionRowPropsFactory,
} from './sidebar-types'

type SidebarConversationsSectionProps = {
  dragHandle: SidebarSectionDragHandleProps
  sidebarOpen: boolean
  conversationsVisuallyCollapsed: boolean
  globalSessions: QuickForgeSessionMetadata[]
  visibleGlobalSessions: QuickForgeSessionMetadata[]
  globalVisibleCount: number
  globalHasMore: boolean
  globalAppending: boolean
  sessionSortMode: SidebarSessionSortMode
  suppressSectionHeaderClickRef: React.MutableRefObject<boolean>
  toggleConversationsCollapsed: () => void
  showMoreGlobalSessions: () => void
  onStartNewGlobalChat: () => void
  sessionRowProps: SidebarSessionRowPropsFactory
}

/** 渲染侧栏全局对话（Conversations / Tasks）区块及其渐进展开列表。 */
export function SidebarConversationsSection({
  dragHandle: { listeners, attributes, setActivatorNodeRef, isDragging },
  sidebarOpen,
  conversationsVisuallyCollapsed,
  globalSessions,
  visibleGlobalSessions,
  globalVisibleCount,
  globalHasMore,
  globalAppending,
  sessionSortMode,
  suppressSectionHeaderClickRef,
  toggleConversationsCollapsed,
  showMoreGlobalSessions,
  onStartNewGlobalChat,
  sessionRowProps,
}: SidebarConversationsSectionProps) {
  return (
    <div className="px-3 pb-3">
      <div
        className={sectionHeaderClass}
        onPointerDown={() => {
          suppressSectionHeaderClickRef.current = false
        }}
        onClick={() => {
          if (suppressSectionHeaderClickRef.current) {
            suppressSectionHeaderClickRef.current = false
            return
          }
          toggleConversationsCollapsed()
        }}
      >
        <button
          ref={setActivatorNodeRef}
          type="button"
          className={cn(draggableSectionTitleClass, isDragging && 'cursor-grabbing')}
          aria-expanded={!conversationsVisuallyCollapsed}
          {...attributes}
          {...listeners}
        >
          <span className="truncate">{t('conversations')}</span>
          <ChevronRight className={cn(chevronClass, !conversationsVisuallyCollapsed && 'rotate-90')} />
        </button>
        <Button
          variant="ghost"
          size="icon"
          className={sectionActionButtonClass}
          onClick={(event) => {
            event.stopPropagation()
            onStartNewGlobalChat()
          }}
          aria-label={t('newChat')}
        >
          <MessageSquarePlus className="size-4" />
        </Button>
      </div>

      <div className={cn(collapsePanelClass, conversationsVisuallyCollapsed && 'transition-none', conversationsVisuallyCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass)}>
        <div className={collapseInnerClass}>
          <div className="pb-2">
            {globalSessions.length === 0 && !globalHasMore ? (
              <div className="px-3 py-3 text-xs">{t('noSavedConversations')}</div>
            ) : (
              <div className="space-y-0.5">
                {visibleGlobalSessions.map((session) => (
                  <SidebarSessionRow
                    key={session.id}
                    variant="global"
                    {...sessionRowProps(session, formatSessionTime(sessionSortMode === 'createdAt' ? session.createdAt : session.lastModified))}
                  />
                ))}
                <SessionDisplayControls
                  visibleCount={globalVisibleCount}
                  loadedCount={globalSessions.length}
                  hasMore={globalHasMore}
                  loading={globalAppending}
                  onShowMore={showMoreGlobalSessions}
                  sidebarOpen={sidebarOpen}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
