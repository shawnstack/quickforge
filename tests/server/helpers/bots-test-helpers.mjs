import { afterEach, beforeEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

/** Flush logger, restore QUICKFORGE_DATA_DIR, and remove the isolated test dir. */
export async function cleanupIsolatedDataDir(isolatedDataDir, originalDataDir) {
  const { flushLogger } = await import('../../../server/utils/logger.mjs')
  flushLogger()
  if (originalDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = originalDataDir
  await fs.rm(isolatedDataDir, { recursive: true, force: true })
}

/** Run a callback with a throwaway workspace directory that is always removed afterwards. */
export async function withTempWorkspace(prefix, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  try {
    return await run(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

/** Isolate QUICKFORGE_DATA_DIR, HOME, and USERPROFILE per test and reset mocked server modules. */
export function setupBotEnvSandbox(prefix) {
  let tmpDir
  let previousDataDir
  let previousHome
  let previousUserProfile

  beforeEach(async () => {
    vi.resetModules()
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    previousHome = process.env.HOME
    previousUserProfile = process.env.USERPROFILE
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    process.env.HOME = tmpDir
    process.env.USERPROFILE = tmpDir
  })

  afterEach(async () => {
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    vi.resetModules()
    vi.doUnmock('../../../server/agent-manager.mjs')
    vi.doUnmock('../../../server/bot-session.mjs')
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true })
  })
}

/** Load findBotBySessionId backed by a mocked in-memory storage snapshot. */
export async function loadFindBotBySessionId(store) {
  const readStore = vi.fn(async () => store)
  vi.resetModules()
  vi.doMock('../../../server/storage.mjs', () => ({
    dataDir: '/mock-data',
    readStore,
    atomicProjectConfigUpdate: vi.fn(),
    atomicUpdate: vi.fn(),
  }))
  const { findBotBySessionId } = await import('../../../server/bots.mjs')
  return { findBotBySessionId, readStore }
}

/** Undo the storage mock installed by loadFindBotBySessionId. */
export function unmockStorage() {
  vi.doUnmock('../../../server/storage.mjs')
  vi.resetModules()
}

/** Create and persist a real bot record in the active isolated store. */
export async function seedBotRecord(name, options = {}) {
  const { normalizeBotRecord, saveBotRecord } = await import('../../../server/bots.mjs')
  const recordInput = options.heartbeat !== undefined
    ? { name, heartbeat: options.heartbeat }
    : { name }
  const base = normalizeBotRecord(recordInput)
  const sessionId = 'sessionId' in options ? options.sessionId : `bot-${base.id}-stub`
  return saveBotRecord({ ...base, sessionId })
}

/** Import runBotHeartbeat with stubbed agent-manager and bot-session dependencies. */
export async function importBotRunnerWithMocks(promptCalls, overrides = {}) {
  vi.doMock('../../../server/agent-manager.mjs', () => ({
    abortRun: vi.fn(async () => {}),
    agentEvents: { emit: () => {} },
    getSessionEventBus: () => null,
    isSessionFileRollbackBusy: () => false,
    runPrompt: vi.fn(async (_sessionId, prompt, _history, _a, _b, meta) => {
      promptCalls.push(meta ?? null)
      overrides.onPrompt?.(prompt, meta)
      return {}
    }),
    ...overrides.agentManager,
  }))
  vi.doMock('../../../server/bot-session.mjs', () => ({
    sessionExists: vi.fn(async () => true),
    ensureBotSession: vi.fn(async (bot) => bot),
  }))
  const { runBotHeartbeat } = await import('../../../server/bot-runner.mjs')
  return runBotHeartbeat
}

/** Import the bots route handler with a spyable destroyAgent mock. */
export async function importBotsRouteWithMocks(destroyAgentMock) {
  vi.doMock('../../../server/agent-manager.mjs', () => ({
    abortRun: vi.fn(async () => {}),
    agentEvents: { emit: () => {} },
    getSessionEventBus: () => null,
    isSessionFileRollbackBusy: () => false,
    destroyAgent: destroyAgentMock,
    getSessionStatus: vi.fn(() => ({ status: 'idle' })),
    runPrompt: vi.fn(async () => ({})),
    updateSessionAccessMode: vi.fn(async () => ({})),
    updateSessionModel: vi.fn(async () => ({})),
    updateSessionThinkingLevel: vi.fn(async () => ({})),
    updateSessionTitle: vi.fn(async () => ({})),
  }))
  vi.doMock('../../../server/bot-session.mjs', () => ({
    sessionExists: vi.fn(async () => true),
    ensureBotSession: vi.fn(async (bot) => bot),
  }))
  return import('../../../server/routes/bots.mjs')
}

/** Build a lightweight mock HTTP response that captures status and written body chunks. */
export function createMockRes() {
  const chunks = []
  return {
    chunks,
    writeHead: vi.fn(() => {}),
    end: vi.fn((body) => { chunks.push(String(body ?? '')) }),
  }
}

/** Build an empty DELETE request stream for route handler tests. */
export async function createDeleteBotRequest() {
  const req = Readable.from([])
  req.method = 'DELETE'
  return req
}
