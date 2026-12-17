import {
  cardElementChildren,
  cardNeedsRecord,
  cardRecordPlainText,
  checkNumericFieldValue,
  CUSTOM_OPTION_VALUE,
  formatCardIssues,
  inlineCardDigest,
  mayHaveInlineCards,
  prepareCardActions,
  validateCard,
} from 'simple-intelligent-ui'
import * as pluginRegistry from '../plugins/registry.mjs'
import { emitSessionEvent } from '../agent-session-events.mjs'
import { logger } from '../utils/logger.mjs'
import {
  assistantMessageTextBlocks,
  formatMessageInlineCardsForCompaction,
  inlineCardItemId,
  parseSafeInlineCardReply,
  sessionScopeTarget,
} from './parser.mjs'
import {
  ensureInlineCardRecord,
  getInlineCardById,
  listSessionInlineCards,
  markInlineCardsValuesSeen,
  patchInlineCardValues,
  sessionRowExists,
  submitInlineCardAction,
} from './repository.mjs'
import {
  buildCardSubmissionPayload,
  buildCardSubmissionUserMessage,
  formatCardSubmissionReply,
} from './submission.mjs'

export {
  buildCardSubmissionPayload,
  buildCardSubmissionUserMessage,
  formatCardSubmissionReply,
  formatMessageInlineCardsForCompaction,
  sessionScopeTarget,
}

export const INLINE_CARDS_FEATURE = 'inline-cards'

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/** Checks whether the inline-cards plugin feature is active for the given project context. */
export async function isInlineCardsEnabled(projectContext = null) {
  try {
    if (typeof pluginRegistry.isPluginFeatureEnabled !== 'function') return false
    return await pluginRegistry.isPluginFeatureEnabled(INLINE_CARDS_FEATURE, projectContext)
  } catch {
    return false
  }
}

function walkCardElements(elements, visitor) {
  if (!Array.isArray(elements)) return
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    visitor(element)
    const children = cardElementChildren(element)
    if (Array.isArray(children) && children.length > 0) {
      walkCardElements(children, visitor)
    }
  }
}

function collectInitialFieldValues(card) {
  const values = {}
  walkCardElements(card?.body?.elements, (element) => {
    const name = typeof element.name === 'string' ? element.name.trim() : ''
    if (!name) return
    if (element.tag === 'input' && element.default_value !== undefined) {
      values[name] = element.default_value
    } else if (element.tag === 'select_static' && element.initial_option !== undefined) {
      values[name] = element.initial_option
    } else if (element.tag === 'multi_select_static') {
      const initial = Array.isArray(element.initial_options)
        ? element.initial_options
        : (Array.isArray(element.selected_values) ? element.selected_values : null)
      if (initial) values[name] = initial
    } else if (element.tag === 'date_picker' && element.initial_date !== undefined) {
      values[name] = element.initial_date
    } else if ((element.tag === 'picker_time' || element.tag === 'time_picker') && element.initial_time !== undefined) {
      values[name] = element.initial_time
    } else if ((element.tag === 'picker_datetime' || element.tag === 'datetime_picker') && element.initial_datetime !== undefined) {
      values[name] = element.initial_datetime
    } else if (element.tag === 'checker' && typeof element.checked === 'boolean') {
      values[name] = element.checked
    } else if (element.tag === 'slider') {
      values[name] = typeof element.default_value === 'number'
        ? element.default_value
        : (typeof element.min === 'number' ? element.min : 0)
    } else if (element.tag === 'rating' && typeof element.default_value === 'number') {
      values[name] = element.default_value
    }
  })
  return values
}

function isEmptyFieldValue(value) {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (Array.isArray(value)) return value.length === 0
  return false
}

function formatNumericFieldValidationError(element, code) {
  if (code === 'required') return '此项为必填'
  if (code === 'number') return '请输入有效数字'
  if (code === 'step') {
    if (element.tag === 'rating') return '请选择 1–5 之间的整数评分'
    return '数值未落在有效刻度上'
  }
  if (code === 'range') {
    if (element.tag === 'rating') return '评分须在 1 到 5 之间'
    const min = typeof element.min === 'number' ? element.min : (element.tag === 'slider' ? 0 : undefined)
    const max = typeof element.max === 'number' ? element.max : (element.tag === 'slider' ? 100 : undefined)
    if (min !== undefined && max !== undefined) return `须在 ${min} 到 ${max} 之间`
    if (min !== undefined) return `不能小于 ${min}`
    if (max !== undefined) return `不能大于 ${max}`
    return '数值超出允许范围'
  }
  return ''
}

