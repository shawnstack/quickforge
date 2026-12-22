import { readStore } from '../storage.mjs'
import { resolveImplicitModelPreference, resolveModelBinding } from '../model-catalog.mjs'
import { streamSimpleWithAiHttpLogging } from '../ai-http-logger.mjs'
import { logger } from '../utils/logger.mjs'
import { parseNextIntentLines, stripNextIntentsFromText } from './parser.mjs'

const SIDECAR_USER_MAX_CHARS = 400
const SIDECAR_ASSISTANT_MAX_CHARS = 800
const SIDECAR_TOOLS_MAX_CHARS = 200
const SIDECAR_STYLE_SAMPLES_LIMIT = 5
const SIDECAR_STYLE_SAMPLE_MAX_CHARS = 120
const SIDECAR_MAX_TOKENS = 140
const SIDECAR_TIMEOUT_MS = 8_000

const SIDECAR_SYSTEM_PROMPT = [
  'You predict what the user is most likely to type next into the chat input box based on their recent input style, their latest message, and the assistant final answer.',
  'Put the single most likely next user input on line 1 (optionally 1-2 alternative follow-ups on lines 2-3).',
  'Write strictly in the user voice and mirror their exact writing style from the samples and current turn: same language or mixed-language habits, similar length, casual vs formal tone, and punctuation habits (if the user omits trailing periods or separates phrases with spaces, do the same).',
  'Output ready-to-send user text only — never third-person action labels, numbering, bullets, quotes, or explanations.',
  'Keep each line concise and single-line (roughly 4-28 Chinese chars or 3-18 English words).',
  'If the assistant asked a plain-text question or offered concrete options, predict the user’s most natural reply (for example confirming or picking the recommended option).',
  'Output NONE only when the conversation has cleanly concluded with no likely follow-up.',
].join('\n')

function extractPlainText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

function isInternalAutomatedUserMessage(msg) {
  if (!msg || typeof msg !== 'object') return true
  if (msg.metadata?.quickforgeGoalRun) return true
  const raw = extractPlainText(msg.content).trim()
  if (!raw) return true
  if (/^<task-notification[\s>]/i.test(raw)) return true
  return false
}

function extractNaturalUserSample(rawText, maxChars = SIDECAR_STYLE_SAMPLE_MAX_CHARS) {
  const withoutCode = rawText.replace(/```[\s\S]*?```/g, ' ').replace(/~~~[\s\S]*?~~~/g, ' ')
  const lines = withoutCode
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(?:at\s+\S+|Traceback\b|Error:|TypeError:|ReferenceError:|SyntaxError:|\s*[│├└┌┐┘─]+)/.test(line))
  if (lines.length === 0) return ''
  return lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, maxChars)
}

/** Extract recent genuine user inputs (excluding the current turn) to anchor writing style. */
export function extractUserStyleSamples(allMessages = [], currentUserMessage = null, maxSamples = SIDECAR_STYLE_SAMPLES_LIMIT) {
  if (!Array.isArray(allMessages) || allMessages.length === 0 || maxSamples <= 0) return []
  const samples = []
  const seen = new Set()
  const currentText = currentUserMessage ? extractNaturalUserSample(extractPlainText(currentUserMessage.content)) : ''
  if (currentText) seen.add(currentText.toLowerCase())

  for (let i = allMessages.length - 1; i >= 0 && samples.length < maxSamples; i -= 1) {
    const msg = allMessages[i]
    if (msg === currentUserMessage) continue
    if (msg?.role !== 'user' && msg?.role !== 'user-with-attachments') continue
    if (isInternalAutomatedUserMessage(msg)) continue
    const sample = extractNaturalUserSample(extractPlainText(msg.content))
    if (!sample) continue
    const key = sample.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    samples.push(sample)
  }

  return samples.reverse()
}

