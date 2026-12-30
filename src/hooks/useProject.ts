import { useCallback, useRef } from 'react'
import type { ProjectInfo } from '@/lib/types'
import { logger } from '@/lib/logger'
import { invalidateApiCache, readApiCache, writeApiCache } from '@/lib/api-cache'
import { isBotProject } from '@/lib/bot-project'
import { loadExpandedProjectIds, pruneExpandedProjectIds } from '@/lib/project-expanded-ids'
import { useProjectStore } from '@/stores/project-store'

export const PROJECT_LIST_CACHE_KEY = '/api/project'
const PROJECT_LIST_CACHE_TTL_MS = 15 * 1000

type ProjectListPayload = {
  project?: ProjectInfo
  projects?: ProjectInfo[]
  workspaceRoot?: string
  defaultWorkspaceRoot?: string
}

/** 项目域兼容层：activeProject / projects / defaultWorkspace / expandedProjectIds /
 *  selectingProject / projectPickerOpen 已迁入 useProjectStore（zustand，含
 *  expandedProjectIds 的 localStorage 持久化，见 store 注释）。
 *
 *  返回结构与签名和旧实现完全一致（含 useState 风格的 setter 签名），唯一
 *  调用方 App.tsx 接线不变；store 的 action 引用恒定（等价于旧 useCallback
 *  固定依赖），下游依赖数组的稳定性不受影响。
 *
 *  fetch / api-cache 读写与 switch/path/create/reorder 等 POST 副作用编排
 *  刻意保留在本 hook 而非迁为 store action（行为等价、改动最小）：store 只
 *  承载状态与 setter，不引入网络层依赖。
 */
