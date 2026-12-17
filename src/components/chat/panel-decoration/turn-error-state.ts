export type RetryActionResult = Promise<boolean | void> | boolean | void

export type TurnErrorView = {
  retrying: boolean
  escalated: boolean
  retryCount: number
}

export type TurnErrorTracker = {
  noteRetryClicked(errorKey: string): void
  cancelRetry(errorKey: string): boolean
  observe(hasTerminalError: boolean, streaming: boolean, errorKey: string): TurnErrorView
  subscribe?(listener: () => void): () => void
}

/** 错误消息的稳定键：新合成的错误消息有新 timestamp，可与被重试的旧错误区分。 */
export function turnErrorKeyOf(message: { errorMessage?: unknown; timestamp?: unknown }): string {
  const timestamp = typeof message.timestamp === 'number' ? message.timestamp : 0
  const text = typeof message.errorMessage === 'string' ? message.errorMessage : ''
  return `${timestamp}:${text}`
}

/** 判断错误消息是否携带被回滚的原始用户消息，供首条消息失败等无前置 user 行场景放行重试。 */
export function hasFailedPromptStash(message: unknown): boolean {
  return Boolean((message as { quickforgeFailedPrompt?: unknown } | null | undefined)?.quickforgeFailedPrompt)
}

/** 执行错误行重试，并在同步/异步返回 false 或抛错时回调回滚重试中状态。 */
export function runTurnErrorRetry(
  invoke: () => RetryActionResult,
  onFailed: () => void,
): void {
  let outcome: RetryActionResult
  try {
    outcome = invoke()
  } catch {
    onFailed()
    return
  }
  if (outcome === false) {
    onFailed()
    return
  }
  if (outcome && typeof (outcome as PromiseLike<boolean | void>).then === 'function') {
    void Promise.resolve(outcome).then(
      (result) => {
        if (result === false) onFailed()
      },
      () => {
        onFailed()
      },
    )
  }
}

/** 跟踪单面板内的终态错误重试计数、过渡态与升级提示，流式期间保留计数直至成功结束。 */
export function createTurnErrorTracker(): TurnErrorTracker {
  let retryCount = 0
  let pendingKey: string | null = null
  let sawStreamingAfterRetry = false
  const listeners = new Set<() => void>()

  return {
    noteRetryClicked(errorKey) {
      if (pendingKey === errorKey && !sawStreamingAfterRetry) return
      retryCount += 1
      pendingKey = errorKey
      sawStreamingAfterRetry = false
    },
    cancelRetry(errorKey) {
      if (pendingKey !== errorKey) return false
      retryCount = Math.max(0, retryCount - 1)
      pendingKey = null
      sawStreamingAfterRetry = false
      listeners.forEach((listener) => listener())
      return true
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    observe(hasTerminalError, streaming, errorKey) {
      if (hasTerminalError) {
        if (pendingKey !== null && errorKey === pendingKey) {
          if (streaming) {
            sawStreamingAfterRetry = true
            return { retrying: true, escalated: false, retryCount }
          }
          if (!sawStreamingAfterRetry) {
            return { retrying: true, escalated: false, retryCount }
          }
        }
        pendingKey = null
        sawStreamingAfterRetry = false
        return { retrying: false, escalated: retryCount > 0, retryCount }
      }
      if (streaming) {
        if (pendingKey !== null) {
          sawStreamingAfterRetry = true
          return { retrying: false, escalated: false, retryCount }
        }
        retryCount = 0
        sawStreamingAfterRetry = false
        return { retrying: false, escalated: false, retryCount: 0 }
      }
      if (pendingKey === null || sawStreamingAfterRetry) {
        retryCount = 0
        pendingKey = null
        sawStreamingAfterRetry = false
      }
      return { retrying: false, escalated: false, retryCount }
    },
  }
}
