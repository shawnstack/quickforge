import { create } from 'zustand'
import {
  loadSidebarSectionOrder,
  reorderSidebarSections,
  saveSidebarSectionOrder,
  type SidebarSectionId,
  type SidebarSectionOrder,
} from '@/lib/sidebar-section-order'
import {
  loadSidebarSessionSortMode,
  loadSidebarSessionViewMode,
  saveSidebarSessionSortMode,
  saveSidebarSessionViewMode,
} from '@/lib/sidebar-session-sort-mode'
import type { SidebarSessionSortMode, SidebarSessionViewMode } from '@/lib/types'

interface SidebarOrderingStore {
  sidebarSectionOrder: SidebarSectionOrder
  sidebarSessionViewMode: SidebarSessionViewMode
  sidebarSessionSortMode: SidebarSessionSortMode
  handleSidebarSectionReorder: (activeId: SidebarSectionId, overId: SidebarSectionId) => void
  setSidebarSessionViewMode: (mode: SidebarSessionViewMode) => void
  setSidebarSessionSortMode: (mode: SidebarSessionSortMode) => void
}

export const useSidebarOrderingStore = create<SidebarOrderingStore>((set) => ({
  sidebarSectionOrder: loadSidebarSectionOrder(),
  sidebarSessionViewMode: loadSidebarSessionViewMode(),
  sidebarSessionSortMode: loadSidebarSessionSortMode(),

  handleSidebarSectionReorder: (activeId: SidebarSectionId, overId: SidebarSectionId) => {
    const next = reorderSidebarSections(useSidebarOrderingStore.getState().sidebarSectionOrder, activeId, overId)
    set({ sidebarSectionOrder: next })
    saveSidebarSectionOrder(next)
  },

  setSidebarSessionViewMode: (mode: SidebarSessionViewMode) => {
    set({ sidebarSessionViewMode: mode })
    saveSidebarSessionViewMode(mode)
  },

  setSidebarSessionSortMode: (mode: SidebarSessionSortMode) => {
    set({ sidebarSessionSortMode: mode })
    saveSidebarSessionSortMode(mode)
  },
}))
