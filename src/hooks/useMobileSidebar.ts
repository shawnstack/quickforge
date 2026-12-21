import { useCallback, useEffect, useRef } from 'react'
import type { ProjectInfo } from '@/lib/types'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useUIStore } from '@/stores/ui-store'

export const MOBILE_EDGE_SWIPE_ZONE_PX = 32
export const MOBILE_SIDEBAR_SWIPE_DISTANCE_PX = 64

export type MobileSidebarSwipeAction = 'open' | 'close' | 'none'

/** 根据触摸起止坐标与当前抽屉开关态判定左边缘右滑打开或左滑关闭动作。 */
export function resolveMobileSidebarSwipeAction(input: {
  startX: number
  startY: number
  endX: number
  endY: number
  isOpen: boolean
}): MobileSidebarSwipeAction {
  const deltaX = input.endX - input.startX
  const deltaY = Math.abs(input.endY - input.startY)
  if (Math.abs(deltaX) < MOBILE_SIDEBAR_SWIPE_DISTANCE_PX) return 'none'
  if (Math.abs(deltaX) <= deltaY * 1.4) return 'none'
  if (!input.isOpen && input.startX <= MOBILE_EDGE_SWIPE_ZONE_PX && deltaX >= MOBILE_SIDEBAR_SWIPE_DISTANCE_PX) {
    return 'open'
  }
  if (input.isOpen && deltaX <= -MOBILE_SIDEBAR_SWIPE_DISTANCE_PX) {
    return 'close'
  }
  return 'none'
}

/** 为移动端视图绑定左边缘右滑拉出与左滑收起侧栏抽屉手势。 */
export function useMobileSidebarEdgeSwipe(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined
    let startPoint: { x: number; y: number; wasOpen: boolean } | null = null

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        startPoint = null
        return
      }
      if (document.querySelector('.quickforge-mobile-sheet-backdrop, .quickforge-model-sheet-backdrop')) {
        startPoint = null
        return
      }
      const touch = event.touches[0]
      startPoint = {
        x: touch.clientX,
        y: touch.clientY,
        wasOpen: useUIStore.getState().mobileSidebarOpen,
      }
    }

    const onTouchEnd = (event: TouchEvent) => {
      const origin = startPoint
      startPoint = null
      if (!origin || event.changedTouches.length === 0) return
      const touch = event.changedTouches[0]
      const action = resolveMobileSidebarSwipeAction({
        startX: origin.x,
        startY: origin.y,
        endX: touch.clientX,
        endY: touch.clientY,
        isOpen: origin.wasOpen,
      })
      if (action === 'open') useUIStore.getState().setMobileSidebarOpen(true)
      else if (action === 'close') useUIStore.getState().setMobileSidebarOpen(false)
    }

    const onTouchCancel = () => {
      startPoint = null
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [enabled])
}

/** 移动端侧栏抽屉：role=dialog + aria-modal，所以 Escape 必须关闭、打开时焦点移入、
 *  关闭时还原给打开者。这里的 `*FromSidebar` 包装先收抽屉再转发桌面同名动作，
 *  与桌面直连处理器分开保持引用稳定（memo 的桌面 ChatSidebar 不随无关状态重渲染）。
 *  Tab / Shift+Tab 在抽屉内循环（`useDialogFocusTrap`）：aria-modal 说了「抽屉之外不可交互」，
 *  键盘就得跟着守住——这是全应用最大的一块 aria-modal，别只靠视觉遮罩。
 *  抽屉开合状态直连 ui-store（原 ui 参数已去除）。 */
export function useMobileSidebar(options: {
  loadSessionWithTransition: (sessionId: string) => void
  startNewDefaultSession: () => void
  startNewExplicitGlobalSession: () => void
  startNewProjectChatWithInspectorReset: (project: ProjectInfo) => void | Promise<unknown>
  openGlobalSkills: () => void
  openMcp: () => void
  openAgents: () => void
  openScheduledTasks: () => void
  openProjectSkills: (project: ProjectInfo) => void
}) {
  const { loadSessionWithTransition, startNewDefaultSession, startNewExplicitGlobalSession, startNewProjectChatWithInspectorReset, openGlobalSkills, openMcp, openAgents, openScheduledTasks, openProjectSkills } = options

  const setMobileSidebarOpen = useUIStore((s) => s.setMobileSidebarOpen)
  const mobileSidebarOpen = useUIStore((s) => s.mobileSidebarOpen)

  const closeMobileSidebar = useCallback(() => {
    setMobileSidebarOpen(false)
  }, [setMobileSidebarOpen])

  const mobileSidebarDrawerRef = useRef<HTMLDivElement>(null)
  useDialogFocusTrap(mobileSidebarDrawerRef, { enabled: mobileSidebarOpen })
  useEffect(() => {
    if (!mobileSidebarOpen) return
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    mobileSidebarDrawerRef.current?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMobileSidebar()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus()
    }
  }, [mobileSidebarOpen, closeMobileSidebar])

  const loadSessionFromSidebar = useCallback((sessionId: string) => {
    closeMobileSidebar()
    loadSessionWithTransition(sessionId)
  }, [closeMobileSidebar, loadSessionWithTransition])

  const startNewDefaultSessionFromSidebar = useCallback(() => {
    closeMobileSidebar()
    startNewDefaultSession()
  }, [closeMobileSidebar, startNewDefaultSession])

  const startNewExplicitGlobalSessionFromSidebar = useCallback(() => {
    closeMobileSidebar()
    startNewExplicitGlobalSession()
  }, [closeMobileSidebar, startNewExplicitGlobalSession])

  const startNewProjectChatFromSidebar = useCallback((project: ProjectInfo) => {
    closeMobileSidebar()
    void startNewProjectChatWithInspectorReset(project)
  }, [closeMobileSidebar, startNewProjectChatWithInspectorReset])

  const openGlobalSkillsFromSidebar = useCallback(() => {
    closeMobileSidebar()
    openGlobalSkills()
  }, [closeMobileSidebar, openGlobalSkills])

  const openMcpFromSidebar = useCallback(() => {
    closeMobileSidebar()
    openMcp()
  }, [closeMobileSidebar, openMcp])

  const openAgentsFromSidebar = useCallback(() => {
    closeMobileSidebar()
    openAgents()
  }, [closeMobileSidebar, openAgents])

  const openScheduledTasksFromSidebar = useCallback(() => {
    closeMobileSidebar()
    openScheduledTasks()
  }, [closeMobileSidebar, openScheduledTasks])

  const openProjectSkillsFromSidebar = useCallback((project: ProjectInfo) => {
    closeMobileSidebar()
    openProjectSkills(project)
  }, [closeMobileSidebar, openProjectSkills])

  return {
    closeMobileSidebar,
    mobileSidebarDrawerRef,
    loadSessionFromSidebar,
    startNewDefaultSessionFromSidebar,
    startNewExplicitGlobalSessionFromSidebar,
    startNewProjectChatFromSidebar,
    openGlobalSkillsFromSidebar,
    openMcpFromSidebar,
    openAgentsFromSidebar,
    openScheduledTasksFromSidebar,
    openProjectSkillsFromSidebar,
  }
}
