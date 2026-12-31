import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import {
  DEFAULT_MASCOT,
  MASCOT_COATS,
  MASCOT_SERIES,
  MASCOT_SHAPES,
  normalizeBotRecord,
  normalizeMascot,
  resolveMascotShape,
} from '../../server/bots.mjs'

describe('normalizeMascot', () => {
  it('defaults to cat_kuro shape, paper coat, terracotta accent with motion and composer display on', () => {
    expect(MASCOT_SERIES).toEqual(['cats', 'orbs', 'editorial'])
    expect(MASCOT_SHAPES).toEqual([
      'cat_kuro',
      'cat_fold',
      'cat_calico',
      'cat_siam',
      'cat_loaf',
      'cat_peek',
      'orb_aura',
      'orb_astrolabe',
      'orb_enso',
      'ed_sora',
      'ed_quill',
    ])
    expect(MASCOT_COATS).toEqual(['paper', 'cream', 'ink'])
    expect(normalizeMascot(undefined)).toEqual(DEFAULT_MASCOT)
    expect(normalizeMascot({})).toEqual({
      shape: 'cat_kuro',
      coat: 'paper',
      body: '#C46D4E',
      eye: '#1E2027',
      animated: true,
      showOnComposer: true,
    })
  })

  it('accepts whitelisted shapes and coats and falls back on invalid values', () => {
    for (const shape of MASCOT_SHAPES) {
      expect(normalizeMascot({ shape }).shape).toBe(shape)
    }
    for (const coat of MASCOT_COATS) {
      expect(normalizeMascot({ coat }).coat).toBe(coat)
    }
    const previous = {
      shape: 'cat_peek',
      coat: 'cream',
      body: '#2AA694',
      eye: '#1E2027',
      animated: true,
      showOnComposer: true,
    }
    expect(normalizeMascot({ shape: 'dragon' }, previous).shape).toBe('cat_peek')
    expect(normalizeMascot({ shape: 42 }, previous).shape).toBe('cat_peek')
    expect(normalizeMascot({ shape: null }, previous).shape).toBe('cat_peek')
    expect(normalizeMascot({ coat: 'velvet' }, previous).coat).toBe('cream')
    expect(normalizeMascot({ coat: 123 }, previous).coat).toBe('cream')
    expect(normalizeMascot({ coat: null }, previous).coat).toBe('cream')
    expect(
      normalizeMascot({ shape: 'unknown', coat: 'unknown' }),
    ).toMatchObject({
      shape: DEFAULT_MASCOT.shape,
      coat: DEFAULT_MASCOT.coat,
    })
  })

  it('auto-migrates legacy 4-shape records smoothly without losing colours or flags', () => {
    expect(resolveMascotShape('mochi')).toBe('cat_kuro')
    expect(resolveMascotShape('cat')).toBe('cat_kuro')
    expect(resolveMascotShape('cat', { catAccessory: 'floppy' })).toBe('cat_fold')
    expect(resolveMascotShape('deskbot')).toBe('orb_astrolabe')
    expect(resolveMascotShape('classic')).toBe('orb_aura')

    const legacyFloppyCat = {
      shape: 'cat',
      catAccessory: 'floppy',
      body: '#2C3E70',
      eye: '#FFFFFF',
      animated: false,
      showOnComposer: true,
    }
    expect(normalizeMascot({}, legacyFloppyCat)).toEqual({
      shape: 'cat_fold',
      coat: 'paper',
      body: '#2C3E70',
      eye: '#FFFFFF',
      animated: false,
      showOnComposer: true,
    })

    expect(normalizeMascot({ shape: 'deskbot' }).shape).toBe('orb_astrolabe')
    expect(normalizeMascot({ shape: 'classic' }).shape).toBe('orb_aura')
  })

  it('preserves existing shape and coat on partial patches', () => {
    const previous = {
      shape: 'cat_loaf',
      coat: 'ink',
      body: '#4A82B8',
      eye: '#1E2027',
      animated: true,
      showOnComposer: true,
    }
    expect(normalizeMascot({ body: '#7C6BB2' }, previous)).toEqual({
      shape: 'cat_loaf',
      coat: 'ink',
      body: '#7C6BB2',
      eye: '#1E2027',
      animated: true,
      showOnComposer: true,
    })
    expect(normalizeMascot({ shape: 'orb_aura' }, previous)).toMatchObject({
      shape: 'orb_aura',
      coat: 'ink',
    })
  })

  it('uppercases hex colours so the UI and the record agree', () => {
    expect(normalizeMascot({ body: '#c46d4e', eye: '#ffffff' })).toMatchObject({
      body: '#C46D4E',
      eye: '#FFFFFF',
    })
  })

  it('falls back to the previous colour instead of accepting junk', () => {
    const previous = { body: '#2AA694', eye: '#1E2027', animated: true, showOnComposer: true }
    expect(normalizeMascot({ body: 'red' }, previous).body).toBe('#2AA694')
    expect(normalizeMascot({ body: '#GGGGGG' }, previous).body).toBe('#2AA694')
    expect(normalizeMascot({ eye: '#fff' }, previous).eye).toBe('#1E2027')
  })

  it('treats only an explicit true as animated', () => {
    expect(normalizeMascot({ animated: false }).animated).toBe(false)
    expect(normalizeMascot({ animated: 'yes' }).animated).toBe(false)
    expect(normalizeMascot({ animated: false }, { ...DEFAULT_MASCOT, animated: false }).animated).toBe(false)
    expect(normalizeMascot({}, { ...DEFAULT_MASCOT, animated: false }).animated).toBe(false)
  })

  it('treats the composer switch like the animation switch', () => {
    expect(normalizeMascot({ showOnComposer: false }).showOnComposer).toBe(false)
    expect(normalizeMascot({ showOnComposer: 'yes' }).showOnComposer).toBe(false)
    expect(normalizeMascot({ body: '#2AA694' }, { ...DEFAULT_MASCOT, showOnComposer: false }).showOnComposer).toBe(false)
    expect(normalizeMascot({}, { body: '#101010', eye: '#F5F5F5', animated: true }).showOnComposer).toBe(true)
  })
})