/** Strip <next> trailers and collapse large fenced code bodies while preserving the final answer tail. */
export function compactFinalAnswerForPrediction(rawText, maxChars = SIDECAR_ASSISTANT_MAX_CHARS) {
  const cleaned = stripNextIntentsFromText(rawText, { streaming: false }).text.trim()
  if (!cleaned) return ''
  const compacted = cleaned.replace(/(```|~~~)([^\n]*)\n([\s\S]*?)\1/g, (full, _fence, lang, body) => {
    if (body.length <= 160) return full
    const tag = String(lang || '').trim()
    return tag ? `[code: ${tag}]` : '[code]'
  })
  if (compacted.length <= maxChars) return compacted
  return compacted.slice(-maxChars)
}

function summarizeToolActivity(turnMessages) {
  const counts = new Map()
  const failed = new Set()
  const callNamesById = new Map()

  for (const msg of turnMessages) {
    if (msg?.role === 'assistant' && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block?.type !== 'toolCall' || !block.name) continue
        counts.set(block.name, (counts.get(block.name) || 0) + 1)
        if (block.id) callNamesById.set(block.id, block.name)
      }
    } else if (msg?.role === 'toolResult' && msg.isError) {
      const name = msg.toolName || (msg.toolCallId ? callNamesById.get(msg.toolCallId) : '')
      if (name) failed.add(name)
    }
  }

  if (counts.size === 0) return ''
  return [...counts.entries()]
    .map(([name, count]) => {
      const suffix = failed.has(name) ? ':failed' : ''
      return count > 1 ? `${name}(${count}${suffix})` : `${name}${suffix ? `(${suffix.slice(1)})` : ''}`
    })
    .join(', ')
    .slice(0, SIDECAR_TOOLS_MAX_CHARS)
}

function formatAttachmentSummary(msg) {
  const count = Array.isArray(msg?.attachments) ? msg.attachments.length : 0
  if (count <= 0) return ''
  return `[attached ${count} ${count === 1 ? 'file' : 'files'}]`
}

/** Build a compact style-anchored summary payload from recent user inputs, the current turn, and final answer. */
export function buildSidecarTurnSummary(turnMessages = [], allMessages = turnMessages) {
  let userText = ''
  let currentUserMsg = null
  let assistantText = ''

  for (let i = turnMessages.length - 1; i >= 0; i -= 1) {
    const msg = turnMessages[i]
    if (!currentUserMsg && (msg?.role === 'user' || msg?.role === 'user-with-attachments')) {
      currentUserMsg = msg
      const plain = extractPlainText(msg.content).trim().slice(0, SIDECAR_USER_MAX_CHARS)
      const attachmentNote = formatAttachmentSummary(msg)
      userText = plain && attachmentNote
        ? `${plain}\n${attachmentNote}`
        : (plain || attachmentNote)
    }
    if (!assistantText && msg?.role === 'assistant') {
      const compacted = compactFinalAnswerForPrediction(extractPlainText(msg.content))
      if (compacted) {
        assistantText = compacted
      }
    }
    if (currentUserMsg && assistantText) break
  }

  if (!userText && !assistantText) return ''

  const styleSamples = extractUserStyleSamples(allMessages, currentUserMsg)
  const toolsSummary = summarizeToolActivity(turnMessages)
  const sections = []
  if (styleSamples.length > 0) {
    sections.push(`User style samples:\n${styleSamples.map((line) => `- ${line}`).join('\n')}`)
  }
  if (userText) sections.push(`User:\n${userText}`)
  if (toolsSummary) sections.push(`Tools used: ${toolsSummary}`)
  if (assistantText) sections.push(`Assistant:\n${assistantText}`)
  return sections.join('\n\n')
}

/**
 * Resolve the model used by the dedicated sidecar predictor:
 * 1. Explicit modelRef pinned in next-intent settings;
 * 2. Otherwise the active chat session model;
 * 3. Otherwise the implicit active-model preference.
 */
export async function resolveNextIntentsSidecarModel(settings, session) {
  if (settings?.modelRef) {
    try {
      const binding = await resolveModelBinding(
        { modelRef: settings.modelRef },
        { context: { source: 'next-intents' }, forExecution: true },
      )
      if (binding?.model) return { model: binding.model, source: 'explicit' }
    } catch {
      void 0
    }
  }

  if (session?.model) {
    return { model: session.model, source: 'session' }
  }

  try {
    const store = await readStore('settings')
    const active = await resolveImplicitModelPreference(store?.['active-model'] || null)
    if (active) return { model: active, source: 'active' }
  } catch {
    return { model: null, source: 'none' }
  }

  return { model: null, source: 'none' }
}

async function resolveProviderApiKey(model, session) {
  try {
    const keys = await readStore('provider-keys')
    if (keys && typeof keys[model.provider] === 'string' && keys[model.provider]) {
      return keys[model.provider]
    }
  } catch {
    void 0
  }
  if (typeof session?.getApiKey === 'function') {
    return await session.getApiKey(model.provider)
  }
  return undefined
}

/** Run a lightweight, thinking-disabled sidecar LLM call to predict next user input in user's style. */
export async function predictNextIntentsWithSidecar({
  session,
  settings,
  turnMessages,
  allMessages = turnMessages,
  signal,
  streamFactory = streamSimpleWithAiHttpLogging,
}) {
  if (signal?.aborted) return []

  const turnSummary = buildSidecarTurnSummary(turnMessages, allMessages)
  if (!turnSummary) return []

  const { model } = await resolveNextIntentsSidecarModel(settings, session)
  if (!model || signal?.aborted) return []

  try {
    const apiKey = await resolveProviderApiKey(model, session)
    if (signal?.aborted) return []

    const stream = streamFactory(
      model,
      {
        systemPrompt: SIDECAR_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: turnSummary, timestamp: Date.now() }],
        tools: [],
      },
      {
        apiKey,
        maxTokens: SIDECAR_MAX_TOKENS,
        temperature: 0.3,
        reasoning: undefined,
        maxRetries: 0,
        totalTimeoutMs: SIDECAR_TIMEOUT_MS,
        signal,
        metadata: { quickforgePurpose: 'next-intents' },
      },
    )
    const result = await stream.result()
    if (signal?.aborted) return []

    const outputText = extractPlainText(result?.content)
    return parseNextIntentLines(outputText, { source: 'model' })
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') return []
    logger.warn('Next-intents sidecar prediction failed:', error?.message || error, {
      sessionId: session?.sessionId,
    })
    return []
  }
}
