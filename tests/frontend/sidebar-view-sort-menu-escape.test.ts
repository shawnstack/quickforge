// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ChatSidebar } from '../../src/components/sidebar/ChatSidebar'
import type { ProjectInfo } from '../../src/lib/types'

describe('ChatSidebar view/sort menu Escape', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const noop = () => {}
  const project: ProjectInfo = {
    id: 'p1',
    name: 'P1',
    path: '/tmp/p1',
    lastOpenedAt: '2026-01-01T00:00:00.000Z',
  }

  function mountSidebar() {
    act(() => {
      root.render(createElement(ChatSidebar, {
        projects: [project],
        expandedProjectIds: new Set<string>(),
        globalSessions: [],
        pinnedSessions: [],
        pinnedHasMore: false,
        pinnedLoading: false,
        sessionsForProject: () => [],
        projectTimelineSessions: [],
        projectTimelineHasMore: false,
        projectTimelineLoading: false,
        projectTimelineAppending: false,
        globalHasMore: false,
        globalAppending: false,
        onLoadMoreGlobal: () => Promise.resolve(false),
        onLoadMorePinned: noop,
        projectHasMore: () => false,
        projectLoading: () => false,
        projectAppending: () => false,
        projectLoaded: () => false,
        onLoadMoreProject: () => Promise.resolve(false),
        onLoadMoreProjectTimeline: () => Promise.resolve(false),
        sessionTaskStatus: () => 'idle',
        completedSessionIds: new Set<string>(),
        selectingProject: false,
        onToggleProjectExpanded: noop,
        onToggleAllProjectsExpanded: noop,
        onReorderProjects: noop,
        onStartNewProjectChat: noop,
        onOpenGlobalSkills: noop,
        onOpenMcp: noop,
        onOpenAgents: noop,
        onOpenScheduledTasks: noop,
        onOpenProjectSkills: noop,
        onDeleteProject: noop,
        onLoadSession: noop,
        onTogglePinSession: noop,
        onDeleteSession: noop,
        onStartNewDefaultChat: noop,
        onStartNewGlobalChat: noop,
        onOpenSettings: noop,
      }))
    })
  }

  it('closes the opened role="menu" on window Escape (aria-expanded back to false)', () => {
    mountSidebar()

    const trigger = document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
    expect(trigger).not.toBeNull()
    expect(trigger!.getAttribute('aria-expanded')).toBe('false')

    act(() => trigger!.click())
    expect(trigger!.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[role="menu"]')).not.toBeNull()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })

    expect(trigger!.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })
})
