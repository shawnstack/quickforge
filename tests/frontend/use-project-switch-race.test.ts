import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectInfo } from '../../src/lib/types'

const harness = vi.hoisted(() => {
  const state = {
    activeProject: undefined as ProjectInfo | undefined,
    projects: [] as ProjectInfo[],
    defaultWorkspace: undefined as unknown,
    expandedProjectIds: new Set<string>(),
    selectingProject: false,
    projectPickerOpen: false,
  }
  type Functional<T> = T | ((current: T) => T)
  const resolve = <T,>(value: Functional<T>, current: T): T => (
    typeof value === 'function' ? (value as (current: T) => T)(current) : value
  )
  const setters = {
    setActiveProject: (value: Functional<ProjectInfo | undefined>) => {
      state.activeProject = resolve(value, state.activeProject)
    },
    setProjects: (value: Functional<ProjectInfo[]>) => {
      state.projects = resolve(value, state.projects)
    },
    setDefaultWorkspace: (value: Functional<unknown>) => {
      state.defaultWorkspace = resolve(value, state.defaultWorkspace)
    },
    setExpandedProjectIds: (value: Functional<Set<string>>) => {
      state.expandedProjectIds = resolve(value, state.expandedProjectIds)
    },
    setSelectingProject: (value: Functional<boolean>) => {
      state.selectingProject = resolve(value, state.selectingProject)
    },
    setProjectPickerOpen: (value: Functional<boolean>) => {
      state.projectPickerOpen = resolve(value, state.projectPickerOpen)
    },
  }
  return { state, setters, reset: () => {
    state.activeProject = undefined
    state.projects = []
    state.defaultWorkspace = undefined
    state.expandedProjectIds = new Set<string>()
    state.selectingProject = false
    state.projectPickerOpen = false
  } }
})

vi.mock('../../src/stores/project-store', () => ({
  useProjectStore: (selector: (value: unknown) => unknown) => selector({ ...harness.state, ...harness.setters }),
}))

vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => ({ current: initial }),
}))

import { useProject } from '../../src/hooks/useProject'

function project(id: string): ProjectInfo {
  return { id, name: id, path: `D:/work/${id}`, lastOpenedAt: '2026-01-01T00:00:00Z' }
}

function response(payload: unknown) {
  return { ok: true, json: async () => payload }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  harness.reset()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

describe('useProject switch ordering', () => {
  it('keeps the last clicked project when the earlier switch response arrives late', async () => {
    const earlier = deferred<unknown>()
    const later = deferred<unknown>()
    let call = 0
    fetchMock.mockImplementation(() => {
      call += 1
      return call === 1 ? earlier.promise : later.promise
    })

    const api = useProject()
    const firstSwitch = api.switchActiveProject('alpha')
    const secondSwitch = api.switchActiveProject('beta')
    expect(call).toBe(2)

    later.resolve(response({ project: project('beta'), projects: [project('beta')] }))
    await flush()
    earlier.resolve(response({ project: project('alpha'), projects: [project('alpha')] }))
    await flush()
    const [firstProject, secondProject] = await Promise.all([firstSwitch, secondSwitch])

    expect(harness.state.activeProject?.id).toBe('beta')
    expect(harness.state.projects.map((entry) => entry.id)).toEqual(['beta'])
    expect(harness.state.expandedProjectIds).toEqual(new Set(['beta']))
    expect(firstProject.id).toBe('alpha')
    expect(secondProject.id).toBe('beta')
  })

  it('returns the added project from handleSelectProjectPath and ignores stale late responses', async () => {
    const earlier = deferred<unknown>()
    const later = deferred<unknown>()
    let call = 0
    fetchMock.mockImplementation(() => {
      call += 1
      return call === 1 ? earlier.promise : later.promise
    })

    const api = useProject()
    const selectAlpha = api.handleSelectProjectPath('D:/work/alpha')
    const switchBeta = api.switchActiveProject('beta')
    expect(harness.state.selectingProject).toBe(true)

    later.resolve(response({ project: project('beta'), projects: [project('beta')] }))
    await flush()
    earlier.resolve(response({ project: project('alpha'), projects: [project('alpha'), project('beta')] }))
    await flush()

    const [alphaResult, betaResult] = await Promise.all([selectAlpha, switchBeta])
    expect(alphaResult).toBeUndefined()
    expect(betaResult.id).toBe('beta')
    expect(harness.state.activeProject?.id).toBe('beta')
    expect(harness.state.selectingProject).toBe(false)
  })

  it('prevents an earlier loadProject response from overwriting a newly added project', async () => {
    const loadOld = deferred<unknown>()
    const selectNew = deferred<unknown>()
    let call = 0
    fetchMock.mockImplementation(() => {
      call += 1
      return call === 1 ? loadOld.promise : selectNew.promise
    })

    const api = useProject()
    const loading = api.loadProject(true)
    const adding = api.handleSelectProjectPath('D:/work/fresh')

    selectNew.resolve(response({ project: project('fresh'), projects: [project('fresh')] }))
    const added = await adding
    expect(added?.id).toBe('fresh')
    expect(harness.state.activeProject?.id).toBe('fresh')

    loadOld.resolve(response({ project: project('stale'), projects: [project('stale')] }))
    await loading
    expect(harness.state.activeProject?.id).toBe('fresh')
    expect(harness.state.projects.map((entry) => entry.id)).toEqual(['fresh'])
  })
})
