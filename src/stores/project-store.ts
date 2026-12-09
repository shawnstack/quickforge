import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { ProjectInfo } from '@/lib/types'
import { loadExpandedProjectIds, saveExpandedProjectIds } from '@/lib/project-expanded-ids'

/** bot 的专属目录也是注册项目，但对用户不可见——它只服务于那个 bot 的文件工具。 */
function visibleProjects(projects: ProjectInfo[]): ProjectInfo[] {
  return projects.filter((project) => project.kind !== 'bot')
}

interface ProjectStore {  activeProject: ProjectInfo | undefined
  projects: ProjectInfo[]
  defaultWorkspace: ProjectInfo | undefined
  expandedProjectIds: Set<string>
  selectingProject: boolean
  projectPickerOpen: boolean

  setActiveProject: Dispatch<SetStateAction<ProjectInfo | undefined>>
  setProjects: Dispatch<SetStateAction<ProjectInfo[]>>
  setDefaultWorkspace: Dispatch<SetStateAction<ProjectInfo | undefined>>
  setExpandedProjectIds: Dispatch<SetStateAction<Set<string>>>
  setSelectingProject: Dispatch<SetStateAction<boolean>>
  setProjectPickerOpen: Dispatch<SetStateAction<boolean>>
}

export const useProjectStore = create<ProjectStore>((set, get) => ({
  activeProject: undefined,
  projects: [],
  defaultWorkspace: undefined,
  expandedProjectIds: loadExpandedProjectIds(),
  selectingProject: false,
  projectPickerOpen: false,

  setActiveProject: (value) =>
    set((s) => ({ activeProject: typeof value === 'function' ? value(s.activeProject) : value })),
  // bot 目录也是注册过的项目（文件工具要靠它），但它不该出现在项目切换器里。
  // 在这里一次过滤掉：useProject 里有 6 处 setProjects 调用点，分散过滤必然会漏。
  setProjects: (value) =>
    set((s) => ({
      projects: visibleProjects(typeof value === 'function' ? value(s.projects) : value),
    })),
  setDefaultWorkspace: (value) =>
    set((s) => ({ defaultWorkspace: typeof value === 'function' ? value(s.defaultWorkspace) : value })),
  setExpandedProjectIds: (value) => {
    const next = typeof value === 'function' ? value(get().expandedProjectIds) : value
    set({ expandedProjectIds: next })
    saveExpandedProjectIds(next)
  },
  setSelectingProject: (value) =>
    set((s) => ({ selectingProject: typeof value === 'function' ? value(s.selectingProject) : value })),
  setProjectPickerOpen: (value) =>
    set((s) => ({ projectPickerOpen: typeof value === 'function' ? value(s.projectPickerOpen) : value })),
}))
