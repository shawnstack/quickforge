import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { withSelectedCapabilitiesSnapshot } from '@/lib/selected-capabilities'
import { selectedCapabilitiesFromDetails } from '@/lib/selected-capabilities'
import { logger } from '@/lib/logger'
import type { FileContextReference } from '../server-agent-types'
import type { ServerAgentCore } from './core'
import { appendAssistantErrorMessageOnce, serverErrorMessage, type ServerErrorPayload } from './errors'

const PROMPT_TIMEOUT_MS = 30_000
const LONG_RUNNING_COMMAND_TIMEOUT_MS = 5 * 60_000
const LONG_RUNNING_COMMAND_NAMES = new Set(['compact', 'summary'])

function promptTimeoutMs(message: unknown): number {
  const content = (message as { content?: unknown } | null | undefined)?.content
  const text = typeof content === 'string' ? content : ''
  const match = text.trim().match(/^\/([A-Za-z0-9][A-Za-z0-9-]*)(?:\s[\s\S]*)?$/)
  return match && LONG_RUNNING_COMMAND_NAMES.has(match[1].toLowerCase())
    ? LONG_RUNNING_COMMAND_TIMEOUT_MS
    : PROMPT_TIMEOUT_MS
}

/**
 * 发送一条用户消息（原 `ServerAgent.prompt`，逐字迁出）。
 *
 * 返回值是「这条消息到底有没有交给服务端」的唯一权威信号：
 * - `true`：请求已被服务端接受（HTTP 2xx），消息进入本轮。
 * - `false`：**没有发出去**（已销毁 / 没有写租约 / 已在流式 / HTTP 失败）。
 *   调用方（排队消息、后台续发）必须保留这条消息，绝不能因为
 *   「promise 没有 reject」就当成发送成功。
 */