/** Validates required fields and numeric input bounds when a submit button is pressed. */
export function validateCardSubmissionValues(card, values) {
  const errors = {}
  const data = isPlainObject(values) ? values : {}
  walkCardElements(card?.body?.elements, (element) => {
    const name = typeof element.name === 'string' ? element.name.trim() : ''
    if (!name) return
    const value = data[name]
    if (element.tag === 'slider' || element.tag === 'rating') {
      const normalized = isEmptyFieldValue(value)
        ? ''
        : (typeof value === 'number' ? value : Number(value))
      const code = checkNumericFieldValue(element, normalized, { strict: true })
      if (code) {
        errors[name] = formatNumericFieldValidationError(element, code)
      }
      return
    }
    if (element.tag === 'select_static' && value === CUSTOM_OPTION_VALUE) {
      const customValue = element.allow_custom === true ? data[`${name}__custom`] : ''
      if (isEmptyFieldValue(customValue) && (element.required === true || element.allow_custom === true)) {
        errors[name] = '此项为必填'
      }
      return
    }
    if (element.required === true && isEmptyFieldValue(value)) {
      errors[name] = '此项为必填'
      return
    }
    if (element.tag === 'input' && element.input_type === 'number' && !isEmptyFieldValue(value)) {
      const numeric = Number(value)
      if (!Number.isFinite(numeric)) {
        errors[name] = '请输入有效数字'
        return
      }
      if (typeof element.min === 'number' && numeric < element.min) {
        errors[name] = `不能小于 ${element.min}`
        return
      }
      if (typeof element.max === 'number' && numeric > element.max) {
        errors[name] = `不能大于 ${element.max}`
      }
    }
  })
  if (Object.keys(errors).length > 0) {
    return {
      ok: false,
      feedback: {
        errors,
        toast: { type: 'warning', content: '请先完善必填或格式有误的字段' },
      },
    }
  }
  return { ok: true }
}

function inlineCardRecordKey(itemId, cardIndex, digest) {
  return `${itemId}\0${cardIndex}\0${digest}`
}

function buildExistingCardKeySet(records) {
  const keys = new Set()
  if (!Array.isArray(records)) return keys
  for (const record of records) {
    const itemId = record?.source?.itemId
    const cardIndex = record?.source?.cardIndex
    const digest = record?.source?.digest
    if (
      typeof itemId === 'string'
      && itemId.length > 0
      && Number.isInteger(cardIndex)
      && cardIndex >= 0
      && typeof digest === 'string'
      && digest.length > 0
    ) {
      keys.add(inlineCardRecordKey(itemId, cardIndex, digest))
    }
  }
  return keys
}

/**
 * Extracts interactive/live inline cards from a finalized assistant message and
 * idempotently persists records in SQLite.
 */
