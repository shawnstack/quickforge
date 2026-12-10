import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  createDeleteBotRequest,
  createMockRes,
  importBotsRouteWithMocks,
  seedBotRecord,
  setupBotEnvSandbox,
} from './helpers/bots-test-helpers.mjs'

describe('DELETE /api/bots/:id destroys the bot session', () => {
  let destroyAgentMock

  setupBotEnvSandbox('qf-bot-del-')

  beforeEach(() => {
    destroyAgentMock = vi.fn(async () => {})
  })

  it('destroys the session exactly once for a bot that owns one', async () => {
    const { handleBotsApi } = await importBotsRouteWithMocks(destroyAgentMock)
    const bot = await seedBotRecord('doomed', { sessionId: 'sess-doomed' })
    const res = createMockRes()
    await handleBotsApi(await createDeleteBotRequest(), res, new URL(`http://localhost/api/bots/${bot.id}`), {})
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(JSON.parse(res.chunks[0])).toEqual({ ok: true })
    expect(destroyAgentMock).toHaveBeenCalledTimes(1)
    expect(destroyAgentMock).toHaveBeenCalledWith('sess-doomed')
    const res2 = createMockRes()
    await expect(handleBotsApi(await createDeleteBotRequest(), res2, new URL(`http://localhost/api/bots/${bot.id}`), {}))
      .rejects.toMatchObject({ statusCode: 404, errorCode: 'BOT_NOT_FOUND' })
    expect(destroyAgentMock).toHaveBeenCalledTimes(1)
  })

  it('survives destroyAgent failures (record removal is still the source of truth)', async () => {
    const { handleBotsApi } = await importBotsRouteWithMocks(destroyAgentMock)
    destroyAgentMock.mockRejectedValue(new Error('destroy boom'))
    const bot = await seedBotRecord('stubborn', { sessionId: 'sess-stubborn' })
    const res = createMockRes()
    await handleBotsApi(await createDeleteBotRequest(), res, new URL(`http://localhost/api/bots/${bot.id}`), {})
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(JSON.parse(res.chunks[0])).toEqual({ ok: true })
    const res2 = createMockRes()
    await expect(handleBotsApi(await createDeleteBotRequest(), res2, new URL(`http://localhost/api/bots/${bot.id}`), {}))
      .rejects.toMatchObject({ statusCode: 404, errorCode: 'BOT_NOT_FOUND' })
  })

  it('skips destroyAgent when the record never got a session', async () => {
    const { handleBotsApi } = await importBotsRouteWithMocks(destroyAgentMock)
    const bot = await seedBotRecord('no-session', { sessionId: null })
    const res = createMockRes()
    await handleBotsApi(await createDeleteBotRequest(), res, new URL(`http://localhost/api/bots/${bot.id}`), {})
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything())
    expect(destroyAgentMock).not.toHaveBeenCalled()
  })
})