export async function serverAgentPrompt(
  core: ServerAgentCore,
  input: string | AgentMessage | AgentMessage[],
  options?: { messageAlreadyInState?: boolean },
): Promise<boolean> {
  if (core.disposed) return false

  if (!core.canWrite()) {
    logger.warn('Ignored prompt while another window holds the session lease')
    return false
  }

  if (core.state.isStreaming) {
    logger.warn('Ignored prompt while agent is already streaming')
    return false
  }

  let message: Record<string, unknown>
  if (typeof input === 'string') {
    message = { role: 'user', content: input, timestamp: Date.now() }
  } else if (Array.isArray(input)) {
    const lastUser = [...input].reverse().find(
      (m: AgentMessage) => m.role === 'user' || m.role === 'user-with-attachments',
    )
    message = (lastUser ?? input[input.length - 1]) as unknown as Record<string, unknown>
  } else {
    message = input as unknown as Record<string, unknown>
  }

  const { selectedCapabilities, contextReferences, selectedCommand } = core.consumePromptStash()

  const handedOffMessage = options?.messageAlreadyInState === true
    ? core.state.messages[core.state.messages.length - 1]
    : undefined
  const reusesExistingMessage = handedOffMessage !== undefined
    && handedOffMessage === (message as unknown as AgentMessage)

  const msgCountBeforeOptimistic = reusesExistingMessage
    ? core.state.messages.length - 1
    : core.state.messages.length

  let agentMessage: AgentMessage
  if (reusesExistingMessage) {
    agentMessage = handedOffMessage
  } else {
    const optimisticDetailsMessage = withSelectedCapabilitiesSnapshot(message, selectedCapabilities)
    agentMessage = (contextReferences.length > 0
      ? {
          ...optimisticDetailsMessage,
          details: {
            ...(optimisticDetailsMessage.details && typeof optimisticDetailsMessage.details === 'object' && !Array.isArray(optimisticDetailsMessage.details) ? optimisticDetailsMessage.details : {}),
            contextReferences,
          },
        }
      : optimisticDetailsMessage) as unknown as AgentMessage
    core.state.messages = [...core.state.messages, agentMessage]
  }
  core.state.contextUsage = null
  core.stateVersion++
  core.emitToListeners({ type: 'message_start', message: agentMessage })

  const optimisticRunGeneration = !core.state.isStreaming ? core.runGeneration + 1 : core.runGeneration
  if (!core.state.isStreaming) {
    core.runGeneration = optimisticRunGeneration
    core.pendingPrompt = true
    core.state.isStreaming = true
    core.state.errorMessage = undefined
    core.emitToListeners({ type: 'agent_start' })
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), promptTimeoutMs(agentMessage))
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/prompt`
  core.startStateWatchdog()
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ message: agentMessage, selectedCapabilities, contextReferences, command: selectedCommand }),
      signal: controller.signal,
    })
    clearTimeout(timeoutId)
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as ServerErrorPayload | null
      const error = new Error(serverErrorMessage(payload, `Failed to send prompt: HTTP ${response.status}`)) as Error & {
        status?: number
        code?: string
      }
      error.status = response.status
      if (typeof payload?.code === 'string') error.code = payload.code
      throw error
    }
    return true
  } catch (err) {
    clearTimeout(timeoutId)
    const errorText = err instanceof Error ? err.message : String(err)
    const errorStatus = (err as { status?: number } | null)?.status
    const errorCode = (err as { code?: string } | null)?.code
    const isWriteConflict = errorStatus === 409 && (
      errorCode === 'GENERATION_ALREADY_RUNNING'
      || errorCode === 'SESSION_WRITE_CONFLICT'
    )
    logger.error('Failed to send prompt:', err)
    const optimisticIndex = core.state.messages.lastIndexOf(agentMessage)
    if (optimisticIndex >= 0 && optimisticIndex >= msgCountBeforeOptimistic) {
      core.state.messages = [
        ...core.state.messages.slice(0, optimisticIndex),
        ...core.state.messages.slice(optimisticIndex + 1),
      ]
    }
    if (isWriteConflict) {
      // Another window already owns the active run or exclusive mutation: roll
      // back our optimistic bubble without polluting the shared transcript or
      // overriding streaming state if SSE already advanced into the winner's run.
      core.state.errorMessage = errorText
      core.pendingPrompt = false
      if (core.runGeneration === optimisticRunGeneration) {
        core.applyServerStreaming(false)
        core.state.streamingMessage = undefined
        core.stopStateWatchdog()
      }
      core.emitToListeners({ type: 'message_start' })
      core.emitToListeners({ type: 'error', error: errorText })
      return false
    }
    core.state.messages = appendAssistantErrorMessageOnce(core.state.messages, errorText, core.state.model, agentMessage)
    core.state.errorMessage = errorText
    core.pendingPrompt = false
    core.applyServerStreaming(false)
    core.state.streamingMessage = undefined
    core.stopStateWatchdog()
    core.emitToListeners({ type: 'error', error: errorText })
    core.emitToListeners({
      type: 'agent_end',
      messages: core.state.messages,
      errorMessage: errorText,
      status: 'error',
    })
    return false
  }
}

export type RetryFailedPromptResult = 'not-applicable' | 'sent' | 'failed'

/**
 * 重试一条「发送失败」的错误消息（prompt HTTP 失败时乐观 user 消息已回滚，
 * 错误消息上挂有原始 quickforgeFailedPrompt）。
 *
 * 拆分返回语义以区分「未接管」与「重发失败」，防止重发失败误触发旧轮次续写：
 * - `'not-applicable'`：错误消息未携带 `quickforgeFailedPrompt`，调用方可回退常规重试；
 * - `'sent'`：已重新提交给服务端；
 * - `'failed'`：带 stash 但无法发送（已销毁/流式中/无写租约）或重发再次失败，禁止回退。
 */
export async function retryFailedPrompt(
  core: ServerAgentCore,
  errorEntry: AgentMessage,
): Promise<RetryFailedPromptResult> {
  const failedPrompt = (errorEntry as unknown as Record<string, unknown>).quickforgeFailedPrompt as AgentMessage | undefined
  if (!failedPrompt) return 'not-applicable'
  if (core.disposed || core.state.isStreaming || !core.canWrite()) return 'failed'
  const details = (failedPrompt as unknown as { details?: unknown }).details
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    const capabilities = selectedCapabilitiesFromDetails(details)
    if (capabilities.length > 0) core.setNextPromptCapabilities(capabilities)
    const references = (details as Record<string, unknown>).contextReferences
    if (Array.isArray(references) && references.length > 0) {
      core.setNextPromptContextReferences(references as FileContextReference[])
    }
  }
  const messages = core.state.messages
  const index = messages.lastIndexOf(errorEntry)
  if (index >= 0 && index === messages.length - 1) {
    core.state.messages = messages.slice(0, index)
  }
  const sent = await core.prompt(failedPrompt)
  return sent ? 'sent' : 'failed'
}

export function abortAgentRun(core: ServerAgentCore): void {
  if (!core.canWrite()) return
  core.pendingPrompt = false
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/abort`
  fetch(url, { method: 'POST', headers: core.writeHeaders() })
    .then((response) => {
      if (!response.ok) {
        logger.warn('Abort request rejected:', { status: response.status })
      }
    })
    .catch((err) => {
      logger.error('Failed to abort:', err)
    })
}

