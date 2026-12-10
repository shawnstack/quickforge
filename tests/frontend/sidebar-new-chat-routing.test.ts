import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const appSource = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
const newChatStateSource = readFileSync(new URL('../../src/hooks/useNewChatEmptyState.ts', import.meta.url), 'utf8')
const projectsSectionSource = readFileSync(new URL('../../src/components/sidebar/chat-sidebar/SidebarProjectsSection.tsx', import.meta.url), 'utf8')
const conversationsSectionSource = readFileSync(new URL('../../src/components/sidebar/chat-sidebar/SidebarConversationsSection.tsx', import.meta.url), 'utf8')
const headerNavSource = readFileSync(new URL('../../src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx', import.meta.url), 'utf8')
const mobileSidebarSource = readFileSync(new URL('../../src/hooks/useMobileSidebar.ts', import.meta.url), 'utf8')
const agentManagerSource = readFileSync(new URL('../../src/hooks/useAgentManager.ts', import.meta.url), 'utf8')

function callbackSource(name: string) {
  const source = newChatStateSource.match(new RegExp(`const ${name} = useCallback\\(\\(\\) => \\{([\\s\\S]*?)
  \\}, \\[`))?.[1]
  expect(source, `${name} callback`).toBeDefined()
  return source ?? ''
}

function mobileCallbackSource(name: string) {
  const source = mobileSidebarSource.match(new RegExp(`const ${name} = useCallback\\(\\(\\) => \\{([\\s\\S]*?)
  \\}, \\[`))?.[1]
  expect(source, `${name} callback`).toBeDefined()
  return source ?? ''
}

describe('sidebar new chat routing', () => {
  it('keeps the top new-chat entry on the active-project-aware default handler', () => {
    const defaultHandler = callbackSource('startNewDefaultSession')
    const startNewChatIndex = headerNavSource.indexOf("aria-label={t('startNewChat')}")
    const topEntry = headerNavSource.slice(
      startNewChatIndex - 240,
      startNewChatIndex + 120,
    )

    expect(defaultHandler).toContain('setEmptyStateProjectDismissed(false)')
    expect(defaultHandler).toContain('if (activeProject && !isBotProject(activeProject))')
    expect(defaultHandler).toContain('startNewProjectChatWithInspectorReset(activeProject)')
    expect(defaultHandler).toContain('runNewChatWithLauncher(startNewGlobalChat)')
    expect(topEntry).toContain('onClick={onStartNewDefaultChat}')
    expect(appSource).toContain('onStartNewDefaultChat={startNewDefaultSession}')
    expect(appSource).toContain('onStartNewDefaultChat={startNewDefaultSessionFromSidebar}')
  })

  it('routes the Tasks title action through the explicit global handler on desktop and mobile', () => {
    const tasksToggleIndex = conversationsSectionSource.indexOf('toggleConversationsCollapsed()')
    const tasksHeader = conversationsSectionSource.slice(
      tasksToggleIndex,
      conversationsSectionSource.indexOf("aria-label={t('newChat')}", tasksToggleIndex) + 80,
    )

    expect(tasksHeader).toMatch(/onClick=\{\(event\) => \{\s*event\.stopPropagation\(\)\s*onStartNewGlobalChat\(\)\s*\}\}/)
    expect(appSource).toContain('onStartNewGlobalChat={startNewExplicitGlobalSession}')
    expect(appSource).toContain('onStartNewGlobalChat={startNewExplicitGlobalSessionFromSidebar}')

    const mobileHandler = mobileCallbackSource('startNewExplicitGlobalSessionFromSidebar')
    expect(mobileHandler.indexOf('closeMobileSidebar()')).toBeLessThan(mobileHandler.indexOf('startNewExplicitGlobalSession()'))
  })

  it('prevents active-project auto-selection before starting an explicit global session', () => {
    const explicitGlobalHandler = callbackSource('startNewExplicitGlobalSession')

    expect(explicitGlobalHandler.indexOf('setEmptyStateProjectDismissed(true)')).toBeLessThan(
      explicitGlobalHandler.indexOf('runNewChatWithLauncher(startNewGlobalChat)'),
    )
    expect(newChatStateSource).toContain("if (!showNewChatEmptyState || emptyStateProjectDismissed || !activeProject || isBotProject(activeProject) || chatScope !== 'global') return")
    expect(newChatStateSource).toContain('if (!showNewChatEmptyState && wasNewChatEmptyStateRef.current)')
    expect(agentManagerSource).toContain("const project = scope === 'project' ? options.project : (options.project ?? defaultWorkspaceRef.current)")
  })

  it('keeps project-row new chat bound to the clicked project item', () => {
    expect(projectsSectionSource).toMatch(/onClick=\{\(event\) => \{\s*event\.stopPropagation\(\)\s*onStartNewProjectChat\(item\)\s*\}\}/)
    expect(appSource).toContain('onStartNewProjectChat={startNewProjectChatWithInspectorReset}')
    expect(appSource).toContain('onStartNewProjectChat={startNewProjectChatFromSidebar}')
  })

  it('does not derive the Tasks icon target from the active or current task project', () => {
    const explicitGlobalHandler = callbackSource('startNewExplicitGlobalSession')
    const tasksHeader = conversationsSectionSource.slice(
      conversationsSectionSource.indexOf('toggleConversationsCollapsed()'),
      conversationsSectionSource.indexOf("aria-label={t('newChat')}") + 80,
    )

    expect(explicitGlobalHandler).not.toContain('activeProject')
    expect(explicitGlobalHandler).not.toContain('currentToolProject')
    expect(explicitGlobalHandler).not.toContain('chatScope')
    expect(tasksHeader).not.toContain('activeProject')
    expect(tasksHeader).not.toContain('currentToolProject')
    expect(appSource).not.toContain('currentTaskProjectForNewChat')
    expect(appSource).not.toContain("@/lib/new-chat-project-target")
  })
})
