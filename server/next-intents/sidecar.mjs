import { readStore } from '../storage.mjs'
import { resolveImplicitModelPreference, resolveModelBinding } from '../model-catalog.mjs'
import { streamSimpleWithAiHttpLogging } from '../ai-http-logger.mjs'
import { logger } from '../utils/logger.mjs'
import { parseNextIntentLines, stripNextIntentsFromText } from './parser.mjs'

const SIDECAR_USER_MAX_CHARS = 400
const SIDECAR_ASSISTANT_MAX_CHARS = 600
const SIDECAR_TOOLS_MAX_CHARS = 200
const SIDECAR_MAX_TOKENS = 140
const SIDECAR_TIMEOUT_MS = 15_000

const SIDECAR_SYSTEM_PROMPT = [
  'You predict 2-3 concise next actions or follow-up questions the user is most likely to want next.',
  'Reply in the same language as the user.',
  'Output one short phrase per line (6-18 words or 6-16 Chinese chars), no numbering, no bullets, no explanations.',
  'If the assistant is already asking the user a direct question or waiting for confirmation, output NONE.',
].join('\n')

function extractPlainText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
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

/** Build a compact single-turn summary payload to minimize sidecar input tokens. */
export function buildSidecarTurnSummary(turnMessages = []) {
  let userText = ''
  let assistantText = ''

  for (let i = turnMessages.length - 1; i >= 0; i -= 1) {
    const msg = turnMessages[i]
    if (!userText && (msg?.role === 'user' || msg?.role === 'user-with-attachments')) {
      userText = extractPlainText(msg.content).trim().slice(0, SIDECAR_USER_MAX_CHARS)
    }
    if (!assistantText && msg?.role === 'assistant') {
      const raw = extractPlainText(msg.content)
      const cleaned = stripNextIntentsFromText(raw, { streaming: false }).text.trim()
      if (cleaned) {
        assistantText = cleaned.length > SIDECAR_ASSISTANT_MAX_CHARS
          ? cleaned.slice(-SIDECAR_ASSISTANT_MAX_CHARS)
          : cleaned
      }
    }
    if (userText && assistantText) break
  }

  if (!userText && !assistantText) return ''

  const toolsSummary = summarizeToolActivity(turnMessages)
  const sections = []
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

/** Run a lightweight, thinking-disabled sidecar LLM call to predict next user intents. */
export async function predictNextIntentsWithSidecar({
  session,
  settings,
  turnMessages,
  signal,
  streamFactory = streamSimpleWithAiHttpLogging,
}) {
  if (signal?.aborted) return []

  const turnSummary = buildSidecarTurnSummary(turnMessages)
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
        temperature: 0.2,
        reasoning: undefined,
        maxRetries: 1,
        maxRetryDelayMs: 5_000,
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
