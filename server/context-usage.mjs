import fs from 'node:fs'
import path from 'node:path'
import { shouldCompact } from '@earendil-works/pi-agent-core'
import { isCanonicalMcpToolName } from './mcp/tool-name.mjs'

function isConversationTextAttachmentFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false
  const resolved = path.resolve(filePath)
  const normalized = resolved.replace(/\\/g, '/').toLowerCase()
  return normalized.includes('/global/tmp/conversations/') && normalized.endsWith('.txt')
}

function safeJson(value) {
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

export const CJK_TOKEN_RATIO = 0.6
export const OTHER_CHARS_PER_TOKEN = 3.5
const ESTIMATED_IMAGE_TOKENS = 1200
const CJK_RANGES = [
  [0x1100, 0x11ff],
  [0x2e80, 0x2eff],
  [0x3040, 0x30ff],
  [0x3130, 0x318f],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa960, 0xa97f],
  [0xac00, 0xd7ff],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xffef],
  [0x20000, 0x2ffff],
  [0x30000, 0x3ffff],
]

function isCjkChar(code) {
  for (const [start, end] of CJK_RANGES) {
    if (code >= start && code <= end) return true
  }
  return false
}

/**
 * 本地 token 估算：中日韩文字按 0.6 token/字，其余按 3.5 字符/token。
 *
 * `chars / 4` 对英文散文成立，对中文低估一半以上（主流词表 1 token ≈ 1.5 个汉字，
 * cl100k 更是 1 汉字 1 token），对代码 / JSON 也低估两成（标点、引号、缩进、驼峰
 * 每个只占 1~2 字符却是独立 token，四个主流分词器一致给出约 3 字符/token）。
 * 按字符类别分别折算后，对 o200k / Qwen / DeepSeek 的中英混合与代码文本误差在
 * ±15% 内；英文散文会高估约五成，只影响更早触发压缩，不漏判。估算值在没有
 * provider usage 时作为上下文占用的兜底并参与自动压缩判定，宁可略高也不能漏判。
 */
export function estimateTextTokens(text) {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of String(text)) {
    if (isCjkChar(ch.codePointAt(0))) cjk += 1
    else other += 1
  }
  return Math.ceil(cjk * CJK_TOKEN_RATIO + other / OTHER_CHARS_PER_TOKEN)
}

function normalizeMessageForTokenEstimate(message) {
  if (!message || typeof message !== 'object') return message
  if (message.role !== 'user-with-attachments') return message

  const content = typeof message.content === 'string'
    ? [{ type: 'text', text: message.content }]
    : Array.isArray(message.content)
      ? [...message.content]
      : []

  if (Array.isArray(message.attachments)) {
    for (const attachment of message.attachments) {
      if (attachment?.type === 'image' && attachment.content) {
        content.push({ type: 'image', data: attachment.content, mimeType: attachment.mimeType })
      } else if (attachment?.type === 'document') {
        const extractedText = attachment.extractedText || (attachment.path && isConversationTextAttachmentFile(attachment.path) ? (() => {
          try { return fs.readFileSync(attachment.path, 'utf8') } catch { return '' }
        })() : '')
        if (extractedText) {
          content.push({ type: 'text', text: `\n\n[Document: ${attachment.fileName || 'Untitled'}]\n${extractedText}` })
        }
      }
    }
  }

  return { ...message, role: 'user', content }
}

function normalizeMessagesForTokenEstimate(messages) {
  return (Array.isArray(messages) ? messages : []).map(normalizeMessageForTokenEstimate)
}

function textTokens(text) {
  return estimateTextTokens(text)
}

function estimateContentTokens(content) {
  if (typeof content === 'string') return estimateTextTokens(content)
  let total = 0
  for (const block of (Array.isArray(content) ? content : [])) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text') total += estimateTextTokens(block.text)
    else if (block.type === 'thinking') total += estimateTextTokens(block.thinking)
    else if (block.type === 'toolCall') total += estimateTextTokens(block.name) + estimateTextTokens(safeJson(block.arguments))
    else if (block.type === 'image') total += ESTIMATED_IMAGE_TOKENS
  }
  return total
}

/**
 * 单条消息的本地估算，与 provider 侧的消息打包口径保持一致：按 role 取有效载荷，
 * toolCall 的 name 与 arguments 分别计入，图片按固定 token 折算。
 */
export function estimateMessageTokens(message) {
  if (!message || typeof message !== 'object') return 0
  switch (message.role) {
    case 'user':
    case 'custom':
    case 'toolResult':
      return estimateContentTokens(message.content)
    case 'assistant':
      return estimateContentTokens(message.content)
    case 'bashExecution':
      return estimateTextTokens(message.command) + estimateTextTokens(message.output)
    case 'branchSummary':
    case 'compactionSummary':
      return estimateTextTokens(message.summary)
    default:
      return 0
  }
}

