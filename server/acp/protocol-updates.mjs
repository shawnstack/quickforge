const EVENT_TEXT_LIMIT = 64 * 1024

export function normalizePromptText(prompt = []) {
  const parts = []
  for (const block of Array.isArray(prompt) ? prompt : []) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
      continue
    }
    if (block.type === 'resource_link') {
      parts.push(`[resource: ${block.uri || block.name || 'unknown'}]`)
      continue
    }
    if (block.type === 'resource' && block.resource?.text) {
      parts.push(block.resource.text)
      continue
    }
    parts.push(`[unsupported ${block.type || 'content'} content omitted]`)
  }
  return parts.join('\n\n').trim()
}

function textContent(text) {
  return { type: 'text', text: String(text ?? '') }
}

export function truncateText(value, limit = EVENT_TEXT_LIMIT) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2)
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}\n… truncated ${text.length - limit} characters`
}

function messageContentText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part
      if (part?.type === 'text' && typeof part.text === 'string') return part.text
      if (typeof part?.text === 'string') return part.text
      return ''
    }).filter(Boolean).join('\n')
  }
  return ''
}

function eventMessageText(event) {
  return messageContentText(event?.message)
}

function historyMessageUpdate(message, index) {
  const role = message?.role
  const text = messageContentText(message)
  if (!text) return null
  if (role === 'assistant') {
    return {
      sessionUpdate: 'agent_message_chunk',
      content: textContent(text),
      messageId: `history-assistant-${index}`,
    }
  }
  if (role === 'user' || role === 'user-with-attachments') {
    return {
      sessionUpdate: 'user_message_chunk',
      content: textContent(text),
      messageId: `history-user-${index}`,
    }
  }
  return null
}

export function convertMessagesToHistoryUpdates(messages = []) {
  return (Array.isArray(messages) ? messages : [])
    .map((message, index) => historyMessageUpdate(message, index))
    .filter(Boolean)
}

export function toolKind(toolName = '') {
  if (/read|list|cat|show/i.test(toolName)) return 'read'
  if (/write|edit|patch|present/i.test(toolName)) return 'edit'
  if (/grep|search|find/i.test(toolName)) return 'search'
  if (/run|command|terminal|subagent/i.test(toolName)) return 'execute'
  if (/fetch|http|web/i.test(toolName)) return 'fetch'
  return 'other'
}

export function toolTitle(event) {
  const name = event?.toolName || event?.name || 'tool'
  return event?.label || `Run ${name}`
}

export function toolCallIdFromEvent(event) {
  return String(event?.toolCallId || event?.id || '')
}

function toolInput(event) {
  if (event?.args !== undefined) return event.args
  if (event?.input !== undefined) return event.input
  if (event?.params !== undefined) return event.params
  return undefined
}

function toolOutput(event) {
  if (event?.result !== undefined) return event.result
  if (event?.output !== undefined) return event.output
  if (event?.error !== undefined) return { error: event.error }
  return undefined
}

function toolContentFromOutput(output) {
  if (output === undefined) return undefined
  return [{ type: 'content', content: textContent(truncateText(output)) }]
}

export function convertEventToUpdates(event, state = {}) {
  if (!event || typeof event !== 'object') return []
  const updates = []

  if (event.type === 'message_start' || event.type === 'message_update' || event.type === 'message_end') {
    const text = eventMessageText(event)
    const messageId = String(event.message?.id || event.messageId || 'assistant')
    const previous = state.messageTextById?.get(messageId) || ''
    const chunk = text.startsWith(previous) ? text.slice(previous.length) : text
    if (chunk && event.message?.role === 'assistant') {
      state.messageTextById?.set(messageId, text)
      updates.push({
        sessionUpdate: 'agent_message_chunk',
        content: textContent(chunk),
        messageId,
      })
    }
  }

  if (event.type === 'tool_execution_start') {
    const id = toolCallIdFromEvent(event)
    if (id) {
      updates.push({
        sessionUpdate: 'tool_call',
        toolCallId: id,
        title: toolTitle(event),
        kind: toolKind(event.toolName),
        status: 'in_progress',
        rawInput: toolInput(event),
      })
    }
  }

  if (event.type === 'tool_execution_update') {
    const id = toolCallIdFromEvent(event)
    if (id) {
      updates.push({
        sessionUpdate: 'tool_call_update',
        toolCallId: id,
        status: 'in_progress',
        rawOutput: toolOutput(event),
        content: toolContentFromOutput(toolOutput(event)),
      })
    }
  }

  if (event.type === 'tool_execution_end') {
    const id = toolCallIdFromEvent(event)
    if (id) {
      const output = toolOutput(event)
      updates.push({
        sessionUpdate: 'tool_call_update',
        toolCallId: id,
        status: event.error ? 'failed' : 'completed',
        rawOutput: output,
        content: toolContentFromOutput(output),
      })
    }
  }

  if (event.type === 'tool_approval_required') {
    const id = toolCallIdFromEvent(event)
    if (id) {
      updates.push({
        sessionUpdate: 'tool_call',
        toolCallId: id,
        title: toolTitle(event),
        kind: toolKind(event.toolName),
        status: 'pending',
        rawInput: event.args,
      })
    }
  }

  if (event.type === 'title_updated' && typeof event.title === 'string') {
    updates.push({
      sessionUpdate: 'session_info_update',
      title: event.title,
      updatedAt: new Date().toISOString(),
    })
  }

  const usageForAcp = event.contextUsage
  const usedTokens = Math.max(0, Math.round(Number(usageForAcp?.inputTokens) || 0))
  const windowSize = Math.max(0, Math.round(Number(usageForAcp?.contextWindow) || 0))
  if (usedTokens > 0 && windowSize > 0) {
    updates.push({
      sessionUpdate: 'usage_update',
      used: usedTokens,
      size: windowSize,
    })
  }

  return updates
}
