import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
const uiStoreSource = readFileSync(new URL('../../src/stores/ui-store.ts', import.meta.url), 'utf8')

describe('workspace inspector closes when the session changes', () => {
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

  it('does not reset the panel through a setState-in-effect side channel', () => {
    expect(source).not.toMatch(/useEffect\(\(\) => \{\s*setWorkspaceInspectorOpenScopeId/)
  })

  it('clears the opener record when the runtime scope changes, so returning to a session never reopens the panel', () => {
    expect(source).toMatch(/const \[workspaceInspectorObservedScopeId, setWorkspaceInspectorObservedScopeId\] = useState\(workspaceInspectorRuntimeScopeId\)/)
    expect(source).toMatch(
      /if \(workspaceInspectorObservedScopeId !== workspaceInspectorRuntimeScopeId\) \{\s*setWorkspaceInspectorObservedScopeId\(workspaceInspectorRuntimeScopeId\)\s*setWorkspaceInspectorOpenScopeId\(null\)\s*\}/,
    )
  })
})
