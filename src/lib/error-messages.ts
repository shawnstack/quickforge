import { t } from '@/lib/i18n'

type KnownErrorRule = {
  pattern: RegExp
  translate: (match: RegExpMatchArray) => string
}

const KNOWN_ERROR_RULES: KnownErrorRule[] = [
  { pattern: /^request was aborted\.?$/i, translate: () => t('errorRequestAborted') },
  { pattern: /^ai stream idle timeout after (\d+)ms\.?$/i, translate: (match) => t('errorAiStreamIdleTimeout', { ms: match[1] }) },
  { pattern: /^ai stream total timeout after (\d+)ms\.?$/i, translate: (match) => t('errorAiStreamTotalTimeout', { ms: match[1] }) },
  { pattern: /^anthropic stream ended before message_stop\.?$/i, translate: () => t('errorAnthropicStreamEnded') },
  { pattern: /^stream ended without finish_reason\.?$/i, translate: () => t('errorStreamNoFinishReason') },
  { pattern: /^fetch failed\.?$/i, translate: () => t('errorFetchFailed') },
  { pattern: /^failed to send prompt: http (\d+)\.?$/i, translate: (match) => t('errorSendPromptHttp', { status: match[1] }) },
]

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
