import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeSqliteStorage, initializeSqliteStorage } from '../../../server/sqlite/database.mjs'
import { createSessionStateRepository } from '../../../server/sqlite/session-state-repository.mjs'
import { configureSessionStateService } from '../../../server/session-state-service.mjs'

/** Build a default session body fixture with optional field overrides. */
export function sessionBody(id, overrides = {}) {
  return {
    id,
    scope: 'global',
    stateVersion: 1,
    title: `Title ${id}`,
    messages: [{ role: 'user', content: `hello ${id}` }],
    ...overrides,
  }
}

function createMockRequest(method, body) {
  const value = body === undefined ? undefined : JSON.stringify(body)
  return {
    method,
    [Symbol.asyncIterator]() {
      let sent = false
      return {
        next: async () => {
          if (sent) return { done: true, value: undefined }
          sent = true
          return { done: false, value: value === undefined ? Buffer.alloc(0) : Buffer.from(value, 'utf8') }
        },
      }
    },
  }
}

function createMockResponse() {
  return {
    headersSent: false,
    status: null,
    body: '',
    writeHead(status) {
      this.status = status
      this.headersSent = true
    },
    end(body) {
      this.body = body ?? ''
    },
  }
}

/** Invoke a storage route handler against a mock request/response pair. */
export async function callRoute(route, method, pathname, body) {
  const response = createMockResponse()
  const url = new URL(`http://localhost${pathname}`)
  try {
    await route.handleStorageApi(createMockRequest(method, body), response, url, { isLocalRequest: true })
    return { ok: true, status: response.status, payload: response.body ? JSON.parse(response.body) : null }
  } catch (error) {
    return { ok: false, status: error?.statusCode ?? 500, code: error?.errorCode, message: error?.message }
  }
}

/** Wrap a frozen repository to count mutating entry-point invocations. */
function trackedRepository(repository, counts) {
  return {
    ...repository,
    save: (...args) => {
      counts.save += 1
      return repository.save(...args)
    },
    replaceMessages: (...args) => {
      counts.replaceMessages += 1
      return repository.replaceMessages(...args)
    },
    appendMessages: (...args) => {
      counts.appendMessages += 1
      return repository.appendMessages(...args)
    },
    applyBatch: (...args) => {
      counts.applyBatch += 1
      return repository.applyBatch(...args)
    },
  }
}

async function importFreshModule(relativePath, testId) {
  const moduleUrl = new URL(`${relativePath}?test=${testId}`, import.meta.url).href
  return import(moduleUrl)
}

/** Run a test inside an isolated temp SQLite database wired to the authoritative storage facade. */
export async function withAuthoritativeFacade(testFn) {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-session-facade-'))
  const previous = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = tmpDir
  try {
    await closeSqliteStorage()
    const database = await initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
    const repository = createSessionStateRepository(database)
    const counts = { save: 0, replaceMessages: 0, appendMessages: 0, applyBatch: 0 }
    const tracked = trackedRepository(repository, counts)
    configureSessionStateService({ repository: tracked })
    const testId = `${Date.now()}-${Math.random()}`
    const storageModule = await importFreshModule('../../../server/storage.mjs', testId)
    const routeModule = await importFreshModule('../../../server/routes/storage.mjs', testId)
    await testFn({ storageModule, routeModule, repository, database, counts })
  } finally {
    configureSessionStateService({ repository: null })
    await closeSqliteStorage()
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previous === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previous
    await rm(tmpDir, { recursive: true, force: true })
  }
}
