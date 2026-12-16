import { useCallback, useRef, useState } from 'react'
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { clampProjectDragTransform, visibleProjectDragBoundary } from '@/lib/project-drag-boundary'
import type { SidebarSectionId } from '@/lib/sidebar-section-order'
import { sidebarSectionIdFromDndId } from './sidebar-utils'

type UseSidebarDragAndDropOptions = {
  sidebarScrollViewportRef: React.RefObject<HTMLDivElement | null>
  projectIds: string[]
  onReorderProjects: (orderedIds: string[]) => void
  onReorderSections: (activeId: SidebarSectionId, overId: SidebarSectionId) => void
  onProjectDragStart: () => void
  disabled?: boolean
}

/** 管理侧栏顶层区块与项目列表的拖拽排序状态、点击防误触守卫及视口边界夹取。 */
export function useSidebarDragAndDrop({
  sidebarScrollViewportRef,
  projectIds,
  onReorderProjects,
  onReorderSections,
  onProjectDragStart,
  disabled = false,
}: UseSidebarDragAndDropOptions) {
  const [isProjectDragging, setIsProjectDragging] = useState(false)
  const [draggingSectionId, setDraggingSectionId] = useState<SidebarSectionId>()
  const projectsDragBoundaryRef = useRef<HTMLDivElement | null>(null)
  const projectDragStartScrollTopRef = useRef(0)
  const suppressProjectRowClickRef = useRef(false)
  const suppressSectionHeaderClickRef = useRef(false)
  const sectionsDragBoundaryRef = useRef<HTMLDivElement | null>(null)
  const sectionDragStartScrollTopRef = useRef(0)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )
  const sectionSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const emptySensors = useSensors()

  const finishSectionDrag = useCallback(() => {
    suppressSectionHeaderClickRef.current = true
    setDraggingSectionId(undefined)
  }, [])

  const handleSectionDragStart = useCallback((event: { active: { id: string | number } }) => {
    suppressSectionHeaderClickRef.current = true
    sectionDragStartScrollTopRef.current = sidebarScrollViewportRef.current?.scrollTop ?? 0
    const activeSectionId = sidebarSectionIdFromDndId(event.active.id)
    if (activeSectionId) setDraggingSectionId(activeSectionId)
  }, [sidebarScrollViewportRef])

  const handleSectionDragEnd = useCallback((event: DragEndEvent) => {
    finishSectionDrag()
    const activeId = sidebarSectionIdFromDndId(event.active.id)
    const overId = event.over ? sidebarSectionIdFromDndId(event.over.id) : undefined
    if (activeId && overId) onReorderSections(activeId, overId)
  }, [finishSectionDrag, onReorderSections])

  const restrictProjectDragToViewport = useCallback<Modifier>(({ transform, draggingNodeRect }) => {
    const boundaryRect = projectsDragBoundaryRef.current?.getBoundingClientRect()
    const scrollViewportRect = sidebarScrollViewportRef.current?.getBoundingClientRect()
    const visibleBoundary = visibleProjectDragBoundary(boundaryRect, scrollViewportRect)
    const scrollViewport = sidebarScrollViewportRef.current
    return clampProjectDragTransform(
      transform,
      draggingNodeRect,
      visibleBoundary,
      (scrollViewport?.scrollTop ?? 0) - projectDragStartScrollTopRef.current,
    )
  }, [sidebarScrollViewportRef])

  const canAutoScrollProjectsViewport = useCallback((element: Element) => (
    element === sidebarScrollViewportRef.current
  ), [sidebarScrollViewportRef])

  const restrictSectionDragToViewport = useCallback<Modifier>(({ transform, draggingNodeRect }) => {
    const boundaryRect = sectionsDragBoundaryRef.current?.getBoundingClientRect()
    const scrollViewportRect = sidebarScrollViewportRef.current?.getBoundingClientRect()
    const visibleBoundary = visibleProjectDragBoundary(boundaryRect, scrollViewportRect)
    const scrollViewport = sidebarScrollViewportRef.current
    return clampProjectDragTransform(
      transform,
      draggingNodeRect,
      visibleBoundary,
      (scrollViewport?.scrollTop ?? 0) - sectionDragStartScrollTopRef.current,
    )
  }, [sidebarScrollViewportRef])

  const handleDragStart = useCallback(() => {
    suppressProjectRowClickRef.current = true
    projectDragStartScrollTopRef.current = sidebarScrollViewportRef.current?.scrollTop ?? 0
    setIsProjectDragging(true)
    onProjectDragStart()
  }, [onProjectDragStart, sidebarScrollViewportRef])

  const finishProjectDrag = useCallback(() => {
    suppressProjectRowClickRef.current = true
    setIsProjectDragging(false)
  }, [])

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    finishProjectDrag()
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = projectIds.indexOf(active.id as string)
    const newIndex = projectIds.indexOf(over.id as string)
    if (oldIndex === -1 || newIndex === -1) return
    const reordered = [...projectIds]
    reordered.splice(oldIndex, 1)
    reordered.splice(newIndex, 0, active.id as string)
    onReorderProjects(reordered)
  }, [finishProjectDrag, projectIds, onReorderProjects])

  return {
    sensors: disabled ? emptySensors : sensors,
    sectionSensors: disabled ? emptySensors : sectionSensors,
    isProjectDragging,
    draggingSectionId,
    isSectionDragging: draggingSectionId !== undefined,
    projectsDragBoundaryRef,
    sectionsDragBoundaryRef,
    suppressProjectRowClickRef,
    suppressSectionHeaderClickRef,
    finishSectionDrag,
    handleSectionDragStart,
    handleSectionDragEnd,
    restrictProjectDragToViewport,
    canAutoScrollProjectsViewport,
    restrictSectionDragToViewport,
    handleDragStart,
    finishProjectDrag,
    handleDragEnd,
  }
}