export function useProject() {
  const activeProject = useProjectStore((s) => s.activeProject)
  const projects = useProjectStore((s) => s.projects)
  const defaultWorkspace = useProjectStore((s) => s.defaultWorkspace)
  const expandedProjectIds = useProjectStore((s) => s.expandedProjectIds)
  const selectingProject = useProjectStore((s) => s.selectingProject)
  const projectPickerOpen = useProjectStore((s) => s.projectPickerOpen)

  const setActiveProject = useProjectStore((s) => s.setActiveProject)
  const setProjects = useProjectStore((s) => s.setProjects)
  const setDefaultWorkspace = useProjectStore((s) => s.setDefaultWorkspace)
  const setExpandedProjectIds = useProjectStore((s) => s.setExpandedProjectIds)
  const setSelectingProject = useProjectStore((s) => s.setSelectingProject)
  const setProjectPickerOpen = useProjectStore((s) => s.setProjectPickerOpen)

  const switchRequestRef = useRef(0)
  const loadRequestRef = useRef(0)
  const selectingCountRef = useRef(0)

  const applyActiveProject = useCallback(
    (project: ProjectInfo | undefined) => {
      setActiveProject((current) => (isBotProject(project) ? current : project))
    },
    [setActiveProject],
  )

  const applyProjectListPayload = useCallback(
    (payload: ProjectListPayload, options?: { reloadExpanded?: boolean }) => {
      const nextProjects = Array.isArray(payload.projects) ? payload.projects : []
      applyActiveProject(payload.project)
      setProjects(nextProjects)
      setDefaultWorkspace(
        typeof payload.defaultWorkspaceRoot === 'string' && payload.defaultWorkspaceRoot
          ? { id: 'default', name: 'workspace', path: payload.defaultWorkspaceRoot, lastOpenedAt: '' }
          : undefined,
      )
      const validIds = nextProjects.map((project: ProjectInfo) => project.id)
      if (options?.reloadExpanded) {
        setExpandedProjectIds(pruneExpandedProjectIds(loadExpandedProjectIds(), validIds))
      } else {
        setExpandedProjectIds((current) => pruneExpandedProjectIds(current, validIds))
      }
    },
    [applyActiveProject, setDefaultWorkspace, setExpandedProjectIds, setProjects],
  )

  const loadProject = useCallback(
    async (forceRefresh = false, options?: { reloadExpanded?: boolean }) => {
      const requestId = ++loadRequestRef.current
      try {
        if (!forceRefresh) {
          const cached = readApiCache<ProjectListPayload>(PROJECT_LIST_CACHE_KEY, PROJECT_LIST_CACHE_TTL_MS)
          if (cached) {
            if (requestId === loadRequestRef.current) {
              applyProjectListPayload(cached, options)
            }
            return
          }
        }
        const response = await fetch('/api/project')
        if (!response.ok || requestId !== loadRequestRef.current) return
        const payload = (await response.json()) as ProjectListPayload
        if (requestId !== loadRequestRef.current) return
        writeApiCache(PROJECT_LIST_CACHE_KEY, payload)
        applyProjectListPayload(payload, options)
      } catch (error) {
        logger.error('Failed to load project:', error)
      }
    },
    [applyProjectListPayload],
  )

  const switchActiveProject = useCallback(
    async (projectId: string) => {
      switchRequestRef.current += 1
      loadRequestRef.current += 1
      const requestId = switchRequestRef.current
      const response = await fetch('/api/project/active', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: projectId }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error || `Project switch failed with HTTP ${response.status}`)

      const project = payload.project as ProjectInfo

      if (requestId !== switchRequestRef.current) return project
      applyActiveProject(project)
      setProjects(Array.isArray(payload.projects) ? payload.projects : [])
      setExpandedProjectIds(new Set([projectId]))
      invalidateApiCache(PROJECT_LIST_CACHE_KEY)
      return project
    },
    [applyActiveProject, setExpandedProjectIds, setProjects],
  )

  const handleSelectProjectPath = useCallback(
    async (projectPath: string): Promise<ProjectInfo | undefined> => {
      switchRequestRef.current += 1
      loadRequestRef.current += 1
      const requestId = switchRequestRef.current
      selectingCountRef.current += 1
      setSelectingProject(true)
      try {
        const response = await fetch('/api/project/path', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: projectPath }),
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) throw new Error(payload?.error || `Project selection failed with HTTP ${response.status}`)
        if (requestId !== switchRequestRef.current) return undefined
        if (payload?.project) {
          applyActiveProject(payload.project)
          setProjects(Array.isArray(payload.projects) ? payload.projects : [])
          invalidateApiCache(PROJECT_LIST_CACHE_KEY)
          setExpandedProjectIds((current) =>
            pruneExpandedProjectIds(
              current,
              (Array.isArray(payload.projects) ? payload.projects : []).map((project: ProjectInfo) => project.id),
            ),
          )
        }
        return payload?.project as ProjectInfo | undefined
      } catch (error) {
        logger.error('Failed to select project:', error)
        throw error
      } finally {
        selectingCountRef.current = Math.max(0, selectingCountRef.current - 1)
        if (selectingCountRef.current === 0) setSelectingProject(false)
      }
    },
    [applyActiveProject, setExpandedProjectIds, setProjects, setSelectingProject],
  )

  const selectProjectDirectory = useCallback(() => {
    setProjectPickerOpen(true)
  }, [setProjectPickerOpen])

  const createProjectInWorkspace = useCallback(
    async (name: string): Promise<ProjectInfo | undefined> => {
      switchRequestRef.current += 1
      loadRequestRef.current += 1
      const requestId = switchRequestRef.current
      selectingCountRef.current += 1
      setSelectingProject(true)
      try {
        const response = await fetch('/api/project/create', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name }),
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) {
          const error = new Error(payload?.error || `Project creation failed with HTTP ${response.status}`) as Error & {
            code?: string
          }
          if (typeof payload?.code === 'string') error.code = payload.code
          throw error
        }
        if (requestId !== switchRequestRef.current) return undefined
        if (payload?.project) {
          applyActiveProject(payload.project)
          setProjects(Array.isArray(payload.projects) ? payload.projects : [])
          invalidateApiCache(PROJECT_LIST_CACHE_KEY)
          setExpandedProjectIds((current) =>
            pruneExpandedProjectIds(
              current,
              (Array.isArray(payload.projects) ? payload.projects : []).map((project: ProjectInfo) => project.id),
            ),
          )
        }
        return payload?.project as ProjectInfo | undefined
      } finally {
        selectingCountRef.current = Math.max(0, selectingCountRef.current - 1)
        if (selectingCountRef.current === 0) setSelectingProject(false)
      }
    },
    [applyActiveProject, setExpandedProjectIds, setProjects, setSelectingProject],
  )

  const toggleProjectExpanded = useCallback(
    (projectId: string) => {
      setExpandedProjectIds((current) => {
        const next = new Set(current)
        if (next.has(projectId)) next.delete(projectId)
        else next.add(projectId)
        return next
      })
    },
    [setExpandedProjectIds],
  )

  const toggleAllProjectsExpanded = useCallback(() => {
    setExpandedProjectIds((current) => {
      if (current.size === projects.length && projects.length > 0) {
        return new Set()
      }
      return new Set(projects.map((p) => p.id))
    })
  }, [projects, setExpandedProjectIds])

  const reorderProjects = useCallback(
    async (orderedIds: string[]) => {
      setProjects((current) => {
        const idToProject = new Map(current.map((p) => [p.id, p]))
        const reordered: ProjectInfo[] = []
        for (const id of orderedIds) {
          const p = idToProject.get(id)
          if (p) {
            reordered.push(p)
            idToProject.delete(id)
          }
        }
        return reordered
      })

      try {
        const response = await fetch('/api/project/reorder', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ orderedIds }),
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) throw new Error(payload?.error || `Reorder failed with HTTP ${response.status}`)
        if (Array.isArray(payload?.projects)) setProjects(payload.projects)
        invalidateApiCache(PROJECT_LIST_CACHE_KEY)
      } catch (error) {
        logger.error('Failed to reorder projects:', error)
      }
    },
    [setProjects],
  )

  return {
    activeProject,
    projects,
    defaultWorkspace,
    expandedProjectIds,
    selectingProject,
    projectPickerOpen,
    loadProject,
    switchActiveProject,
    handleSelectProjectPath,
    selectProjectDirectory,
    createProjectInWorkspace,
    setProjectPickerOpen,
    toggleProjectExpanded,
    toggleAllProjectsExpanded,
    reorderProjects,
    setActiveProject,
    setProjects,
    setExpandedProjectIds,
  }
}
