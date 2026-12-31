import { readFileSync } from 'node:fs'
import { readAppSource } from './helpers/app-source'
import { describe, expect, it } from 'vitest'
import { isBotProject } from '../../src/lib/bot-project'
import type { ProjectInfo } from '../../src/lib/types'

const appSource = readAppSource()
const botWorkspaceSource = readFileSync(new URL('../../src/hooks/useBotWorkspace.ts', import.meta.url), 'utf8')
const newChatStateSource = readFileSync(new URL('../../src/hooks/useNewChatEmptyState.ts', import.meta.url), 'utf8')
const useProjectSource = readFileSync(new URL('../../src/hooks/useProject.ts', import.meta.url), 'utf8')
const recoverySource = readFileSync(new URL('../../src/lib/deleted-project-recovery.ts', import.meta.url), 'utf8')
const bootstrapSource = readFileSync(new URL('../../src/hooks/useAppBootstrap.ts', import.meta.url), 'utf8')

function project(id: string, patch: Partial<ProjectInfo> = {}): ProjectInfo {
  return { id, name: id, path: `/tmp/${id}`, lastOpenedAt: '', ...patch }
}

describe('isBotProject', () => {
  it('只认 kind === "bot"', () => {
    expect(isBotProject(project('bot-1', { kind: 'bot' }))).toBe(true)
    expect(isBotProject(project('real-1'))).toBe(false)
    expect(isBotProject(undefined)).toBe(false)
  })
})

describe('新建对话不落到 bot 目录', () => {
  it('startNewDefaultSession 跳过 bot 的 activeProject', () => {
    expect(newChatStateSource).toContain('if (activeProject && !isBotProject(activeProject))')
  })

  it('空态的「自动进项目会话」同样跳过 bot', () => {
    expect(newChatStateSource).toContain("!activeProject || isBotProject(activeProject) || chatScope !== 'global'")
  })

  it('useProject 写入「当前项目」的唯一出口拒绝 bot', () => {
    expect(useProjectSource).toContain('const applyActiveProject = useCallback(')
    expect(useProjectSource).toContain('isBotProject(project) ? current : project')
    expect(useProjectSource).not.toContain('setActiveProject(payload.project)')
  })
})

describe('bot 语境不展示项目与分支', () => {
  it('顶栏项目与分支由 headerProject / headerGit 收敛', () => {
    expect(appSource).toContain('const headerProject = botMode || isBotProject(agentManager.currentToolProject)')
    expect(appSource).toContain('const headerGitRepository = !botMode && Boolean(titleGitStatus?.isGitRepository)')
    expect(appSource).toContain('projectName={headerProject?.name}')
    expect(appSource).toContain('projectId={headerProject?.id}')
    expect(appSource).toContain('gitBranch={headerGitBranch}')
  })

  it('空态项目胶囊在 bot 模式、以及 bot 项目下都不渲染', () => {
    expect(appSource).toContain('{showNewChatEmptyState && !botMode ? (')
    expect(appSource).toContain("const emptyStateProject = agentManager.chatScope === 'project' && !botMode && !isBotProject(agentManager.currentToolProject)")
  })

  it('侧栏同屏常驻加载 bots 并在主机热切换时用代次守卫隔离旧响应', () => {
    expect(botWorkspaceSource).not.toContain('if (!botMode) return')
    expect(botWorkspaceSource).toContain('const activeLanHost = useActiveLanHost()')
    expect(botWorkspaceSource).toContain('const refreshBots = useCallback(async (): Promise<BotSummary[]> => {')
    expect(botWorkspaceSource).toContain('if (hostChanged) {')
  })
})

describe('从 Bot 会话切回普通会话或新对话时不丢上下文', () => {
  it('不再通过退出 botMode 反向补偿强跳新对话空态', () => {
    expect(botWorkspaceSource).not.toContain('previousBotModeRef')
    expect(botWorkspaceSource).not.toContain('toggleBotMode')
  })

  it('新建对话与切换普通会话主动同步退出 botMode', () => {
    const controllerSource = readFileSync(new URL('../../src/components/app/useAppSessionController.ts', import.meta.url), 'utf8')
    expect(newChatStateSource).toContain('if (uiState.botMode) uiState.setBotMode(false)')
    expect(controllerSource).toContain('syncSidebarModeToSession(sessionId, botsRef.current, useUIStore)')
  })
})

describe('删除 bot 不把它的实时对话留在主区', () => {
  const deleteHandler = botWorkspaceSource.slice(
    botWorkspaceSource.indexOf('const handleDeleteBot = useCallback('),
    botWorkspaceSource.indexOf('const handleWakeBot = useCallback('),
  )

  it('删除成功后，主区正停在被删 bot 的会话时落到新对话空态', () => {
    expect(deleteHandler).toContain('await deleteBotRequest(botId)')
    expect(deleteHandler).toContain('if (deleted?.sessionId && deleted.sessionId === currentSessionId)')
    expect(deleteHandler).toContain('startNewDefaultSession()')
  })

  it('离开动作在删除成功路径内，不在 catch 里', () => {
    const catchAt = deleteHandler.indexOf('} catch (error) {')
    const leaveAt = deleteHandler.indexOf('startNewDefaultSession()')
    expect(catchAt).toBeGreaterThan(-1)
    expect(leaveAt).toBeGreaterThan(-1)
    expect(leaveAt).toBeLessThan(catchAt)
  })

  it('handleDeleteBot 的依赖数组带上 bots / currentSessionId / openBotSession / setBotMode / startNewDefaultSession', () => {
    expect(deleteHandler).toContain('}, [bots, currentSessionId, openBotSession, setBotMode, startNewDefaultSession])')
  })
})

describe('「项目被删除」恢复不认 bot 目录', () => {
  it('App 把整个 currentToolProject 交给恢复判据（而不是只传 id）', () => {
    expect(appSource).toContain('currentToolProject: agentManager.currentToolProject,')
  })

  it('恢复判据本身先排除 bot 项目', () => {
    expect(recoverySource).toContain('if (isBotProject(currentToolProject)) return { type: \'none\' }')
  })
})

describe('刷新后恢复 bot 会话时把模式拨回 BOT', () => {
  it('启动恢复成功且会话项目是 bot 时 setBotMode(true)', () => {
    expect(bootstrapSource).toContain('if (isBotProject(useAgentSessionStore.getState().currentToolProject)) {')
    expect(bootstrapSource).toContain('useUIStore.getState().setBotMode(true)')
  })

  it('拨回动作只挂在启动的恢复成功分支，不挂到其他会话打开路径', () => {
    const restoredAt = bootstrapSource.indexOf('const restored = await restoreSession(sessionId)')
    const restoredBranchAt = bootstrapSource.indexOf('} else {', restoredAt)
    const setBotModeAt = bootstrapSource.indexOf('useUIStore.getState().setBotMode(true)', restoredBranchAt)
    expect(restoredAt).toBeGreaterThan(-1)
    expect(restoredBranchAt).toBeGreaterThan(restoredAt)
    expect(setBotModeAt).toBeGreaterThan(restoredBranchAt)
    expect(bootstrapSource.split('setBotMode(true)').length - 1).toBe(1)
  })
})
