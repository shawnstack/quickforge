export type TurnErrorView = {
  retrying: boolean
  escalated: boolean
  retryCount: number
}

export type TurnErrorTracker = {
  noteRetryClicked(errorKey: string): void
  observe(hasTerminalError: boolean, streaming: boolean, errorKey: string): TurnErrorView
}

/** 错误消息的稳定键：新合成的错误消息有新 timestamp，可与被重试的旧错误区分。 */
export function turnErrorKeyOf(message: { errorMessage?: unknown; timestamp?: unknown }): string {
  const timestamp = typeof message.timestamp === 'number' ? message.timestamp : 0
  const text = typeof message.errorMessage === 'string' ? message.errorMessage : ''
  return `${timestamp}:${text}`
}

export function createTurnErrorTracker(): TurnErrorTracker {
  let retryCount = 0
  let pendingKey: string | null = null

  return {
    noteRetryClicked(errorKey) {
      retryCount += 1
      pendingKey = errorKey
    },
    observe(hasTerminalError, streaming, errorKey) {
      if (hasTerminalError) {
        if (pendingKey !== null && errorKey === pendingKey) {
          return { retrying: true, escalated: false, retryCount }
        }
        pendingKey = null
        return { retrying: false, escalated: retryCount > 0, retryCount }
      }
      if (streaming || pendingKey === null) {
        retryCount = 0
        pendingKey = null
      }
      return { retrying: false, escalated: false, retryCount }
    },
  }
}
