import { lastAssistantText, messageText } from '../message-converters.mjs'

const SUBAGENT_TRACE_MESSAGES_LIMIT = 50
const SUBAGENT_TIMEOUT_LAST_MESSAGE_LIMIT = 600
const SUBAGENT_TOOL_ARGS_SUMMARY_LIMIT = 200

function formatTimeoutMinutes(timeoutMs) {
  const minutes = Number((timeoutMs / (60 * 1000)).toFixed(2))
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

/**
 * 从 subagent 消息历史提取仍在 pendingToolCalls 中的工具名（与前端
 * currentSubagentToolSummaries 相同的交集算法：assistant toolCall 块 × pending id），
 * 按出现顺序去重返回，用于超时错误摘要中的「被中断时仍在执行」。
 */
function pendingSubagentToolNames(messages, pendingToolCalls) {
  const pending = new Set(pendingToolCalls || [])
  if (pending.size === 0) return []
  const names = []
  for (const message of messages) {
    if (!message || message.role !== 'assistant' || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!block || block.type !== 'toolCall' || !pending.has(block.id)) continue
      pending.delete(block.id)
      if (typeof block.name === 'string' && block.name && !names.includes(block.name)) names.push(block.name)
    }
    if (pending.size === 0) break
  }
  return names
}

/**
 * 终止类错误正文的进度摘要分段：工具调用数、被中断时仍在执行的工具、
 * 最后一条 assistant 文本（压缩空白并截断）。details 不进入 LLM 上下文
 * （omitDetailsForLlm），错误首句摘要之后另有部分成果报告（Work done 报告，
 * 见 buildSubagentWorkReport）全量回传过程；超时与父运行中止共用。
 */
function subagentProgressSegments({ toolCalls, messages, pendingToolCalls }) {
  const segments = [`${toolCalls} tool call${toolCalls === 1 ? '' : 's'}`]
  const runningTools = pendingSubagentToolNames(messages, pendingToolCalls)
  if (runningTools.length > 0) segments.push(`still running: ${runningTools.join(', ')}`)
  const lastMessage = String(lastAssistantText(messages) || '').trim().replace(/\s+/g, ' ')
  if (lastMessage) {
    const truncated = lastMessage.length > SUBAGENT_TIMEOUT_LAST_MESSAGE_LIMIT
      ? `${lastMessage.slice(0, SUBAGENT_TIMEOUT_LAST_MESSAGE_LIMIT)}…`
      : lastMessage
    segments.push(`last assistant message: ${truncated}`)
  }
  return segments
}

/** 超时错误正文：保持既有首句不变（兼容既有断言与用户认知），其后追加进度摘要。 */
export function buildSubagentTimeoutErrorMessage(name, timeoutMs, progress) {
  return `Subagent ${name} timed out after ${formatTimeoutMinutes(timeoutMs)}. Progress before timeout: ${subagentProgressSegments(progress).join('; ')}.`
}

/** 父运行中止错误正文：首句保持既有文案，其后追加与超时同构的进度摘要。 */
export function buildSubagentAbortedErrorMessage(name, progress) {
  return `Subagent ${name} aborted with parent run. Progress before abort: ${subagentProgressSegments(progress).join('; ')}.`
}

function collapseInlineText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function summarizeToolCallArgumentValue(value) {
  if (typeof value === 'string') {
    const collapsed = collapseInlineText(value)
    const body = collapsed.length > SUBAGENT_TOOL_ARGS_SUMMARY_LIMIT
      ? `${collapsed.slice(0, SUBAGENT_TOOL_ARGS_SUMMARY_LIMIT)}…`
      : collapsed
    return `"${body}"`
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value)
  const json = collapseInlineText(JSON.stringify(value) ?? '')
  return json.length > SUBAGENT_TOOL_ARGS_SUMMARY_LIMIT ? `${json.slice(0, SUBAGENT_TOOL_ARGS_SUMMARY_LIMIT)}…` : json
}

/** 从消息历史提取工具调用单行清单（assistant toolCall 块 × 参数单行摘要）。 */
function collectSubagentToolCallLines(messages) {
  const lines = []
  for (const message of messages || []) {
    if (!message || message.role !== 'assistant' || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!block || block.type !== 'toolCall') continue
      const name = typeof block.name === 'string' && block.name ? block.name : 'tool'
      let argsText = ''
      if (block.arguments !== undefined && block.arguments !== null) {
        argsText = typeof block.arguments === 'object' && !Array.isArray(block.arguments)
          ? Object.entries(block.arguments)
            .map(([key, value]) => `${key}=${summarizeToolCallArgumentValue(value)}`)
            .join(' ')
          : summarizeToolCallArgumentValue(block.arguments)
      }
      lines.push(argsText ? `${name} ${argsText}` : name)
    }
  }
  return lines
}

/**
 * 最后一条非空 assistant 正文及其索引。成功回传时该条正文已是 toolResult content
 * 主体，部分成果报告按索引跳过它防重复（其余正文仍全量回传）。
 */
