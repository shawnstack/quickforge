import { t } from '@/lib/i18n'

export type TurnErrorTone = 'warn' | 'danger'

export type TurnErrorKind =
  | 'timeout'
  | 'stream'
  | 'network'
  | 'rate-limit'
  | 'auth'
  | 'quota'
  | 'context-limit'
  | 'server'
  | 'aborted'
  | 'unknown'

export type TurnErrorDescriptor = {
  kind: TurnErrorKind
  tone: TurnErrorTone
  title: string
  summary: string
  hint?: string
  code?: string
  preferSwitchModel?: boolean
  primarySwitchModel?: boolean
  retryLabelKey: 'retry' | 'errorRetryLater'
  recognized: boolean
}

type KnownErrorRule = {
  pattern: RegExp
  translate: (match: RegExpMatchArray) => string
}

const COMPACT_SUMMARY_MAX_LENGTH = 76

/** 将毫秒时长格式化为更易读的本地化时间文本（如 180000ms -> 3 分钟 / 3m）。 */
export function formatErrorDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) {
    return t('errorDurationMs', { ms: String(Math.max(0, Math.round(ms))) })
  }
  const totalSeconds = Math.round(ms / 1000)
  if (totalSeconds < 60) {
    return t('errorDurationSeconds', { seconds: String(totalSeconds) })
  }
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (seconds === 0) {
    return t('errorDurationMinutes', { minutes: String(minutes) })
  }
  return t('errorDurationMinutesSeconds', { minutes: String(minutes), seconds: String(seconds) })
}

const KNOWN_ERROR_RULES: KnownErrorRule[] = [
  { pattern: /^request was aborted\.?$/i, translate: () => t('errorRequestAborted') },
  {
    pattern: /^ai stream idle timeout after (\d+)ms\.?$/i,
    translate: (match) => t('errorAiStreamIdleTimeout', { duration: formatErrorDuration(Number(match[1])) }),
  },
  {
    pattern: /^ai stream total timeout after (\d+)ms\.?$/i,
    translate: (match) => t('errorAiStreamTotalTimeout', { duration: formatErrorDuration(Number(match[1])) }),
  },
  { pattern: /^anthropic stream ended before message_stop\.?$/i, translate: () => t('errorAnthropicStreamEnded') },
  { pattern: /^stream ended without finish_reason\.?$/i, translate: () => t('errorStreamNoFinishReason') },
  { pattern: /^fetch failed\.?$/i, translate: () => t('errorFetchFailed') },
  { pattern: /^failed to send prompt: http (\d+)\.?$/i, translate: (match) => t('errorSendPromptHttp', { status: match[1] }) },
]

/** 将已知传输/流层固定英文报错翻译为当前界面语言，未知动态错误保持原文。 */
export function translateErrorMessage(message: string | undefined | null): string {
  if (typeof message !== 'string') return ''
  const trimmed = message.trim()
  if (!trimmed) return message
  for (const rule of KNOWN_ERROR_RULES) {
    const match = trimmed.match(rule.pattern)
    if (match) return rule.translate(match)
  }
  return message
}

function extractCompactSummary(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? raw.trim()
  const cleaned = firstLine.replace(/^(?:error|exception)\s*:\s*/i, '')
  if (cleaned.length <= COMPACT_SUMMARY_MAX_LENGTH) return cleaned
  return `${cleaned.slice(0, COMPACT_SUMMARY_MAX_LENGTH - 1).trimEnd()}…`
}

function extractHttpStatus(raw: string, pattern: RegExp): string | undefined {
  const match = raw.match(pattern)
  return match?.[1] ? `HTTP ${match[1]}` : undefined
}

