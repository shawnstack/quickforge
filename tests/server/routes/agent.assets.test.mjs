import { beforeEach, describe, expect, it } from 'vitest'
import { requestErrorLogLevel, sendError } from '../../../server/utils/response.mjs'
import { attachmentMocks, commandLogMocks, getRequest, request, response } from '../helpers/routes-agent-test-helpers.mjs'

describe('agent text attachment routes', () => {
  beforeEach(() => {
    attachmentMocks.createTextAttachment.mockReset()
    attachmentMocks.isTextAttachmentPath.mockReset()
    attachmentMocks.isSessionTextAttachmentPath.mockReset()
    attachmentMocks.openPathInFileManager.mockReset()
  })

  it('creates a text attachment for the session', async () => {
    const attachment = { id: 'text-1', type: 'document', path: 'C:\\qf\\a.txt' }
    attachmentMocks.createTextAttachment.mockResolvedValue(attachment)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(
      request({ text: 'pasted content', fileName: 'pasted-content.txt' }),
      res,
      new URL('http://localhost/api/agents/session-1/text-attachment'),
    )

    expect(attachmentMocks.createTextAttachment).toHaveBeenCalledWith({
      sessionId: 'session-1',
      text: 'pasted content',
      fileName: 'pasted-content.txt',
    })
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ attachment })
  })

  it('passes the attachment file itself to the system file manager open helper', async () => {
    attachmentMocks.isSessionTextAttachmentPath.mockReturnValue(true)
    attachmentMocks.openPathInFileManager.mockResolvedValue()
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const attachmentPath = 'C:\\qf\\cache\\global\\tmp\\conversations\\session-1\\pasted-content.txt'

    await handleAgentApi(
      request({ path: attachmentPath }),
      res,
      new URL('http://localhost/api/agents/session-1/open-text-attachment'),
    )

    expect(attachmentMocks.isSessionTextAttachmentPath).toHaveBeenCalledWith('session-1', attachmentPath)
    expect(attachmentMocks.openPathInFileManager).toHaveBeenCalledWith(attachmentPath)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true, opened: 'file' })
  })

  it('rejects opening paths outside the temporary attachment root', async () => {
    attachmentMocks.isSessionTextAttachmentPath.mockReturnValue(false)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    await expect(handleAgentApi(
      request({ path: 'C:\\Windows\\system.ini' }),
      response(),
      new URL('http://localhost/api/agents/session-1/open-text-attachment'),
    )).rejects.toMatchObject({ statusCode: 400, message: 'Invalid text attachment path' })

    expect(attachmentMocks.openPathInFileManager).not.toHaveBeenCalled()
  })

  it('maps missing text attachments to 404 without leaking absolute paths', async () => {
    const attachmentPath = 'C:\\Users\\xiaohao\\.quickforge\\cache\\global\\tmp\\conversations\\session-1\\deleted.txt'
    attachmentMocks.isSessionTextAttachmentPath.mockReturnValue(true)
    const missingError = Object.assign(new Error(`Path does not exist: ${attachmentPath}`), { statusCode: 400 })
    attachmentMocks.openPathInFileManager.mockRejectedValue(missingError)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    let caught
    try {
      await handleAgentApi(
        request({ path: attachmentPath }),
        response(),
        new URL('http://localhost/api/agents/session-1/open-text-attachment'),
      )
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({
      statusCode: 404,
      errorCode: 'TEXT_ATTACHMENT_NOT_FOUND',
      message: 'Text attachment file not found',
    })
    expect(caught.message).not.toContain('C:\\Users\\xiaohao')
    expect(requestErrorLogLevel(caught)).toBe('warn')

    const res = response()
    sendError(res, caught)
    expect(res.status).toBe(404)
    expect(JSON.parse(res.body)).toEqual({
      error: 'Text attachment file not found',
      code: 'TEXT_ATTACHMENT_NOT_FOUND',
    })
    expect(res.body).not.toContain('xiaohao')
  })
})

describe('agent command log route', () => {
  beforeEach(() => {
    commandLogMocks.isCommandLogPath.mockReset()
    commandLogMocks.readCommandLog.mockReset()
  })

  it('returns the log content for a path inside the command log root', async () => {
    commandLogMocks.isCommandLogPath.mockReturnValue(true)
    commandLogMocks.readCommandLog.mockResolvedValue({
      path: 'C:\\qf\\logs\\commands\\a.log',
      content: 'Command: npm run build',
      size: 21,
      mtimeMs: 1,
      language: 'plaintext',
      readonly: true,
      totalLines: 1,
      truncated: false,
    })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(
      getRequest(),
      res,
      new URL('http://localhost/api/agents/session-1/command-log?path=C%3A%5Cqf%5Clogs%5Ccommands%5Ca.log&limit=10'),
    )

    expect(commandLogMocks.readCommandLog).toHaveBeenCalledWith('C:\\qf\\logs\\commands\\a.log', { limit: '10', offset: null })
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ content: 'Command: npm run build', truncated: false })
  })

  it('rejects paths outside the command log root without reading them', async () => {
    commandLogMocks.isCommandLogPath.mockReturnValue(false)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    await expect(handleAgentApi(
      getRequest(),
      response(),
      new URL('http://localhost/api/agents/session-1/command-log?path=C%3A%5CWindows%5Csystem.ini'),
    )).rejects.toMatchObject({ statusCode: 400, message: 'Invalid command log path' })

    expect(commandLogMocks.readCommandLog).not.toHaveBeenCalled()
  })

  it('maps missing command log ENOENT errors to 404 without leaking absolute paths', async () => {
    const logPath = 'C:\\Users\\xiaohao\\.quickforge\\logs\\commands\\2026-11-27T11-57-09-077Z_call_0a3b7dba8c8c4992b7fddc6b.log'
    commandLogMocks.isCommandLogPath.mockReturnValue(true)
    const enoent = Object.assign(new Error(`ENOENT: no such file or directory, stat '${logPath}'`), { code: 'ENOENT' })
    commandLogMocks.readCommandLog.mockRejectedValue(enoent)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    let caught
    try {
      await handleAgentApi(
        getRequest(),
        response(),
        new URL(`http://localhost/api/agents/session-1/command-log?path=${encodeURIComponent(logPath)}`),
      )
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({
      statusCode: 404,
      errorCode: 'COMMAND_LOG_NOT_FOUND',
      message: 'Command log file not found',
    })
    expect(caught.message).not.toContain('C:\\Users\\xiaohao')
    expect(requestErrorLogLevel(caught)).toBe('warn')

    const res = response()
    sendError(res, caught)
    expect(res.status).toBe(404)
    expect(JSON.parse(res.body)).toEqual({
      error: 'Command log file not found',
      code: 'COMMAND_LOG_NOT_FOUND',
    })
    expect(res.body).not.toContain('xiaohao')
  })
})
