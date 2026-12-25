import { afterEach, describe, expect, it, vi } from 'vitest'
import { sshConnectionManager } from '../../server/ssh/connection-manager.mjs'
import { discoverRemoteProjectInstructions } from '../../server/ssh/project-helpers.mjs'
import { reconcileSessionRuntimeConfig } from '../../server/session-lifecycle/runtime-init.mjs'
import * as projectConfigModule from '../../server/project-config.mjs'

describe('SSH remote project instructions on-demand sync', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps offline reads non-blocking while auto-connecting and syncing remote AGENTS.md at turn boundary and after reconnect', async () => {
    let connected = false
    let connectedAt = null
    let instructionText = 'Always run remote checks.'
    const discoverSpy = vi.fn(async () => ({
      instructions: [{ source: 'AGENTS.md', content: instructionText }],
    }))
    const ensureConnectedSpy = vi.spyOn(sshConnectionManager, 'ensureConnected').mockImplementation(async () => {
      connected = true
      connectedAt = 1000
      return {}
    })
    vi.spyOn(sshConnectionManager, 'getStatus').mockImplementation(() => ({
      status: connected ? 'ready' : 'disconnected',
      connectedAt,
    }))
    vi.spyOn(projectConfigModule, 'readProjectConfig').mockResolvedValue({ projects: [], globalSkills: [] })

    const remoteContext = {
      project: { id: 'proj-ssh-inst', name: 'remote-app', path: '/srv/app', remote: { type: 'ssh', hostId: 'host-inst', remotePath: '/srv/app' } },
      workspaceRoot: '/srv/app',
      isRemote: true,
      pathStyle: 'posix',
      remote: { type: 'ssh', hostId: 'host-inst', hostName: 'prod-inst', host: '10.0.0.8', port: 22, username: 'dev', remotePath: '/srv/app' },
      backend: { isRemote: true, discoverWorkspace: discoverSpy },
    }

    expect(await discoverRemoteProjectInstructions(remoteContext)).toEqual([])
    expect(ensureConnectedSpy).not.toHaveBeenCalled()

    const session = {
      projectId: 'proj-ssh-inst',
      projectContext: remoteContext,
      worktree: null,
      agentProfile: null,
      source: null,
      managedSystemPrompt: true,
      remoteInstructionsKey: null,
      memoryEnabled: false,
      memoryRevision: null,
      workingMemoryEnabled: false,
      workingMemoryRevision: null,
      experiencesRevision: null,
      pluginsRevision: 0,
      nextIntentsRevision: 0,
      globalSkillNames: [],
      projectSkillNames: [],
      agent: { state: { systemPrompt: 'initial prompt without remote instructions' } },
    }

    await reconcileSessionRuntimeConfig(session)
    expect(ensureConnectedSpy).toHaveBeenCalledWith('host-inst')
    expect(discoverSpy).toHaveBeenCalledTimes(1)
    expect(session.agent.state.systemPrompt).toContain('Always run remote checks.')
    expect(session.remoteInstructionsKey).toBe('host-inst:/srv/app:1000')

    await reconcileSessionRuntimeConfig(session)
    expect(discoverSpy).toHaveBeenCalledTimes(1)

    connectedAt = 2000
    instructionText = 'Updated remote instructions after reconnect.'
    await reconcileSessionRuntimeConfig(session)
    expect(discoverSpy).toHaveBeenCalledTimes(2)
    expect(session.agent.state.systemPrompt).toContain('Updated remote instructions after reconnect.')
    expect(session.remoteInstructionsKey).toBe('host-inst:/srv/app:2000')
  })
})
