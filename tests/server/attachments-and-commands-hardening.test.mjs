import { Readable } from 'node:stream'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createTextAttachment } from '../../server/text-attachments.mjs'
import { estimateContextUsage } from '../../server/context-usage.mjs'
import { approximateMessagesChars } from '../../server/conversation-compaction.mjs'
import { formatCommandList, formatHelpText } from '../../server/custom-commands.mjs'
import { agentSessions } from '../../server/agent-session-store.mjs'
import { followUpAgent, steerAgent } from '../../server/agent-run-orchestration.mjs'

describe('attachments and commands hardening (server)', () => {
  it('counts disk-backed text attachments in context token usage', async () => {
    const body = 'alpha beta gamma '.repeat(400)
    const att = await createTextAttachment({ sessionId: 'ctx-usage-sess', text: body, fileName: 'log.txt' })
    try {
      const usage = estimateContextUsage({
        model: { contextWindow: 128000 },
        systemPrompt: '',
        tools: [],
        messages: [
          {
            role: 'user-with-attachments',
            content: 'check this',
            attachments: [att],
          },
        ],
      })
      expect(usage.breakdown.messagesTokens).toBeGreaterThan(1000)
    } finally {
      await fs.rm(path.dirname(att.path), { recursive: true, force: true })
    }
  })

  it('does not inflate approximateMessagesChars with raw image base64 payloads', () => {
    const hugeBase64 = 'A'.repeat(200_000)
    const chars = approximateMessagesChars([
      {
        role: 'user-with-attachments',
        content: 'look',
        attachments: [
          { id: 'img-1', type: 'image', fileName: 'photo.png', mimeType: 'image/png', content: hugeBase64 },
        ],
      },
    ])
    expect(chars).toBeLessThan(1000)
  })

  it('includes goal, skill, and agent in /help and flags shadowed custom commands', () => {
    const help = formatHelpText([])
    expect(help).toContain('`/goal ')
    expect(help).toContain('`/skill ')
    expect(help).toContain('`/agent ')

    const list = formatCommandList([
      { name: 'review', description: 'Custom review', argumentHint: '', allowEdit: false, allowCommands: true },
      { name: 'deploy', description: 'Custom deploy', argumentHint: '', allowEdit: false, allowCommands: true },
    ])
    expect(list).toContain('`/review` — Custom review (allow_edit=false allow_commands=true) [shadowed by built-in]')
    expect(list).toContain('`/deploy` — Custom deploy (allow_edit=false allow_commands=true)')
    expect(list).not.toContain('`/deploy` — Custom deploy (allow_edit=false allow_commands=true) [shadowed by built-in]')
  })

  it('rejects built-in slash commands in steerAgent and followUpAgent', () => {
    const sessionId = 'steer-slash-guard-session'
    const steerMock = vi.fn()
    const followUpMock = vi.fn()
    agentSessions.set(sessionId, {
      sessionId,
      agent: { steer: steerMock, followUp: followUpMock, state: { messages: [] } },
    })
    try {
      expect(() => steerAgent(sessionId, '/review src/')).toThrow(/Slash commands cannot be used/)
      expect(() => followUpAgent(sessionId, '/plan refactor')).toThrow(/Slash commands cannot be used/)
      expect(steerMock).not.toHaveBeenCalled()
      expect(followUpMock).not.toHaveBeenCalled()

      expect(steerAgent(sessionId, 'normal follow up')).toEqual({ sessionId, steered: true })
      expect(steerMock).toHaveBeenCalledTimes(1)
    } finally {
      agentSessions.delete(sessionId)
    }
  })

  it('rejects /api/project/open-path outside the project root and configured command directories', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-open-path-'))
    const allowedExtra = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-cmd-dir-'))
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-outside-'))
    const openedPaths = []

    vi.resetModules()
    vi.doMock('../../server/project-config.mjs', () => ({
      getActiveProject: () => ({ id: 'p1', path: tmpRoot, commandDir: allowedExtra }),
      setActiveProjectPath: vi.fn(),
      readProjectConfig: async () => ({ projects: [{ id: 'p1', path: tmpRoot, commandDir: allowedExtra }], activeProjectId: 'p1' }),
      getDefaultWorkspaceRoot: () => tmpRoot,
      createProjectInDefaultWorkspace: vi.fn(),
    }))
    vi.doMock('../../server/utils/platform.mjs', () => ({
      selectDirectoryDialog: vi.fn(),
      openPathInFileManager: vi.fn(async (target) => { openedPaths.push(target) }),
      openPathInIDEA: vi.fn(),
      openPathInVSCode: vi.fn(),
    }))

    try {
      const { handleProjectApi } = await import('../../server/routes/project.mjs')
      const makeReq = (body) => {
        const req = Readable.from([Buffer.from(JSON.stringify(body))])
        req.method = 'POST'
        req.headers = {}
        return req
      }
      const makeRes = () => ({ status: 0, body: '', writeHead(s) { this.status = s }, end(b = '') { this.body = b } })

      await expect(handleProjectApi(
        makeReq({ projectId: 'p1', path: outsideDir }),
        makeRes(),
        new URL('http://localhost/api/project/open-path'),
        { isLocalRequest: true },
      )).rejects.toMatchObject({ statusCode: 400, errorCode: 'PATH_OUTSIDE_PROJECT' })

      await expect(handleProjectApi(
        makeReq({ projectId: 'p1', path: '../../outside' }),
        makeRes(),
        new URL('http://localhost/api/project/open-path'),
        { isLocalRequest: true },
      )).rejects.toMatchObject({ statusCode: 400, errorCode: 'PATH_OUTSIDE_PROJECT' })

      const okRes1 = makeRes()
      await handleProjectApi(
        makeReq({ projectId: 'p1', path: '.ai/commands' }),
        okRes1,
        new URL('http://localhost/api/project/open-path'),
        { isLocalRequest: true },
      )
      expect(okRes1.status).toBe(200)

      const okRes2 = makeRes()
      await handleProjectApi(
        makeReq({ projectId: 'p1', path: allowedExtra }),
        okRes2,
        new URL('http://localhost/api/project/open-path'),
        { isLocalRequest: true },
      )
      expect(okRes2.status).toBe(200)
      expect(openedPaths).toEqual([path.resolve(tmpRoot, '.ai/commands'), path.resolve(allowedExtra)])
    } finally {
      vi.doUnmock('../../server/project-config.mjs')
      vi.doUnmock('../../server/utils/platform.mjs')
      await fs.rm(tmpRoot, { recursive: true, force: true })
      await fs.rm(allowedExtra, { recursive: true, force: true })
      await fs.rm(outsideDir, { recursive: true, force: true })
    }
  })
})
