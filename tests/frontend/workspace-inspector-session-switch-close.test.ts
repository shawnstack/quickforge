import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
const uiStoreSource = readFileSync(new URL('../../src/stores/ui-store.ts', import.meta.url), 'utf8')

describe('workspace inspector open state persists per session without leaking across scopes', () => {
  it('derives the open flag from the scope that opened it', () => {
    expect(uiStoreSource).toMatch(/workspaceInspectorOpenScopeId: string \| null/)
    expect(source).toMatch(/const workspaceInspectorOpenScopeId = useUIStore\(\(s\) => s\.workspaceInspectorOpenScopeId\)/)
    expect(source).toMatch(/const workspaceInspectorOpen = workspaceInspectorOpenScopeId === workspaceInspectorRuntimeScopeId/)
    expect(source).not.toMatch(/const \[workspaceInspectorOpenScopeId, setWorkspaceInspectorOpenScopeId\] = useState/)
  })

  it('never opens the panel without binding it to the current scope', () => {
    expect(source).not.toMatch(/setWorkspaceInspectorOpen\(true\)/)
    expect(source).toMatch(/setWorkspaceInspectorOpenScopeId\(scope\.runtimeScopeId\)/)
    expect(source).toMatch(/setWorkspaceInspectorOpenScopeId\(open \? workspaceInspectorRuntimeScopeId : null\)/)
  })

  it('recomputes the open scope synchronously on session switches from persisted session state and hydrates from server', () => {
    expect(source).toMatch(/const \[workspaceInspectorObservedScopeId, setWorkspaceInspectorObservedScopeId\] = useState\(workspaceInspectorRuntimeScopeId\)/)
    expect(source).toContain('readPersistedInspectorOpen(workspaceInspectorProjectId, agentManager.currentSessionId)')
    expect(source).toContain('setWorkspaceInspectorOpenScopeId(persistedOpen ? workspaceInspectorRuntimeScopeId : null)')
    expect(source).toContain('sessionInspectorStateStore.hydrateSession(projectId, sessionId)')
    expect(source).toContain('sessionInspectorStateStore.flushSession(sessionId, true)')
  })
})
