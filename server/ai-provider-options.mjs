export const DEFAULT_AI_MAX_RETRIES = 3
export const DEFAULT_AI_MAX_RETRY_DELAY_MS = 60 * 1000
export const DEFAULT_AI_HTTP_TIMEOUT_MS = 2 * 60 * 1000
export const DEFAULT_AI_STREAM_IDLE_TIMEOUT_MS = 3 * 60 * 1000
export const DEFAULT_AI_STREAM_FIRST_EVENT_TIMEOUT_MS = 90 * 1000
export const DEFAULT_AI_STREAM_TOTAL_TIMEOUT_MS = 20 * 60 * 1000
export const AI_TEST_CONNECTION_TOTAL_TIMEOUT_MS = 60 * 1000
export const AI_AGENT_PROFILE_FILL_TOTAL_TIMEOUT_MS = 3 * 60 * 1000
export const AI_SCHEDULED_TASK_PARSE_TOTAL_TIMEOUT_MS = 2 * 60 * 1000
export const AI_GIT_COMMIT_MESSAGE_TOTAL_TIMEOUT_MS = 2 * 60 * 1000

export function withDefaultAiProviderOptions(options = {}) {
  return {
    maxRetries: DEFAULT_AI_MAX_RETRIES,
    timeoutMs: DEFAULT_AI_HTTP_TIMEOUT_MS,
    ...options,
  }
}