function localMessagesTokens(messages) {
  return normalizeMessagesForTokenEstimate(messages).reduce((total, message) => total + estimateMessageTokens(message), 0)
}

const SKILL_TOOL_NAMES = new Set(['activate_skill', 'read_skill_resource'])
const SKILLS_CATALOG_INTRO = 'The following Agent Skills provide specialized instructions for specific tasks. Use progressive disclosure: this catalog is available now, but full skill instructions are loaded only when needed.'

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function isStructuredMcpMetadata(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && isNonEmptyString(value.serverName)
    && isNonEmptyString(value.toolName),
  )
}

function isStructuredMcpResultDetails(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.mcp === true
    && isNonEmptyString(value.server)
    && isNonEmptyString(value.tool),
  )
}

function enabledSkillNames(tools) {
  const definitions = Array.isArray(tools) ? tools : []
  const activateSkillNames = definitions
    .find((tool) => tool?.name === 'activate_skill')
    ?.parameters?.properties?.name?.enum
  const resourceSkillNames = definitions
    .find((tool) => tool?.name === 'read_skill_resource')
    ?.parameters?.properties?.skill?.enum
  const names = Array.isArray(activateSkillNames) ? activateSkillNames : resourceSkillNames
  return Array.isArray(names)
    ? names.filter(isNonEmptyString).map((name) => name.trim())
    : []
}

function xmlText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function systemSkillsCatalogTokens(systemPrompt, names) {
  if (names.length === 0 || !systemPrompt) return 0

  const catalogs = [...String(systemPrompt).matchAll(/<available_skills>[\s\S]*?<\/available_skills>/gi)]
  const catalog = catalogs.findLast((match) => (
    match[0].includes(SKILLS_CATALOG_INTRO)
    && names.every((name) => match[0].includes(`<name>${xmlText(name)}</name>`))
  ))
  return catalog ? textTokens(catalog[0]) : 0
}

function selectedToolsTokens(tools, predicate) {
  const selected = (Array.isArray(tools) ? tools : []).filter(predicate)
  return selected.length > 0 ? textTokens(safeJson(selected)) : 0
}

function sourceMessageTokens(messages, toolNames, nameFallback, resultPredicate) {
  const source = Array.isArray(messages) ? messages : []
  const toolCallIds = new Set()
  const toolCallNames = new Set()
  let total = 0

  for (const message of source) {
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue
    const toolCalls = message.content.filter((block) => {
      if (block?.type !== 'toolCall') return false
      const matches = toolNames.has(block.name) || nameFallback(block.name)
      if (matches) {
        if (isNonEmptyString(block.id)) toolCallIds.add(block.id)
        if (isNonEmptyString(block.name)) toolCallNames.add(block.name)
      }
      return matches
    })
    if (toolCalls.length > 0) total += estimateContentTokens(toolCalls)
  }

  for (const message of source) {
    if (message?.role !== 'toolResult') continue
    if (isNonEmptyString(message.toolCallId)) {
      if (toolCallIds.has(message.toolCallId)) total += estimateMessageTokens(message)
      continue
    }
    if (isNonEmptyString(message.toolName)) {
      if (toolCallNames.has(message.toolName)) total += estimateMessageTokens(message)
      continue
    }
    if (resultPredicate(message)) total += estimateMessageTokens(message)
  }

  return total
}

export function estimateContextUsage({ systemPrompt, messages, tools, model, minimumProviderUsageIndex = 0 }) {
  const contextWindow = Number(model?.contextWindow) || 0
  const normalizedMessages = normalizeMessagesForTokenEstimate(messages)
  const systemPromptTokens = textTokens(systemPrompt)
  const toolsTokens = Array.isArray(tools) && tools.length > 0 ? textTokens(safeJson(tools)) : 0
  const messagesTokens = localMessagesTokens(normalizedMessages)
  const skillNames = enabledSkillNames(tools)
  const skillsTokens = systemSkillsCatalogTokens(systemPrompt, skillNames)
    + selectedToolsTokens(tools, (tool) => skillNames.length > 0 && SKILL_TOOL_NAMES.has(tool?.name))
    + sourceMessageTokens(
      normalizedMessages,
      skillNames.length > 0 ? SKILL_TOOL_NAMES : new Set(),
      () => false,
      () => false,
    )
  const mcpToolNames = new Set((Array.isArray(tools) ? tools : [])
    .filter((tool) => isStructuredMcpMetadata(tool?.mcp) || isCanonicalMcpToolName(tool?.name))
    .map((tool) => tool.name)
    .filter(isNonEmptyString))
  const mcpTokens = selectedToolsTokens(tools, (tool) => mcpToolNames.has(tool?.name))
    + sourceMessageTokens(
      normalizedMessages,
      mcpToolNames,
      isCanonicalMcpToolName,
      (message) => isStructuredMcpResultDetails(message?.details),
    )
  const normalizedMinimumProviderUsageIndex = Math.max(0, Number(minimumProviderUsageIndex) || 0)
  const providerBaseline = lastProviderUsageBaseline(normalizedMessages, normalizedMinimumProviderUsageIndex)
  const providerUsageTokens = providerBaseline.usageTokens
  const estimatedContextTokens = systemPromptTokens + toolsTokens + messagesTokens
  const inputTokens = providerBaseline.tokens > 0
    ? providerBaseline.tokens
    : estimatedContextTokens
  const percent = contextWindow > 0 ? Math.round((inputTokens / contextWindow) * 1000) / 10 : 0
  const inputTokenSource = providerBaseline.tokens > 0 ? 'provider' : (inputTokens > 0 ? 'estimated' : 'unavailable')

  return {
    inputTokens,
    inputTokenSource,
    contextWindow,
    percent,
    breakdown: {
      systemPromptTokens,
      messagesTokens,
      toolsTokens,
      skillsTokens,
      mcpTokens,
      providerUsageTokens,
      trailingTokens: providerUsageTokens > 0
        ? providerBaseline.trailingTokens
        : messagesTokens,
    },
  }
}