export function lastAssistantTextEntry(messages) {
  const list = Array.isArray(messages) ? messages : []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = list[index]
    if (!message || message.role !== 'assistant') continue
    const text = messageText(message)
    if (text) return { index, text }
  }
  return null
}

/** 构建 subagent 部分成果报告（工具调用清单 + 全量 assistant 正文），供父模型续接。 */
export function buildSubagentWorkReport({ name, messages, pendingToolCalls, phaseLabel, includePending = true, excludeIndex = -1 }) {
  const list = Array.isArray(messages) ? messages : []
  const sections = []
  if (includePending) {
    const running = pendingSubagentToolNames(list, pendingToolCalls)
    if (running.length > 0) sections.push(`Still running when interrupted: ${running.join(', ')}`)
  }
  const toolLines = collectSubagentToolCallLines(list)
  if (toolLines.length > 0) {
    sections.push(`Tool calls (${toolLines.length}):\n${toolLines.map((line, index) => `${index + 1}. ${line}`).join('\n')}`)
  }
  const texts = []
  list.forEach((message, index) => {
    if (index === excludeIndex || !message || message.role !== 'assistant') return
    const text = messageText(message)
    if (text) texts.push(text)
  })
  if (texts.length > 0) {
    const header = `Assistant output during the run (${texts.length} message${texts.length === 1 ? '' : 's'}):`
    sections.push(`${header}\n${texts.map((text, index) => `--- message ${index + 1} ---\n${text}`).join('\n\n')}`)
  }
  if (sections.length === 0) return ''
  return `Work done by subagent ${name} ${phaseLabel}:\n${sections.join('\n')}`
}

export function withSubagentWorkReport(base, report) {
  return report ? `${base}\n\n${report}` : base
}

/** 构建运行中实时 trace 的 details 负载，按 trace 开关控制截尾与元字段。 */
export function buildSubagentTraceDetails({
  definition,
  options,
  subagentSessionId,
  parentSessionId,
  toolCalls,
  effectiveAllowedTools,
  timeoutMs,
  runtimeDetails,
  startedAt,
  latestMessages,
  toolsForClient,
  latestPendingToolCalls,
}) {
  const messages = Array.isArray(latestMessages) ? latestMessages.slice(-SUBAGENT_TRACE_MESSAGES_LIMIT) : []
  if (options.trace === false) {
    return {
      subagent: definition.name,
      label: definition.label,
      ...(options.stepLabel ? { stepLabel: options.stepLabel } : {}),
      ...(options.workflowLabel ? { workflowLabel: options.workflowLabel } : {}),
      sessionId: subagentSessionId,
      parentSessionId,
      toolCalls,
      allowedTools: effectiveAllowedTools,
      source: definition.source,
      lifecycle: definition.lifecycle,
      profilePath: definition.filePath,
      capabilityPolicy: definition.capabilityPolicy,
      ...runtimeDetails,
      durationMs: Date.now() - startedAt,
      messages,
      tools: toolsForClient,
      pendingToolCalls: latestPendingToolCalls,
    }
  }
  return {
    subagent: definition.name,
    label: definition.label,
    ...(options.stepLabel ? { stepLabel: options.stepLabel } : {}),
    ...(options.workflowLabel ? { workflowLabel: options.workflowLabel } : {}),
    sessionId: subagentSessionId,
    parentSessionId,
    toolCalls,
    allowedTools: effectiveAllowedTools,
    timeoutMs,
    source: definition.source,
    lifecycle: definition.lifecycle,
    profilePath: definition.filePath,
    capabilityPolicy: definition.capabilityPolicy,
    ...runtimeDetails,
    durationMs: Date.now() - startedAt,
    messages,
    messagesTotal: Array.isArray(latestMessages) ? latestMessages.length : 0,
    tools: toolsForClient,
    pendingToolCalls: latestPendingToolCalls,
  }
}

/** 构建完成态或终止错误态的完整 details 负载，保留全量消息列表供 Inspector 持久化展示。 */
export function buildSubagentFinalDetails({
  definition,
  options,
  subagentSessionId,
  parentSessionId,
  toolCallId,
  includeToolCallId = false,
  toolCalls,
  effectiveAllowedTools,
  timeoutMs,
  runtimeDetails,
  startedAt,
  latestMessages,
  toolsForClient,
  latestPendingToolCalls,
  extra = {},
}) {
  return {
    subagent: definition.name,
    label: definition.label,
    ...(options.stepLabel ? { stepLabel: options.stepLabel } : {}),
    ...(options.workflowLabel ? { workflowLabel: options.workflowLabel } : {}),
    sessionId: subagentSessionId,
    parentSessionId,
    ...(includeToolCallId ? { toolCallId } : {}),
    toolCalls,
    allowedTools: effectiveAllowedTools,
    timeoutMs,
    source: definition.source,
    lifecycle: definition.lifecycle,
    profilePath: definition.filePath,
    capabilityPolicy: definition.capabilityPolicy,
    ...runtimeDetails,
    durationMs: Date.now() - startedAt,
    messages: latestMessages,
    tools: toolsForClient,
    pendingToolCalls: latestPendingToolCalls,
    ...extra,
  }
}
