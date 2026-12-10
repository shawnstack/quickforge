import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import {
  chevronClass,
  collapseInnerClass,
  collapsePanelClass,
  collapsePanelClosedClass,
  collapsePanelOpenClass,
  sectionHeaderClass,
  sectionToggleClass,
} from './sidebar-classes'
import { formatSessionTime } from './sidebar-utils'
import { LoadMoreSentinel } from './SessionDisplayControls'
import { SidebarSessionRow } from './SidebarSessionRow'
import type { SidebarPinnedSessionItem, SidebarSessionRowPropsFactory } from './sidebar-types'

type SidebarPinnedSectionProps = {
  pinnedSessionItems: SidebarPinnedSessionItem[]
  pinnedCollapsed: boolean
  pinnedHasMore: boolean
  pinnedLoading: boolean
  suppressSectionHeaderClickRef: React.MutableRefObject<boolean>
  onTogglePinnedCollapsed: () => void
  onLoadMorePinned: () => void
  sessionRowProps: SidebarSessionRowPropsFactory
}

/** 渲染置顶会话区块；由内容驱动挂载（不因 loading 单独挂载，避免切回聚焦时闪烁空块）。 */
export function SidebarPinnedSection({
  pinnedSessionItems,
  pinnedCollapsed,
  pinnedHasMore,
  pinnedLoading,
  suppressSectionHeaderClickRef,
  onTogglePinnedCollapsed,
  onLoadMorePinned,
  sessionRowProps,
}: SidebarPinnedSectionProps) {
  return (
    <div className="px-3 pb-1">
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
          onTogglePinnedCollapsed()
        }}
      >
        <button type="button" className={sectionToggleClass} aria-expanded={!pinnedCollapsed}>
          <span className="truncate">{t('pinnedConversations')}</span>
          <ChevronRight className={cn(chevronClass, !pinnedCollapsed && 'rotate-90')} />
        </button>
      </div>
      <div className={cn(collapsePanelClass, pinnedCollapsed ? collapsePanelClosedClass : collapsePanelOpenClass)}>
        <div className={collapseInnerClass}>
          <div className="space-y-0.5">
            {pinnedSessionItems.map(({ session }) => (
              <SidebarSessionRow
                key={session.id}
                variant="pinned"
                {...sessionRowProps(session, formatSessionTime(session.pinnedAt))}
              />
            ))}
            <LoadMoreSentinel onLoadMore={onLoadMorePinned} enabled={!pinnedCollapsed && pinnedHasMore && !pinnedLoading} />
          </div>
        </div>
      </div>
    </div>
  )
}
