import {
  abortRun,
  approveToolCall,
  getSessionEventBus,
  getSessionState,
  rejectToolCall,
} from '../agent-manager.mjs'
import { readSessionValue } from '../storage.mjs'
import { logger } from '../utils/logger.mjs'
import {
  convertEventToUpdates,
  convertMessagesToHistoryUpdates,
  toolCallIdFromEvent,
  toolKind,
  toolTitle,
  truncateText,
} from './protocol-updates.mjs'

const DOCUMENT_CONTEXT_LIMIT = 24 * 1024
const DOCUMENT_PREVIEW_LIMIT = 4 * 1024
const MAX_CONTEXT_DOCUMENTS = 4

const pendingPrompts = new Map()
const pendingPermissions = new Set()
const acpDocuments = new Map()
let focusedDocumentUri = null

function documentUriFromParams(params = {}) {
  return params.textDocument?.uri || params.document?.uri || params.uri || params.textDocumentUri || null
}

function documentTextFromParams(params = {}) {
  if (typeof params.text === 'string') return params.text
  if (typeof params.content === 'string') return params.content
  if (typeof params.textDocument?.text === 'string') return params.textDocument.text
  if (typeof params.document?.text === 'string') return params.document.text
  const fullChange = Array.isArray(params.contentChanges)
    ? params.contentChanges.find((change) => change && typeof change.text === 'string' && !change.range)
    : null
  return fullChange?.text ?? null
}

function documentLanguageFromParams(params = {}) {
  return params.textDocument?.languageId || params.document?.languageId || params.languageId || ''
}

function documentVersionFromParams(params = {}) {
  return params.textDocument?.version ?? params.document?.version ?? params.version ?? null
}

export function updateAcpDocument(params = {}, reason = 'open') {
  const uri = documentUriFromParams(params)
  if (!uri) return
  const previous = acpDocuments.get(uri) || { uri, text: '', languageId: '', version: null, updatedAt: new Date().toISOString() }
  const text = documentTextFromParams(params)
  const next = {
    ...previous,
    uri,
    languageId: documentLanguageFromParams(params) || previous.languageId || '',
    version: documentVersionFromParams(params) ?? previous.version ?? null,
    text: typeof text === 'string' ? text : previous.text,
    reason,
    updatedAt: new Date().toISOString(),
  }
  acpDocuments.set(uri, next)
}

export function closeAcpDocument(params = {}) {
  const uri = documentUriFromParams(params)
  if (!uri) return
  acpDocuments.delete(uri)
  if (focusedDocumentUri === uri) focusedDocumentUri = null
}

export function focusAcpDocument(params = {}) {
  const uri = documentUriFromParams(params)
  if (!uri) return
  focusedDocumentUri = uri
  if (!acpDocuments.has(uri)) updateAcpDocument({ ...params, text: '' }, 'focus')
}

function formatDocumentContext(doc, limit) {
  if (!doc) return ''
  const header = [`URI: ${doc.uri}`]
  if (doc.languageId) header.push(`Language: ${doc.languageId}`)
  if (doc.version !== null && doc.version !== undefined) header.push(`Version: ${doc.version}`)
  const text = truncateText(doc.text || '', limit)
  return `${header.join('\n')}\nContent:\n${text}`
}

export function buildAcpContextPrompt(session) {
  const parts = []
  if (session?.cwd) parts.push(`Workspace root: ${session.cwd}`)
  if (Array.isArray(session?.additionalDirectories) && session.additionalDirectories.length > 0) {
    parts.push(`Additional workspace roots:\n${session.additionalDirectories.map((dir) => `- ${dir}`).join('\n')}`)
  }

  const docs = []
  if (focusedDocumentUri && acpDocuments.has(focusedDocumentUri)) docs.push(acpDocuments.get(focusedDocumentUri))
  for (const doc of acpDocuments.values()) {
    if (docs.length >= MAX_CONTEXT_DOCUMENTS) break
    if (!docs.some((item) => item.uri === doc.uri)) docs.push(doc)
  }
  if (docs.length > 0) {
    const renderedDocs = docs.map((doc, index) => {
      const limit = index === 0 ? DOCUMENT_CONTEXT_LIMIT : DOCUMENT_PREVIEW_LIMIT
      return `<document${doc.uri === focusedDocumentUri ? ' focused="true"' : ''}>\n${formatDocumentContext(doc, limit)}\n</document>`
    }).join('\n\n')
    parts.push(`Open editor documents:\n${renderedDocs}`)
  }

  if (parts.length === 0) return ''
  return `<acp_context>\n${parts.join('\n\n')}\n</acp_context>`
}

