import { streamSimpleWithAiHttpLogging } from './ai-http-logger.mjs'
import {
  assertCompletedAssistantMessage,
  runAuxiliaryModelWithFormatRetry,
} from './ai-stream-retry.mjs'
import { DEFAULT_AI_MAX_RETRIES } from './ai-provider-options.mjs'
import { buildInstructionsPayload, projectContextFromId } from './project-config.mjs'
import { composeSystemPrompt } from './system-prompt.mjs'
import { listSubagentProfiles } from './agent-profiles.mjs'
import { logger } from './utils/logger.mjs'

// ---------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------

export async function buildSystemPrompt(projectId, options = {}) {
  const instructions = await buildInstructionsPayload(projectId, options)
  let workspaceRoot = instructions.workspace?.root || null
  if (projectId && !workspaceRoot) {
    try {
      workspaceRoot = (await projectContextFromId(projectId))?.workspaceRoot || null
    } catch {
      // project may have been removed; fall back to global agent profile discovery
    }
  }
  return composeSystemPrompt({
    ...instructions,
    subagents: await listSubagentProfiles({ projectId, workspaceRoot }),
  })
}

// ---------------------------------------------------------------------------
// Simple title generation (from first user message)
// ---------------------------------------------------------------------------

export function generateTitle(messages) {
  const firstUser = messages.find(
    (m) => m.role === 'user' || m.role === 'user-with-attachments',
  )
  if (!firstUser) return 'New chat'
  const content = firstUser.content
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join(' ')
    : ''
  const normalized = text.trim().replace(/\s+/g, ' ')
  if (!normalized) return 'New chat'
  return normalized.length > 46 ? `${normalized.slice(0, 43)}...` : normalized
}

// ---------------------------------------------------------------------------
// AI title generation
// ---------------------------------------------------------------------------

function normalizeAiTitle(value) {
  return value
    .trim()
    .replace(/^[[\s"'""''`]+|[\]`\s"'""''.。,！!？?，,:：;；]+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
}

export async function generateAiTitle(messages, model, thinkingLevel, getApiKey) {
  const firstUser = messages.find((m) => m.role === 'user' || m.role === 'user-with-attachments')
  if (!firstUser) return null

  const userText = (typeof firstUser.content === 'string'
    ? firstUser.content
    : Array.isArray(firstUser.content)
      ? firstUser.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join(' ')
      : ''
  ).trim().slice(0, 2000)

  if (!userText) return null

  const firstAssistant = messages.find((m) => m.role === 'assistant')
  let assistantReply = ''
  if (firstAssistant) {
    const content = firstAssistant.content
    if (typeof content === 'string') {
      assistantReply = content.slice(0, 2000)
    } else if (Array.isArray(content)) {
      assistantReply = content
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join(' ')
        .slice(0, 2000)
    }
  }

  const conversationText = assistantReply
    ? `User: ${userText.trim()}\n\nAssistant: ${assistantReply}`
    : `User: ${userText.trim()}`

  try {
    const apiKey = getApiKey ? await getApiKey(model.provider) : undefined
    return await runAuxiliaryModelWithFormatRetry({
      run: async () => {
        const stream = streamSimpleWithAiHttpLogging(
          model,
          {
            systemPrompt: '你是对话标题生成器。请用和用户相同的语言，根据对话主题生成 3 到 5 个词的短标题。只输出标题，不要解释，不要标点。',
            messages: [{ role: 'user', content: conversationText, timestamp: Date.now() }],
            tools: [],
          },
          {
            apiKey,
            maxTokens: 160,
            temperature: 0.2,
            reasoning: thinkingLevel === 'off' ? undefined : 'medium',
            maxRetries: DEFAULT_AI_MAX_RETRIES,
            maxRetryDelayMs: 60000,
          },
        )
        const titleMessage = assertCompletedAssistantMessage(
          await stream.result(),
          'AI title generation failed',
        )
        const titleText = Array.isArray(titleMessage.content)
          ? titleMessage.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join(' ').trim()
          : ''
        const title = titleText ? normalizeAiTitle(titleText) : ''
        if (!title) {
          return {
            retry: true,
            error: Object.assign(new Error('AI title generation returned empty title'), { emptyTitle: true }),
          }
        }
        return { retry: false, value: title }
      },
    })
  } catch (error) {
    if (error?.emptyTitle) return null
    logger.warn('Failed to generate AI title:', error.message || error)
    return null
  }
}
