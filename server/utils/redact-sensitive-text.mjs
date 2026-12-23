const SENSITIVE_TEXT_REPLACEMENTS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi, '$1[REDACTED]$3'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/g, '[REDACTED_TOKEN]'],
  [/(\bauthorization\s*:\s*bearer\s+)[^\s,;'"`()[\]{}，。、；]+/gi, '$1[REDACTED]'],
  [/(\bcookie\s*:\s*)[^\s,;'"`()[\]{}，。、；]+/gi, '$1[REDACTED]'],
  [/(["']?\b(?:api[ _-]?key|apiKey|access[ _-]?token|accessToken|refresh[ _-]?token|refreshToken|client[ _-]?secret|clientSecret|auth[ _-]?token|authToken|private[ _-]?key|privateKey|password|passwd|secret)\b["']?\s*(?:is|是|为|:|=)\s*["']?)([^\s"',;}{]{8,})/gi, '$1[REDACTED]'],
  [/((?:^|\s)[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASS|PASSWORD|AUTH|COOKIE|CREDENTIAL|PRIVATE)[A-Z0-9_]*\s*=\s*["']?)([^\s"',;}{]{8,})/g, '$1[REDACTED]'],
]

/** Mask credentials, tokens, and private keys before transcript text enters a curator prompt. */
export function redactSensitiveText(value) {
  let result = String(value ?? '')
  for (const [pattern, replacement] of SENSITIVE_TEXT_REPLACEMENTS) {
    result = result.replace(pattern, replacement)
  }
  return result
}

/** Shared by the server transcript and the in-browser single-answer export. */
export function redactExportText(value) {
  if (typeof value !== 'string') return ''
  return redactSensitiveText(value
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi, '[REDACTED]')
    .replace(/(\b(?:authorization|cookie|set-cookie)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/<(think|thinking|analysis|reasoning|system_prompt|system-reminder)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '[REDACTED]')
    .replace(/(\bbearer\s+)[\w.+/=-]+/gi, '$1[REDACTED]')
    .replace(/((?:\b[\w-]*(?:token|secret|password|passwd|api[_-]?key|credentials?)\b|密码|密钥|令牌)["']?\s*[:=：]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;<>]+)/gi, '$1[REDACTED]'))
}