export async function syncAssistantMessageInlineCards(session, message, messageIndex, options = {}) {
  if (!session || message?.role !== 'assistant') return { created: [], issues: [] }
  const enabled = options.force === true
    ? true
    : await isInlineCardsEnabled(session.projectContext)
  if (!enabled) return { created: [], issues: [] }

  const textBlocks = assistantMessageTextBlocks(message)
  if (!textBlocks.some((text) => mayHaveInlineCards(text))) {
    return { created: [], issues: [] }
  }

  const target = sessionScopeTarget(session)
  const database = options.database || null
  if (options.sessionExistsChecked !== true && !sessionRowExists(target, database)) {
    return { created: [], issues: [] }
  }

  const existingKeys = options.existingKeys instanceof Set ? options.existingKeys : null
  const itemId = inlineCardItemId(message, messageIndex)
  const created = []
  const allIssues = []
  let cardIndex = 0

  for (const text of textBlocks) {
    const parsed = parseSafeInlineCardReply(text, { streaming: false })
    if (parsed.issues?.length) allIssues.push(...parsed.issues)
    for (const segment of parsed.segments) {
      if (segment.type !== 'card') continue
      const currentIndex = cardIndex
      cardIndex += 1
      if (segment.interactionBroken || !segment.closed) continue
      if (!cardNeedsRecord(segment.card)) continue

      const digest = segment.digest || inlineCardDigest(JSON.stringify(segment.card))
      const recordKey = inlineCardRecordKey(itemId, currentIndex, digest)
      if (existingKeys?.has(recordKey)) continue

      const validation = validateCard(segment.card, { mode: 'assistant' })
      if (!validation.ok) continue

      const prepared = prepareCardActions(validation.value.card)
      const initialValues = collectInitialFieldValues(prepared.card)
      const ensured = ensureInlineCardRecord({
        ...target,
        itemId,
        cardIndex: currentIndex,
        digest,
        card: prepared.card,
        actions: prepared.actions,
        initialValues,
      }, database)
      if (ensured.record) {
        existingKeys?.add(recordKey)
      }
      if (ensured.created && ensured.record) {
        created.push(ensured.record)
      }
    }
  }

  if (options.recordIssues !== false && allIssues.length > 0) {
    const formatted = formatCardIssues(allIssues)
    if (formatted) session.pendingInlineCardIssues = formatted
  }

  if (created.length > 0 && options.emit !== false) {
    emitSessionEvent(session, {
      type: 'inline_cards_updated',
      cards: created,
    })
  }

  return { created, issues: allIssues }
}

function loadExistingCardSnapshot(target, database) {
  try {
    const existingCards = listSessionInlineCards(target, database)
    return {
      existingCards,
      existingKeys: buildExistingCardKeySet(existingCards),
    }
  } catch {
    return {
      existingCards: [],
      existingKeys: null,
    }
  }
}

/**
 * Ensures every assistant message in a session has its interactive inline card
 * records materialized in SQLite, then returns the full list for the session.
 */
export async function listAndEnsureSessionInlineCards(session, options = {}) {
  if (!session) return []
  const target = sessionScopeTarget(session)
  const database = options.database || null
  const enabled = options.force === true
    ? true
    : await isInlineCardsEnabled(session.projectContext)
  if (!sessionRowExists(target, database)) {
    return []
  }

  const { existingCards, existingKeys } = loadExistingCardSnapshot(target, database)
  if (!enabled) {
    return existingCards
  }

  const messages = session?.agent?.state?.messages || []
  let createdCount = 0
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    const result = await syncAssistantMessageInlineCards(session, message, index, {
      ...options,
      force: true,
      emit: false,
      recordIssues: options.recordIssues === true,
      database,
      sessionExistsChecked: true,
      existingKeys,
    })
    if (result.created?.length) {
      createdCount += result.created.length
    }
  }
  if (createdCount === 0 && existingKeys !== null) {
    return existingCards
  }
  return listSessionInlineCards(target, database)
}

/** Persists silent draft/checklist field edits and broadcasts SSE update. */
export async function updateSessionInlineCardValues(session, cardId, body, options = {}) {
  const target = sessionScopeTarget(session)
  const valuesPatch = isPlainObject(body?.values) ? body.values : {}
  const clientId = typeof body?.clientId === 'string' && body.clientId.trim() ? body.clientId.trim() : undefined
  const result = patchInlineCardValues({
    cardId,
    ...target,
    valuesPatch,
  }, options.database || null)

  if (result.ok && result.record && options.emit !== false) {
    emitSessionEvent(session, {
      type: 'inline_cards_updated',
      cards: [result.record],
      ...(clientId ? { clientId } : {}),
    })
  }
  return result
}

/**
 * Atomically submits a card action, broadcasts the frozen record, and returns
 * the generated reply message so the caller can dispatch the next agent turn.
 */
