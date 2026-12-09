export const REASONING_FIELDS = ['reasoning_content', 'reasoning', 'reasoning_text']

export function isDeepSeekThinkingModel(model) {
  if (!model) return false
  const provider = String(model.provider ?? '').toLowerCase()
  const baseUrl = String(model.baseUrl ?? '').toLowerCase()
  const modelId = String(model.id ?? '').toLowerCase()
  return (
    modelId.includes('deepseek-v4') &&
    (provider.includes('deepseek') ||
      baseUrl.includes('api.deepseek.com') ||
      baseUrl.includes('deepseek.com'))
  )
}

export function restoreReasoningContentInPayload(payload, messages, model) {
  if (!isDeepSeekThinkingModel(model)) return
  if (!payload?.messages || !Array.isArray(payload.messages)) return

  const payloadMessages = payload.messages

  for (let i = payloadMessages.length - 1; i >= 0; i--) {
    const msg = payloadMessages[i]
    if (!msg || typeof msg !== 'object' || msg.role !== 'assistant') continue
    if (msg.reasoning_content || msg.reasoning || msg.reasoning_text) break // already has reasoning — stop

    const assistantIndex = payloadMessages.slice(0, i + 1).filter((m) => m && typeof m === 'object' && m.role === 'assistant').length - 1
    const agentAssistants = messages.filter((m) => m.role === 'assistant')
    const cached = agentAssistants[assistantIndex]
    if (!cached) break

    for (const field of REASONING_FIELDS) {
      if (cached[field]) {
        msg[field] = cached[field]
        break
      }
    }
    break // Only patch the first (last-in-payload) assistant missing reasoning
  }
}
