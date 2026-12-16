// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectInfo } from '@/lib/types'
import { t } from '@/lib/i18n'
import type { PendingTerminalCommand } from '../../src/components/terminal/terminal-api'
import type { TerminalCapabilities, TerminalSession } from '../../src/components/terminal/terminal-types'

const apiMocks = vi.hoisted(() => ({
  getTerminalCapabilities: vi.fn(),
  listTerminalSessions: vi.fn(),
  createTerminalSession: vi.fn(),
  deleteTerminalSession: vi.fn(),
  sendTerminalInput: vi.fn(),
}))

vi.mock('../../src/components/terminal/terminal-api', () => apiMocks)

vi.mock('../../src/components/terminal/TerminalPane', () => ({
  TerminalPane: ({ session, active }: { session: TerminalSession; active: boolean }) => createElement('div', {
    'data-testid': 'terminal-pane',
    'data-session-id': session.id,
    'data-project-id': session.projectId ?? '',
    'data-active': String(active),
  }),
}))

import { TerminalDock } from '../../src/components/terminal/TerminalDock'
import { useTerminalPendingCommand } from '../../src/components/terminal/useTerminalPendingCommand'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, resolve, reject }
}

function makeProject(id: string): ProjectInfo {
  return {
    id,
    name: id,
    path: `/workspace/${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

function makeSession(id: string, projectId: string, name: string): TerminalSession {
  return {
    id,
    name,
    projectId,
    cwd: `/workspace/${projectId}`,
    shell: 'bash',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    exited: false,
  }
}

const enabledCapabilities: TerminalCapabilities = {
  enabled: true,
  localOnly: true,
  maxSessions: 8,
  shell: 'bash',
  reason: null,
}

async function flushMicrotasks() {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve()
  }
}

describe('TerminalDock project switch race guards', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    apiMocks.getTerminalCapabilities.mockReset().mockResolvedValue(enabledCapabilities)
    apiMocks.listTerminalSessions.mockReset()
    apiMocks.createTerminalSession.mockReset()
    apiMocks.deleteTerminalSession.mockReset().mockResolvedValue({ ok: true })
    apiMocks.sendTerminalInput.mockReset().mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
  })

  it('drops late createSession from proj-a after switching to proj-b and deletes the orphan session', async () => {
    const existingA = makeSession('sess-a-1', 'proj-a', 'Terminal 1')
    const createdA = makeSession('sess-a-2', 'proj-a', 'Terminal 2')
    const existingB = makeSession('sess-b-1', 'proj-b', 'Terminal B1')
    const pendingCreateA = deferred<TerminalSession>()

    apiMocks.listTerminalSessions.mockImplementation(async (projectId?: string) => {
      if (projectId === 'proj-a') return { sessions: [existingA] }
      if (projectId === 'proj-b') return { sessions: [existingB] }
      return { sessions: [] }
    })
    apiMocks.createTerminalSession.mockImplementation(() => pendingCreateA.promise)

    await act(async () => {
      root?.render(createElement(TerminalDock, { project: makeProject('proj-a'), onCollapse: vi.fn() }))
      await flushMicrotasks()
    })

    const createButton = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('terminalNew')}"]`)
    expect(createButton).not.toBeNull()

    await act(async () => {
      createButton?.click()
      await flushMicrotasks()
    })
    expect(apiMocks.createTerminalSession).toHaveBeenCalledTimes(1)

    await act(async () => {
      root?.render(createElement(TerminalDock, { project: makeProject('proj-b'), onCollapse: vi.fn() }))
      await flushMicrotasks()
    })

    await act(async () => {
      pendingCreateA.resolve(createdA)
      await flushMicrotasks()
    })

    const panes = [...container.querySelectorAll<HTMLElement>('[data-testid="terminal-pane"]')]
    const sessionIds = panes.map((pane) => pane.dataset.sessionId)
    const activeIds = panes.filter((pane) => pane.dataset.active === 'true').map((pane) => pane.dataset.sessionId)

    expect(sessionIds).toEqual([existingB.id])
    expect(activeIds).toEqual([existingB.id])
    expect(apiMocks.deleteTerminalSession).toHaveBeenCalledWith(createdA.id)
  })

  it('drops late refreshSessions from proj-a close-failure after switching to proj-b', async () => {
    const existingA = makeSession('sess-a-1', 'proj-a', 'Terminal 1')
    const existingB = makeSession('sess-b-1', 'proj-b', 'Terminal B1')
    const pendingRefreshA = deferred<{ sessions: TerminalSession[] }>()
    let projAListCount = 0

    apiMocks.listTerminalSessions.mockImplementation((projectId?: string) => {
      if (projectId === 'proj-a') {
        projAListCount += 1
        if (projAListCount === 1) return Promise.resolve({ sessions: [existingA] })
        return pendingRefreshA.promise
      }
      if (projectId === 'proj-b') return Promise.resolve({ sessions: [existingB] })
      return Promise.resolve({ sessions: [] })
    })
    apiMocks.deleteTerminalSession.mockRejectedValueOnce(new Error('delete failed'))

    await act(async () => {
      root?.render(createElement(TerminalDock, { project: makeProject('proj-a'), onCollapse: vi.fn() }))
      await flushMicrotasks()
    })

    const closeButton = container.querySelector<HTMLElement>(
      `[role="button"][aria-label="${t('terminalCloseSession', { name: existingA.name })}"]`,
    )
    expect(closeButton).not.toBeNull()

    await act(async () => {
      closeButton?.click()
      await flushMicrotasks()
    })
    expect(projAListCount).toBe(2)

    await act(async () => {
      root?.render(createElement(TerminalDock, { project: makeProject('proj-b'), onCollapse: vi.fn() }))
      await flushMicrotasks()
    })

    await act(async () => {
      pendingRefreshA.resolve({ sessions: [existingA] })
      await flushMicrotasks()
    })

    const panes = [...container.querySelectorAll<HTMLElement>('[data-testid="terminal-pane"]')]
    const sessionIds = panes.map((pane) => pane.dataset.sessionId)
    const activeIds = panes.filter((pane) => pane.dataset.active === 'true').map((pane) => pane.dataset.sessionId)

    expect(sessionIds).toEqual([existingB.id])
    expect(activeIds).toEqual([existingB.id])
  })

  it('drops late useTerminalPendingCommand createTerminalSession after projectId switches and deletes the orphan', async () => {
    const createdA = makeSession('sess-cmd-a', 'proj-a', 'Terminal 1')
    const pendingCreateA = deferred<TerminalSession>()
    apiMocks.createTerminalSession.mockImplementation(() => pendingCreateA.promise)

    const mountedRef = { current: true }
    const setSessions = vi.fn()
    const setActiveSessionId = vi.fn()
    const setError = vi.fn()
    const pendingCommand: PendingTerminalCommand = { id: 42, command: 'npm test', execute: true }

    function Harness({ projectId, command }: { projectId: string; command: PendingTerminalCommand | null }) {
      useTerminalPendingCommand({
        pendingCommand: command,
        projectId,
        capabilities: enabledCapabilities,
        sessions: [],
        activeSession: undefined,
        readySessionIds: new Set<string>(),
        loading: false,
        creating: false,
        mountedRef,
        setSessions,
        setActiveSessionId,
        setError,
      })
      return null
    }

    await act(async () => {
      root?.render(createElement(Harness, { projectId: 'proj-a', command: pendingCommand }))
      await flushMicrotasks()
    })
    expect(apiMocks.createTerminalSession).toHaveBeenCalledTimes(1)

    await act(async () => {
      root?.render(createElement(Harness, { projectId: 'proj-b', command: null }))
      await flushMicrotasks()
    })

    await act(async () => {
      pendingCreateA.resolve(createdA)
      await flushMicrotasks()
    })

    expect(setSessions).not.toHaveBeenCalled()
    expect(setActiveSessionId).not.toHaveBeenCalled()
    expect(apiMocks.deleteTerminalSession).toHaveBeenCalledWith(createdA.id)
  })
})