/**
 * 以最近一次有效 provider usage 为基线，加上其后新增消息的本地估算。
 *
 * 与 `pi-agent-core.estimateContextTokens()` 口径一致：usage 总量取 `totalTokens`，
 * 缺失时退化为 input + output + cacheRead + cacheWrite；`stopReason` 为 aborted / error
 * 的回复不上报。`minimumIndex` 由压缩切片决定，早于该下标的 usage 属于压缩前上下文，
 * 不得当作当前基线。没有任何有效 usage 时返回 0，由调用方退回纯本地估算。
 */
function lastProviderUsageBaseline(messages, minimumIndex) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const usage = validAssistantUsage(messages[i])
    if (!usage) continue
    if (i < minimumIndex) return { tokens: 0, usageTokens: 0, trailingTokens: 0 }
    const usageTokens = Math.max(0, calculateUsageTokens(usage))
    if (usageTokens <= 0) return { tokens: 0, usageTokens: 0, trailingTokens: 0 }
    let trailingTokens = 0
    for (let j = i + 1; j < messages.length; j++) trailingTokens += estimateMessageTokens(messages[j])
    return { tokens: usageTokens + trailingTokens, usageTokens, trailingTokens }
  }
  return { tokens: 0, usageTokens: 0, trailingTokens: 0 }
}

function validAssistantUsage(message) {
  if (message?.role !== 'assistant' || !('usage' in message)) return null
  if (message.stopReason === 'aborted' || message.stopReason === 'error') return null
  const usage = message.usage
  if (!usage || calculateUsageTokens(usage) <= 0) return null
  return usage
}

function calculateUsageTokens(usage) {
  return Number(usage.totalTokens) || (Number(usage.input) || 0) + (Number(usage.output) || 0)
    + (Number(usage.cacheRead) || 0) + (Number(usage.cacheWrite) || 0)
}

/**
 * 自动压缩的用量判定。
 *
 * 「窗口是否可用」「用量是否可用」「是否超过阈值」这三个判断都属于上下文口径，
 * 因此统一收在这里、返回结构化结果，而不是各自散落成 boolean 再让调用方用
 * token 数二次推断原因——`below_threshold` 曾经就是这样把「用量未知」盖住的。
 *
 * 返回 `{ shouldCompact, reason }`，reason 取值：
 * - `missing_context_window`：当前模型没有 contextWindow，无法换算比例
 * - `unknown_usage`：占用为 0（空会话或没有任何可估算的内容），阈值不判定
 * - `below_threshold`：有数值，但没到阈值
 * - `null`：应当压缩
 *
 * 占用无论来自 provider 上报还是本地估算都参与判定：没有 usage 的服务商同样
 * 需要自动压缩，而估算对中文的误差已收窄到可接受范围。
 */
export function evaluateContextCompactionGate(usage, thresholdPercent) {
  const contextWindow = Number(usage?.contextWindow) || 0
  if (!contextWindow) return { shouldCompact: false, reason: 'missing_context_window' }

  const inputTokens = Math.max(0, Number(usage?.inputTokens) || 0)
  if (inputTokens <= 0) return { shouldCompact: false, reason: 'unknown_usage' }

  const threshold = Math.min(100, Math.max(0, Number(thresholdPercent) || 0))
  const thresholdTokens = Math.ceil(contextWindow * threshold / 100)
  const reserveTokens = Math.min(contextWindow, Math.max(0, contextWindow - thresholdTokens + 1))
  const compactNow = shouldCompact(inputTokens, contextWindow, {
    enabled: true,
    reserveTokens,
    keepRecentTokens: 0,
  })
  return { shouldCompact: compactNow, reason: compactNow ? null : 'below_threshold' }
}