/** 将原始错误文本解析为带语义分级、简洁结论、操作倾向与错误码的结构化描述，供错误行渲染。 */
export function describeTurnError(message: string | undefined | null): TurnErrorDescriptor {
  const trimmed = typeof message === 'string' ? message.trim() : ''
  if (!trimmed) {
    return {
      kind: 'unknown',
      tone: 'danger',
      title: t('errorLinePrefix'),
      summary: '',
      retryLabelKey: 'retry',
      recognized: false,
    }
  }

  const idleMatch = trimmed.match(/^ai stream idle timeout after (\d+)ms\.?$/i)
  if (idleMatch) {
    return {
      kind: 'timeout',
      tone: 'warn',
      title: t('errorTitleTimeout'),
      summary: t('errorSummaryIdleTimeout', { duration: formatErrorDuration(Number(idleMatch[1])) }),
      hint: t('errorHintTimeout'),
      code: 'IDLE_TIMEOUT',
      preferSwitchModel: true,
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  const totalMatch = trimmed.match(/^ai stream total timeout after (\d+)ms\.?$/i)
  if (totalMatch) {
    return {
      kind: 'timeout',
      tone: 'warn',
      title: t('errorTitleTotalTimeout'),
      summary: t('errorSummaryTotalTimeout', { duration: formatErrorDuration(Number(totalMatch[1])) }),
      hint: t('errorHintTimeout'),
      code: 'TOTAL_TIMEOUT',
      preferSwitchModel: true,
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (
    /^anthropic stream ended before message_stop\.?$/i.test(trimmed)
    || /^stream ended without finish_reason\.?$/i.test(trimmed)
  ) {
    return {
      kind: 'stream',
      tone: 'warn',
      title: t('errorTitleStreamInterrupted'),
      summary: t('errorSummaryStreamInterrupted'),
      hint: t('errorHintStreamInterrupted'),
      code: 'STREAM_EOF',
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (/^request was aborted\.?$/i.test(trimmed)) {
    return {
      kind: 'aborted',
      tone: 'warn',
      title: t('errorTitleAborted'),
      summary: t('errorSummaryAborted'),
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (/context[_\s-]?length[_\s-]?exceeded|maximum context length|prompt is too long|too many tokens|context window/i.test(trimmed)) {
    return {
      kind: 'context-limit',
      tone: 'danger',
      title: t('errorTitleContextLimit'),
      summary: t('errorSummaryContextLimit'),
      hint: t('errorHintContextLimit'),
      code: 'CONTEXT_LIMIT',
      preferSwitchModel: true,
      primarySwitchModel: true,
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (/\b40[13]\b|unauthorized|invalid[_\s-]?api[_\s-]?key|incorrect api key|authentication[_\s-]?error|permission[_\s-]?denied|invalid x-api-key/i.test(trimmed)) {
    return {
      kind: 'auth',
      tone: 'danger',
      title: t('errorTitleAuth'),
      summary: t('errorSummaryAuth'),
      hint: t('errorHintAuth'),
      code: extractHttpStatus(trimmed, /\b(40[13])\b/) ?? 'AUTH',
      preferSwitchModel: true,
      primarySwitchModel: true,
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (/\b402\b|payment required|insufficient[_\s-]?(quota|balance|credits)|credit balance.*too low|exceeded your current quota/i.test(trimmed)) {
    return {
      kind: 'quota',
      tone: 'danger',
      title: t('errorTitleQuota'),
      summary: t('errorSummaryQuota'),
      hint: t('errorHintQuota'),
      code: extractHttpStatus(trimmed, /\b(402)\b/) ?? 'QUOTA',
      preferSwitchModel: true,
      primarySwitchModel: true,
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (/\b429\b|rate[_\s-]?limit|too many requests|tokens per min|requests per min/i.test(trimmed)) {
    return {
      kind: 'rate-limit',
      tone: 'warn',
      title: t('errorTitleRateLimit'),
      summary: t('errorSummaryRateLimit'),
      hint: t('errorHintRateLimit'),
      code: 'HTTP 429',
      preferSwitchModel: true,
      retryLabelKey: 'errorRetryLater',
      recognized: true,
    }
  }

  const sendHttpMatch = trimmed.match(/^failed to send prompt: http (\d+)\.?$/i)
  if (
    sendHttpMatch
    || /\b(500|502|503|504|529)\b|overloaded|service unavailable|bad gateway|internal server error/i.test(trimmed)
  ) {
    const status = sendHttpMatch?.[1] ?? trimmed.match(/\b(500|502|503|504|529)\b/)?.[1]
    return {
      kind: 'server',
      tone: 'warn',
      title: t('errorTitleServer'),
      summary: t('errorSummaryServer'),
      hint: t('errorHintServer'),
      code: status ? `HTTP ${status}` : 'UPSTREAM',
      preferSwitchModel: true,
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  if (/fetch failed|econnreset|econnrefused|enotfound|etimedout|socket hang up|network error|getaddrinfo|certificate|err_proxy|err_connection/i.test(trimmed)) {
    return {
      kind: 'network',
      tone: 'warn',
      title: t('errorTitleNetwork'),
      summary: t('errorSummaryNetwork'),
      hint: t('errorHintNetwork'),
      code: 'NETWORK',
      retryLabelKey: 'retry',
      recognized: true,
    }
  }

  return {
    kind: 'unknown',
    tone: 'danger',
    title: t('errorLinePrefix'),
    summary: extractCompactSummary(trimmed),
    retryLabelKey: 'retry',
    recognized: false,
  }
}