export async function commitSessionInlineCardAction(session, cardId, body, options = {}) {
  const target = sessionScopeTarget(session)
  const clientId = typeof body?.clientId === 'string' && body.clientId.trim() ? body.clientId.trim() : undefined
  const actionId = typeof body?.action_id === 'string' ? body.action_id.trim() : undefined
  const expectedVersion = body?.version !== undefined && body?.version !== null ? Number(body.version) : undefined
  const buttonText = typeof body?.button_text === 'string' ? body.button_text : undefined
  const formValues = isPlainObject(body?.form_value) ? body.form_value : undefined
  const action = isPlainObject(body?.action) ? body.action : {}
  const note = typeof body?.note === 'string' ? body.note : undefined

  const result = submitInlineCardAction({
    cardId,
    ...target,
    expectedVersion: Number.isFinite(expectedVersion) ? expectedVersion : undefined,
    actionId,
    action,
    buttonText,
    formValues,
    validateBeforeCommit: ({ record, descriptor, mergedValues }) => {
      if (descriptor?.submit === true) {
        return validateCardSubmissionValues(record.card, mergedValues)
      }
      if (
        descriptor?.kind === 'choice'
        && descriptor?.optionValue === CUSTOM_OPTION_VALUE
        && descriptor?.fieldName
        && isEmptyFieldValue(mergedValues?.[`${descriptor.fieldName}__custom`])
      ) {
        return {
          ok: false,
          feedback: {
            errors: { [descriptor.fieldName]: '此项为必填' },
            toast: { type: 'warning', content: '请先完善必填或格式有误的字段' },
          },
        }
      }
      return { ok: true }
    },
  }, options.database || null)

  if (result.ok && result.record) {
    if (options.emit !== false) {
      emitSessionEvent(session, {
        type: 'inline_cards_updated',
        cards: [result.record],
        ...(clientId ? { clientId } : {}),
      })
    }
    const { submission, replyText, userMessage } = buildCardSubmissionUserMessage(result.record, {
      descriptor: result.descriptor,
      note,
    })
    return {
      ...result,
      submission,
      replyText,
      userMessage,
    }
  }
  return result
}

/** Rebuilds the submission reply message for an already-submitted card so failed dispatches can retry safely. */
export function getSubmittedInlineCardReply(session, cardId, options = {}) {
  const target = sessionScopeTarget(session)
  const record = getInlineCardById(cardId, target, options.database || null)
  if (!record) {
    return { ok: false, code: 'NOT_FOUND' }
  }
  if (record.status !== 'done') {
    return { ok: false, code: 'NOT_SUBMITTED', record }
  }
  const { submission, replyText, userMessage } = buildCardSubmissionUserMessage(record, {
    note: options.note,
  })
  return {
    ok: true,
    record,
    submission,
    replyText,
    userMessage,
  }
}

/**
 * Builds transient turn context for unseen silent card edits and any pending
 * card syntax feedback, marking reported edits as seen.
 */
export async function buildPendingInlineCardContextPrompt(session, options = {}) {
  if (!session) return null
  const enabled = options.force === true
    ? true
    : await isInlineCardsEnabled(session.projectContext)
  if (!enabled) return null

  const parts = []
  const target = sessionScopeTarget(session)
  const database = options.database || null

  try {
    const cards = listSessionInlineCards(target, database)
    const unseen = cards.filter((record) => (
      record.status === 'open'
      && typeof record.valuesUpdatedAt === 'string'
      && record.valuesUpdatedAt.length > 0
      && (!record.valuesSeenAt || record.valuesUpdatedAt > record.valuesSeenAt)
    ))
    if (unseen.length > 0) {
      const summaries = unseen
        .map((record) => cardRecordPlainText(record))
        .filter((text) => typeof text === 'string' && text.trim().length > 0)
      if (summaries.length > 0) {
        parts.push(`<inline_card_updates>\n用户在之前的对话卡片里静默更新了以下内容（未点击提交按钮）：\n\n${summaries.join('\n\n---\n\n')}\n</inline_card_updates>`)
      }
      markInlineCardsValuesSeen(unseen.map((record) => record.id), new Date().toISOString(), database)
    }
  } catch (error) {
    logger.warn(`Failed to read pending inline card updates for session ${session.sessionId}:`, error?.message || error, { sessionId: session.sessionId })
  }

  if (typeof session.pendingInlineCardIssues === 'string' && session.pendingInlineCardIssues.trim()) {
    parts.push(`<inline_card_syntax_feedback>\n${session.pendingInlineCardIssues.trim()}\n</inline_card_syntax_feedback>`)
    session.pendingInlineCardIssues = null
  }

  return parts.length > 0 ? parts.join('\n\n') : null
}
