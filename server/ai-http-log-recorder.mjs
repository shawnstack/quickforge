import fs from 'node:fs'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import {
  readRequestBody,
  requestHeaders,
  requestMethod,
  requestUrl,
  sanitizeHttpHeaders,
} from './ai-http-logger-format.mjs'
import { logsDir } from './storage.mjs'

const PATCH_MARKER = Symbol.for('quickforge.aiHttpLogger.fetchPatched')
const ORIGINAL_FETCH = Symbol.for('quickforge.aiHttpLogger.originalFetch')
const enabledValues = new Set(['1', 'true', 'yes', 'on', 'full', 'raw'])
const aiHttpLogEnabled = enabledValues.has(String(process.env.QUICKFORGE_AI_HTTP_LOG || '').toLowerCase())
const aiHttpContext = new AsyncLocalStorage()

let logsDirEnsured = false

function currentLogFile() {
  const date = new Date().toISOString().slice(0, 10)
  return path.join(logsDir, `ai-http-${date}.jsonl`)
}

async function ensureLogsDir() {
  if (logsDirEnsured) return
  try {
    const { promises: fsp } = await import('node:fs')
    await fsp.mkdir(logsDir, { recursive: true })
    logsDirEnsured = true
  } catch {
    return
  }
}

function writeAiHttpRecord(record) {
  if (!aiHttpLogEnabled) return
  void ensureLogsDir().then(() => {
    try {
      fs.appendFile(currentLogFile(), `${JSON.stringify({ ts: new Date().toISOString(), ...record })}\n`, () => {})
    } catch {
      return
    }
  })
}

async function logResponseBody(response, baseRecord) {
  try {
    const body = await response.clone().text()
    writeAiHttpRecord({
      ...baseRecord,
      type: 'ai_http_response',
      response: {
        status: response.status,
        statusText: response.statusText,
        headers: sanitizeHttpHeaders(response.headers),
        body,
      },
    })
  } catch (error) {
    writeAiHttpRecord({
      ...baseRecord,
      type: 'ai_http_response_capture_error',
      response: {
        status: response.status,
        statusText: response.statusText,
        headers: sanitizeHttpHeaders(response.headers),
      },
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

async function loggedFetch(originalFetch, input, init) {
  const context = aiHttpContext.getStore()
  if (!context) return originalFetch(input, init)

  const httpRequestId = randomUUID()
  const startedAt = Date.now()
  const method = requestMethod(input, init)
  const url = requestUrl(input)
  const baseRecord = {
    traceId: context.traceId,
    httpRequestId,
    sessionId: context.sessionId,
    purpose: context.purpose,
    provider: context.provider,
    api: context.api,
    model: context.model,
    method,
    url,
  }

  writeAiHttpRecord({
    ...baseRecord,
    type: 'ai_http_request',
    request: {
      method,
      url,
      headers: requestHeaders(input, init),
      body: await readRequestBody(input, init),
    },
  })

  try {
    const response = await originalFetch(input, init)
    const durationMs = Date.now() - startedAt
    void logResponseBody(response, { ...baseRecord, durationMs })
    return response
  } catch (error) {
    writeAiHttpRecord({
      ...baseRecord,
      type: 'ai_http_error',
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.stack || error.message : String(error),
    })
    throw error
  }
}

/** Patch globalThis.fetch once when QUICKFORGE_AI_HTTP_LOG is enabled to log AI HTTP traffic. */
export function installAiHttpLogger() {
  if (!aiHttpLogEnabled || typeof globalThis.fetch !== 'function') return
  if (globalThis[PATCH_MARKER]) return

  const originalFetch = globalThis.fetch.bind(globalThis)
  globalThis[ORIGINAL_FETCH] = originalFetch
  globalThis.fetch = (input, init) => loggedFetch(originalFetch, input, init)
  globalThis[PATCH_MARKER] = true
}

/** Execute a provider stream factory inside an AsyncLocalStorage AI HTTP trace when logging is enabled. */
export function runWithAiHttpLogContext(model, options, factory) {
  if (!aiHttpLogEnabled) return factory()
  return aiHttpContext.run({
    traceId: randomUUID(),
    sessionId: options.sessionId,
    purpose: options.metadata?.quickforgePurpose || 'chat',
    provider: model?.provider,
    api: model?.api,
    model: model?.id,
  }, factory)
}