describe('normalizeBotRecord keeps the mascot on the record', () => {
  it('adds the default mascot to a new bot', () => {
    const record = normalizeBotRecord({ name: 'helper' })
    expect(record.mascot).toEqual(DEFAULT_MASCOT)
  })

  it('keeps existing colours, shape and coat when a patch only touches the heartbeat', () => {
    const created = normalizeBotRecord({ name: 'helper', mascot: { shape: 'cat_calico', coat: 'cream', body: '#7C6BB2' } })
    const patched = normalizeBotRecord({ ...created, heartbeat: { enabled: false } }, created)
    expect(patched.mascot.shape).toBe('cat_calico')
    expect(patched.mascot.coat).toBe('cream')
    expect(patched.mascot.body).toBe('#7C6BB2')
    expect(patched.mascot.eye).toBe('#1E2027')
  })
})

describe('bots API exposes the mascot', () => {
  let tmpDir
  let previousDataDir
  let previousHome
  let previousUserProfile
  let databaseModule

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-bot-mascot-'))
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    previousHome = process.env.HOME
    previousUserProfile = process.env.USERPROFILE
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    process.env.HOME = tmpDir
    process.env.USERPROFILE = tmpDir
    vi.resetModules()
    databaseModule = await import('../../server/sqlite/database.mjs')
    await databaseModule.initializeSqliteStorage()
  })

  afterEach(async () => {
    await databaseModule?.closeSqliteStorage().catch(() => {})
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    vi.resetModules()
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 })
  })

  function mockResponse() {
    return {
      status: null,
      body: null,
      writeHead(status) {
        this.status = status
      },
      end(body) {
        this.body = body ? JSON.parse(body) : null
      },
    }
  }

  function mockRequest(method, body) {
    if (body === undefined) return { method }
    return {
      method,
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify(body))
      },
    }
  }

  async function call(method, url, body) {
    const { handleBotsApi } = await import('../../../server/routes/bots.mjs')
    const res = mockResponse()
    await handleBotsApi(mockRequest(method, body), res, new URL(url))
    return res
  }

  it('returns the default mascot from POST, GET and the list', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'painted' })
    expect(created.status).toBe(201)
    expect(created.body.bot.mascot).toEqual(DEFAULT_MASCOT)

    const botId = created.body.bot.id
    const single = await call('GET', `http://localhost/api/bots/${encodeURIComponent(botId)}`)
    expect(single.body.bot.mascot).toEqual(DEFAULT_MASCOT)

    const list = await call('GET', 'http://localhost/api/bots')
    expect(list.body.bots[0].mascot).toEqual(DEFAULT_MASCOT)
  })

  it('patches shape, coat, accent colour and switches, and keeps the rest', async () => {
    const created = await call('POST', 'http://localhost/api/bots', {
      name: 'painted',
      mascot: { shape: 'cat_peek', coat: 'cream' },
    })
    expect(created.status).toBe(201)
    expect(created.body.bot.mascot.shape).toBe('cat_peek')
    expect(created.body.bot.mascot.coat).toBe('cream')
    const botId = created.body.bot.id
    const url = `http://localhost/api/bots/${encodeURIComponent(botId)}`

    const coloured = await call('PATCH', url, { mascot: { body: '#2AA694', coat: 'ink' } })
    expect(coloured.status).toBe(200)
    expect(coloured.body.bot.mascot).toEqual({
      shape: 'cat_peek',
      coat: 'ink',
      body: '#2AA694',
      eye: '#1E2027',
      animated: true,
      showOnComposer: true,
    })

    const reshaped = await call('PATCH', url, { mascot: { shape: 'orb_aura' } })
    expect(reshaped.body.bot.mascot).toEqual({
      shape: 'orb_aura',
      coat: 'ink',
      body: '#2AA694',
      eye: '#1E2027',
      animated: true,
      showOnComposer: true,
    })

    const switched = await call('PATCH', url, { mascot: { animated: false } })
    expect(switched.body.bot.mascot.animated).toBe(false)

    const hidden = await call('PATCH', url, { mascot: { showOnComposer: false } })
    expect(hidden.body.bot.mascot.showOnComposer).toBe(false)

    const reread = await call('GET', url)
    expect(reread.body.bot.mascot).toEqual({
      shape: 'orb_aura',
      coat: 'ink',
      body: '#2AA694',
      eye: '#1E2027',
      animated: false,
      showOnComposer: false,
    })
  })

  it('rejects junk colours, shapes and coats without breaking the record', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'painted' })
    const url = `http://localhost/api/bots/${encodeURIComponent(created.body.bot.id)}`
    const patched = await call('PATCH', url, {
      mascot: {
        body: 'not-a-colour',
        shape: 'alien',
        coat: 'velvet',
      },
    })
    expect(patched.status).toBe(200)
    expect(patched.body.bot.mascot.body).toBe(DEFAULT_MASCOT.body)
    expect(patched.body.bot.mascot.shape).toBe(DEFAULT_MASCOT.shape)
    expect(patched.body.bot.mascot.coat).toBe(DEFAULT_MASCOT.coat)
  })

  it('clears the stale heartbeat error when the switch is toggled off', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'sleeper' })
    const url = `http://localhost/api/bots/${encodeURIComponent(created.body.bot.id)}`
    const tainted = await call('PATCH', url, { heartbeat: { lastError: 'boom' } })
    expect(tainted.status).toBe(200)
    expect(tainted.body.bot.heartbeat.lastError).toBe('boom')

    const switched = await call('PATCH', url, { heartbeat: { enabled: false } })
    expect(switched.status).toBe(200)
    expect(switched.body.bot.heartbeat.lastError).toBeNull()
    expect(switched.body.bot.heartbeat.lastIdleReason).toBeNull()

    const reread = await call('GET', url)
    expect(reread.body.bot.heartbeat.lastError).toBeNull()
    expect(reread.body.bot.heartbeat.lastIdleReason).toBeNull()
  })

  it('clears the stale heartbeat error when the switch is toggled back on', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'sleeper' })
    const url = `http://localhost/api/bots/${encodeURIComponent(created.body.bot.id)}`
    const sleeping = await call('PATCH', url, { heartbeat: { enabled: false } })
    expect(sleeping.body.bot.heartbeat.enabled).toBe(false)
    const tainted = await call('PATCH', url, { heartbeat: { lastError: 'boom' } })
    expect(tainted.body.bot.heartbeat.lastError).toBe('boom')

    const switched = await call('PATCH', url, { heartbeat: { enabled: true } })
    expect(switched.status).toBe(200)
    expect(switched.body.bot.heartbeat.enabled).toBe(true)
    expect(switched.body.bot.heartbeat.lastError).toBeNull()
    expect(switched.body.bot.heartbeat.lastIdleReason).toBeNull()
  })

  it('keeps the heartbeat error when the patch does not touch the switch', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'sleeper' })
    const url = `http://localhost/api/bots/${encodeURIComponent(created.body.bot.id)}`
    const tainted = await call('PATCH', url, { heartbeat: { lastError: 'boom' } })
    expect(tainted.body.bot.heartbeat.lastError).toBe('boom')

    const retimed = await call('PATCH', url, { heartbeat: { intervalMinutes: 45 } })
    expect(retimed.status).toBe(200)
    expect(retimed.body.bot.heartbeat.intervalMinutes).toBe(45)
    expect(retimed.body.bot.heartbeat.lastError).toBe('boom')
  })

  it('stops reporting a stale heartbeat error from the list once the switch is off', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'sleeper' })
    const url = `http://localhost/api/bots/${encodeURIComponent(created.body.bot.id)}`
    const sleeping = await call('PATCH', url, { heartbeat: { enabled: false } })
    expect(sleeping.body.bot.heartbeat.enabled).toBe(false)
    const tainted = await call('PATCH', url, { heartbeat: { lastError: 'boom' } })
    expect(tainted.body.bot.heartbeat.lastError).toBe('boom')

    const list = await call('GET', 'http://localhost/api/bots')
    expect(list.status).toBe(200)
    expect(list.body.bots).toHaveLength(1)
    expect(list.body.bots[0].heartbeat.enabled).toBe(false)
    expect(list.body.bots[0].heartbeat.lastError).toBeNull()

    const single = await call('GET', url)
    expect(single.body.bot.heartbeat.lastError).toBe('boom')
  })

  it('keeps reporting a heartbeat error from the list while the switch is on', async () => {
    const created = await call('POST', 'http://localhost/api/bots', { name: 'waker' })
    const url = `http://localhost/api/bots/${encodeURIComponent(created.body.bot.id)}`
    const tainted = await call('PATCH', url, { heartbeat: { lastError: 'boom' } })
    expect(tainted.body.bot.heartbeat.enabled).toBe(true)

    const list = await call('GET', 'http://localhost/api/bots')
    expect(list.body.bots[0].heartbeat.enabled).toBe(true)
    expect(list.body.bots[0].heartbeat.lastError).toBe('boom')
  })

  it('does not hide one sleeping bot error behind another bot that is still awake', async () => {
    const sleeper = await call('POST', 'http://localhost/api/bots', { name: 'sleeper' })
    const sleeperUrl = `http://localhost/api/bots/${encodeURIComponent(sleeper.body.bot.id)}`
    await call('PATCH', sleeperUrl, { heartbeat: { enabled: false } })
    await call('PATCH', sleeperUrl, { heartbeat: { lastError: 'sleeping-boom' } })
    const waker = await call('POST', 'http://localhost/api/bots', { name: 'waker' })
    await call('PATCH', `http://localhost/api/bots/${encodeURIComponent(waker.body.bot.id)}`, { heartbeat: { lastError: 'awake-boom' } })

    const list = await call('GET', 'http://localhost/api/bots')
    const byName = new Map(list.body.bots.map((bot) => [bot.name, bot]))
    expect(byName.get('sleeper').heartbeat.lastError).toBeNull()
    expect(byName.get('waker').heartbeat.lastError).toBe('awake-boom')
  })
})