export async function replaySessionHistory(sessionId, conn) {
  if (!conn?.sessionUpdate) return
  const state = getSessionState(sessionId)
  const messages = state?.messages || (await readSessionValue(sessionId))?.messages || []
  for (const update of convertMessagesToHistoryUpdates(messages)) {
    await conn.sessionUpdate({ sessionId, update })
  }
}

function permissionKey(sessionId, toolCallId) {
  return `${sessionId}:${toolCallId}`
}

async function requestToolPermission(sessionId, event, conn) {
  const toolCallId = toolCallIdFromEvent(event)
  if (!toolCallId) return
  const key = permissionKey(sessionId, toolCallId)
  if (pendingPermissions.has(key)) return
  pendingPermissions.add(key)
  try {
    const response = await conn.requestPermission({
      sessionId,
      toolCall: {
        toolCallId,
        kind: toolKind(event.toolName),
        status: 'pending',
        title: toolTitle(event),
        rawInput: event.args,
      },
      options: [
        { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const selected = response?.outcome?.outcome === 'selected' ? response.outcome.optionId : null
    if (selected === 'allow_once') {
      approveToolCall(sessionId, toolCallId)
    } else {
      rejectToolCall(sessionId, toolCallId)
    }
  } finally {
    pendingPermissions.delete(key)
  }
}

export function getPendingPrompt(sessionId) {
  return pendingPrompts.get(sessionId)
}

export function waitForPromptEnd(sessionId, conn, signal) {
  if (pendingPrompts.has(sessionId)) throw new Error('ACP prompt is already running for this session.')
  const eventBus = getSessionEventBus(sessionId)
  if (!eventBus) throw new Error('Session not found')

  let failPrompt
  const done = new Promise((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      pendingPrompts.delete(sessionId)
      eventBus.off('agent_event', onEvent)
      signal?.removeEventListener?.('abort', onAbort)
    }

    const finish = (result) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }

    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    failPrompt = fail

    const sendUpdate = (update) => {
      conn.sessionUpdate({ sessionId, update }).catch((err) => {
        logger.warn(`ACP session/update failed for ${sessionId}: ${err?.message || err}`, { sessionId })
      })
    }

    const conversionState = { messageTextById: new Map() }

    const onEvent = (event) => {
      for (const update of convertEventToUpdates(event, conversionState)) sendUpdate(update)

      if (event?.type === 'tool_approval_required') {
        requestToolPermission(sessionId, event, conn).catch((err) => {
          logger.warn(`ACP tool permission failed for ${sessionId}: ${err?.message || err}`, { sessionId })
          try {
            rejectToolCall(sessionId, event.toolCallId)
          } catch {
            return
          }
        })
      }

      if (event?.type === 'error') {
        fail(new Error(event.error || 'QuickForge agent error'))
        return
      }

      if (event?.type === 'agent_end') {
        finish({ stopReason: event.status === 'aborted' ? 'cancelled' : 'end_turn' })
      }
    }

    const onAbort = () => {
      abortRun(sessionId).catch(() => {})
      finish({ stopReason: 'cancelled' })
    }

    pendingPrompts.set(sessionId, { cancel: onAbort, fail })

    eventBus.on('agent_event', onEvent)
    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
  return { done, fail: (error) => failPrompt?.(error) }
}