/**
 * Queue a steering message and show it in the conversation immediately.
 * The server injects the message at the next tool-round boundary and echoes
 * the identical message (same role+timestamp) via message_end, which
 * upsertMessage reconciles with this optimistic copy in place.
 */
export async function steerAgentMessage(core: ServerAgentCore, message: AgentMessage): Promise<boolean> {
  if (core.disposed || !core.canWrite()) return false
  core.state.messages = [...core.state.messages, message]
  core.emitToListeners({ type: 'message_start', message })
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/steer`
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ message }),
    })
    if (!response.ok) {
      throw new Error(`Failed to steer: HTTP ${response.status}`)
    }
    return true
  } catch (err) {
    logger.error('Failed to send steer:', err)
    const index = core.state.messages.indexOf(message)
    if (index >= 0) {
      core.state.messages = [...core.state.messages.slice(0, index), ...core.state.messages.slice(index + 1)]
      core.emitToListeners({ type: 'message_start' })
    }
    throw err
  }
}

export function followUpAgentMessage(core: ServerAgentCore, message: AgentMessage): void {
  if (!core.canWrite()) return
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/follow-up`
  fetch(url, {
    method: 'POST',
    headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ message }),
  }).catch((err) => {
    logger.error('Failed to send follow-up:', err)
  })
}

/**
 * Continue generation from the current last message (retry / regenerate).
 * The last message must be a user or tool-result message.
 *
 * Passing `appendMessage` retries by appending that user message instead of
 * trimming the failed turn, so tool calls the failed turn already completed
 * stay in the model transcript. The optimistic copy is reconciled in place by
 * `upsertMessage` via role+timestamp, exactly like `steer()`.
 */
export async function continueAgentRun(core: ServerAgentCore, appendMessage?: AgentMessage): Promise<void> {
  if (!core.canWrite()) throw new Error('Another window is writing to this session')
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/continue`
  const optimistic: AgentMessage | undefined = appendMessage
  if (optimistic) {
    core.state.messages = [...core.state.messages, optimistic]
    core.stateVersion++
    core.emitToListeners({ type: 'message_start', message: optimistic })
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: optimistic
        ? { ...core.writeHeaders(), 'content-type': 'application/json' }
        : core.writeHeaders(),
      ...(optimistic ? { body: JSON.stringify({ message: optimistic }) } : {}),
    })
    if (!res.ok) {
      const payload = await res.json().catch(() => null) as ServerErrorPayload | null
      throw new Error(serverErrorMessage(payload, `Failed to continue: HTTP ${res.status}`))
    }
  } catch (error) {
    if (optimistic) {
      const index = core.state.messages.indexOf(optimistic)
      if (index >= 0) {
        core.state.messages = [...core.state.messages.slice(0, index), ...core.state.messages.slice(index + 1)]
        core.emitToListeners({ type: 'message_start' })
      }
    }
    throw error
  }
  core.runGeneration++
  core.pendingPrompt = true
  core.state.isStreaming = true
  core.state.errorMessage = undefined
  core.stateVersion++
  core.startStateWatchdog()
}
