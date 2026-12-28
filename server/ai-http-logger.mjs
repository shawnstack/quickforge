import { streamSimple } from '@earendil-works/pi-ai/compat'
import {
  DEFAULT_AI_MAX_RETRIES,
  DEFAULT_AI_MAX_RETRY_DELAY_MS,
  DEFAULT_AI_STREAM_FIRST_EVENT_TIMEOUT_MS,
  DEFAULT_AI_STREAM_IDLE_TIMEOUT_MS,
  DEFAULT_AI_STREAM_TOTAL_TIMEOUT_MS,
  withDefaultAiProviderOptions,
} from './ai-provider-options.mjs'
import {
  computeModelRetryDelayMs,
  createAbortedAssistantMessage,
  createStreamAbortError,
  isEmptyDoneAssistantMessage,
  isRetryableModelError,
  MAX_EMPTY_STREAM_RETRIES,
  normalizeAiMaxRetries,
  normalizeMaxRetryDelayMs,
  notifyStreamRetry,
} from './ai-stream-retry.mjs'
import {
  combineAbortSignals,
  normalizeInternalLogContext,
  sanitizeHttpHeaders,
} from './ai-http-logger-format.mjs'
import { installAiHttpLogger, runWithAiHttpLogContext } from './ai-http-log-recorder.mjs'
import { logger } from './utils/logger.mjs'

export { installAiHttpLogger, sanitizeHttpHeaders }

export const MAX_STREAM_RETRIES = 2

function wrapStreamWithTimeouts(createStream, timeoutController, {
  idleTimeoutMs,
  firstEventTimeoutMs,
  totalTimeoutMs,
  maxStreamRetries = MAX_STREAM_RETRIES,
  maxErrorRetries = DEFAULT_AI_MAX_RETRIES,
  maxRetryDelayMs = DEFAULT_AI_MAX_RETRY_DELAY_MS,
  maxEmptyRetries = MAX_EMPTY_STREAM_RETRIES,
  onStreamRetry = null,
  parentSignal = null,
  modelInfo = null,
  provider,
  model,
  purpose,
  logContext = {},
}) {
  const startedAt = Date.now()
  const queue = []
  const waiting = []
  const retriedStreams = new WeakSet()
  const resultWaiters = new Set()
  let lastEventAt = null
  let eventCount = 0
  let idleTimer
  let totalTimer
  let retryTimer
  let settled = false
  let settledOutcome = null
  let iterationClosed = false
  let iterationStopRequested = false
  let iterationError
  let rejectTimeout
  let hasSubstantiveEvent = false
  let startPublished = false
  let streamRetries = 0
  let errorRetries = 0
  let emptyRetries = 0
  let lastRetryAttempt = 0
  let lastRetryMaxAttempts = 0
  let recoveryReported = false
  let pumpGeneration = 0
  let pendingRetryAbortPayload = null
  let parentAbortCleanup = null

  const timeoutPromise = new Promise((_, reject) => {
    rejectTimeout = reject
  })
  timeoutPromise.catch(() => {})

  let currentStream = createStream()
  let iterator = currentStream[Symbol.asyncIterator]()

  const clearTimers = () => {
    clearTimeout(idleTimer)
    clearTimeout(totalTimer)
    clearTimeout(retryTimer)
    idleTimer = undefined
    totalTimer = undefined
    retryTimer = undefined
    if (parentAbortCleanup) {
      parentAbortCleanup()
      parentAbortCleanup = null
    }
  }

  const enqueueEvent = (value) => {
    const waiter = waiting.shift()
    if (waiter) waiter.resolve({ value, done: false })
    else queue.push(value)
  }

  const closeIteration = (error) => {
    if (iterationClosed) return
    iterationClosed = true
    iterationError = error
    while (waiting.length > 0) {
      const waiter = waiting.shift()
      if (error) waiter.reject(error)
      else waiter.resolve({ value: undefined, done: true })
    }
  }

  const resolveResultWaiters = (value) => {
    settledOutcome = { kind: 'resolve', value }
    for (const waiter of resultWaiters) waiter.resolve(value)
    resultWaiters.clear()
  }

  const rejectResultWaiters = (error) => {
    settledOutcome = { kind: 'reject', error }
    for (const waiter of resultWaiters) waiter.reject(error)
    resultWaiters.clear()
  }

  const finish = (iterationFailure) => {
    if (settled) return false
    settled = true
    pendingRetryAbortPayload = null
    clearTimers()
    closeIteration(iterationFailure)
    return true
  }

  const markSettledFromResult = (value) => {
    settled = true
    pendingRetryAbortPayload = null
    clearTimers()
    if (value !== undefined && settledOutcome === null) {
      settledOutcome = { kind: 'resolve', value }
    }
  }

  const failTimeout = (timeoutType, timeoutMs) => {
    if (settled) return
    const now = Date.now()
    const elapsedMs = now - startedAt
    const lastEventAgoMs = lastEventAt === null ? null : now - lastEventAt
    const phase = eventCount === 0 ? 'waiting_for_first_event' : 'waiting_for_next_event'
    const error = new Error(`AI stream ${timeoutType} timeout after ${timeoutMs}ms`)
    if (!finish(error)) return
    logger.warn(error.message, {
      ...logContext,
      provider,
      model,
      purpose,
      timeoutType,
      timeoutMs,
      elapsedMs,
      eventCount,
      lastEventAgoMs,
      lastEventAt: lastEventAt === null ? undefined : new Date(lastEventAt).toISOString(),
      phase,
    })
    timeoutController.abort()
    iterationStopRequested = true
    if (typeof iterator.return === 'function') {
      Promise.resolve(iterator.return()).catch(() => {})
    }
    settledOutcome = { kind: 'reject', error }
    rejectTimeout(error)
  }

  const abortPendingRetry = () => {
    if (settled || retryTimer === undefined) return
    const payload = pendingRetryAbortPayload
    settled = true
    pendingRetryAbortPayload = null
    clearTimers()
    if (payload?.kind === 'reject') {
      const abortError = createStreamAbortError(parentSignal)
      closeIteration(abortError)
      rejectResultWaiters(abortError)
      return
    }
    const abortedMessage = createAbortedAssistantMessage(payload?.message, { modelInfo, provider, model })
    if (!iterationStopRequested && !iterationClosed) {
      enqueueEvent({ type: 'error', reason: 'aborted', error: abortedMessage })
    }
    closeIteration()
    resolveResultWaiters(abortedMessage)
  }

  if (parentSignal) {
    parentSignal.addEventListener('abort', abortPendingRetry, { once: true })
    parentAbortCleanup = () => parentSignal.removeEventListener('abort', abortPendingRetry)
  }

  const currentIdleDelay = () => (hasSubstantiveEvent ? idleTimeoutMs : firstEventTimeoutMs)

  const resetIdleTimer = () => {
    if (settled) return
    clearTimeout(idleTimer)
    const delay = currentIdleDelay()
    idleTimer = setTimeout(() => onIdleDeadline(delay), delay)
    idleTimer.unref?.()
  }

  const launchNextStream = () => {
    currentStream = createStream()
    iterator = currentStream[Symbol.asyncIterator]()
    lastEventAt = Date.now()
    startPump()
    resetIdleTimer()
    followCurrentStreamResult()
  }

  const onIdleDeadline = (delayMs) => {
    if (settled) return
    if (!hasSubstantiveEvent && streamRetries < maxStreamRetries && !parentSignal?.aborted) {
      swapStreamForRetry(delayMs)
      return
    }
    failTimeout('idle', delayMs)
  }

  const swapStreamForRetry = (delayMs) => {
    streamRetries += 1
    lastRetryAttempt = streamRetries
    lastRetryMaxAttempts = maxStreamRetries
    retriedStreams.add(currentStream)
    logger.warn(`AI stream idle timeout after ${delayMs}ms; retrying stream (attempt ${streamRetries}/${maxStreamRetries})`, {
      ...logContext,
      provider,
      model,
      purpose,
      timeoutMs: delayMs,
      retryAttempt: streamRetries,
    })
    pumpGeneration += 1
    if (typeof iterator.return === 'function') {
      Promise.resolve(iterator.return()).catch(() => {})
    }
    notifyStreamRetry(onStreamRetry, {
      attempt: streamRetries,
      maxAttempts: maxStreamRetries,
      timeoutMs: delayMs,
      reason: 'idle_timeout',
    })
    launchNextStream()
  }

  const scheduleErrorRetry = (stream, { reason, errorText, abortPayload, isEmpty = false }) => {
    if (settled || hasSubstantiveEvent || parentSignal?.aborted) return false
    if (stream !== currentStream || retriedStreams.has(stream) || retryTimer !== undefined) return false
    if (errorRetries >= maxErrorRetries) return false
    if (isEmpty && emptyRetries >= maxEmptyRetries) return false

    const remainingTotalMs = totalTimeoutMs - (Date.now() - startedAt)
    const delayMs = computeModelRetryDelayMs({
      attempt: errorRetries + 1,
      errorText,
      maxRetryDelayMs,
      remainingTotalMs,
    })
    if (delayMs === null) return false

    retriedStreams.add(stream)
    errorRetries += 1
    if (isEmpty) emptyRetries += 1
    lastRetryAttempt = errorRetries
    lastRetryMaxAttempts = maxErrorRetries
    pumpGeneration += 1
    clearTimeout(idleTimer)
    idleTimer = undefined
    if (typeof iterator.return === 'function') {
      Promise.resolve(iterator.return()).catch(() => {})
    }

    logger.warn(`AI stream ${reason}; retrying stream in ${delayMs}ms (attempt ${errorRetries}/${maxErrorRetries})`, {
      ...logContext,
      provider,
      model,
      purpose,
      reason,
      delayMs,
      retryAttempt: errorRetries,
      maxRetries: maxErrorRetries,
      errorMessage: errorText ? errorText.slice(0, 300) : undefined,
    })
    notifyStreamRetry(onStreamRetry, {
      attempt: errorRetries,
      maxAttempts: maxErrorRetries,
      delayMs,
      reason,
    })

    if (delayMs === 0) {
      launchNextStream()
      return true
    }

    pendingRetryAbortPayload = abortPayload
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      pendingRetryAbortPayload = null
      if (settled || parentSignal?.aborted) return
      launchNextStream()
    }, delayMs)
    retryTimer.unref?.()
    return true
  }

  const reportRecoveryIfNeeded = () => {
    if ((streamRetries > 0 || errorRetries > 0) && !recoveryReported) {
      recoveryReported = true
      notifyStreamRetry(onStreamRetry, {
        attempt: lastRetryAttempt,
        maxAttempts: lastRetryMaxAttempts,
        recovered: true,
      })
    }
  }

  const publish = (value) => {
    if (value?.type === 'start') {
      if (startPublished) return
      startPublished = true
    } else if (value?.type !== 'error') {
      reportRecoveryIfNeeded()
      hasSubstantiveEvent = true
    }
    eventCount += 1
    lastEventAt = Date.now()
    resetIdleTimer()
    enqueueEvent(value)
  }

  const maybeRetryResult = (stream, message) => {
    if (hasSubstantiveEvent) return false
    if (message?.stopReason === 'error' && isRetryableModelError(message, { model: modelInfo })) {
      return scheduleErrorRetry(stream, {
        reason: 'stream_error',
        errorText: message.errorMessage || '',
        abortPayload: { kind: 'message', message },
      })
    }
    if (isEmptyDoneAssistantMessage(message)) {
      return scheduleErrorRetry(stream, {
        reason: 'empty_response',
        errorText: 'Empty assistant response',
        abortPayload: { kind: 'message', message },
        isEmpty: true,
      })
    }
    return false
  }

  const maybeRetryException = (stream, error) => {
    if (hasSubstantiveEvent || !isRetryableModelError(error, { model: modelInfo })) return false
    return scheduleErrorRetry(stream, {
      reason: 'stream_exception',
      errorText: error?.message || String(error),
      abortPayload: { kind: 'reject', error },
    })
  }

  const followCurrentStreamResult = () => {
    if (resultWaiters.size === 0 || retryTimer !== undefined) return
    const stream = currentStream
    if (retriedStreams.has(stream)) return
    stream.result().then(
      (value) => {
        if (currentStream !== stream || retriedStreams.has(stream) || retryTimer !== undefined) return
        if (maybeRetryResult(stream, value)) return
        markSettledFromResult(value)
        resolveResultWaiters(value)
      },
      (error) => {
        if (currentStream !== stream || retriedStreams.has(stream) || retryTimer !== undefined) return
        if (maybeRetryException(stream, error)) return
        finish(error)
        rejectResultWaiters(error)
      },
    )
  }

  resetIdleTimer()
  totalTimer = setTimeout(() => failTimeout('total', totalTimeoutMs), totalTimeoutMs)
  totalTimer.unref?.()

  const startPump = () => {
    const generation = ++pumpGeneration
    const myIterator = iterator
    const myStream = currentStream
    ;(async () => {
      try {
        while (true) {
          const iteration = await myIterator.next()
          if (generation !== pumpGeneration || iterationStopRequested) return
          if (iteration.done) {
            if (retriedStreams.has(myStream) || retryTimer !== undefined || myStream !== currentStream) return
            let resolvedResult
            try {
              resolvedResult = await myStream.result()
            } catch (resultError) {
              if (generation !== pumpGeneration || retriedStreams.has(myStream) || retryTimer !== undefined) return
              if (maybeRetryException(myStream, resultError)) return
              finish(resultError)
              rejectResultWaiters(resultError)
              return
            }
            if (generation !== pumpGeneration || retriedStreams.has(myStream) || retryTimer !== undefined) return
            if (maybeRetryResult(myStream, resolvedResult)) return
            closeIteration()
            markSettledFromResult(resolvedResult)
            resolveResultWaiters(resolvedResult)
            return
          }
          const value = iteration.value
          if (value?.type === 'error' && maybeRetryResult(myStream, value.error)) return
          if (value?.type === 'done' && maybeRetryResult(myStream, value.message)) return
          publish(value)
        }
      } catch (error) {
        if (generation !== pumpGeneration) return
        if (maybeRetryException(myStream, error)) return
        finish(error)
        rejectResultWaiters(error)
      }
    })().catch(() => {})
  }

  startPump()

  return {
    result: () => Promise.race([
      new Promise((resolve, reject) => {
        if (settledOutcome) {
          if (settledOutcome.kind === 'resolve') resolve(settledOutcome.value)
          else reject(settledOutcome.error)
          return
        }
        resultWaiters.add({ resolve, reject })
        followCurrentStreamResult()
      }),
      timeoutPromise,
    ]),
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          if (queue.length > 0) return Promise.resolve({ value: queue.shift(), done: false })
          if (iterationClosed) {
            return iterationError
              ? Promise.reject(iterationError)
              : Promise.resolve({ value: undefined, done: true })
          }
          return new Promise((resolve, reject) => waiting.push({ resolve, reject }))
        },
        return: async () => {
          iterationStopRequested = true
          pumpGeneration += 1
          closeIteration()
          if (typeof iterator.return === 'function') return iterator.return()
          return { value: undefined, done: true }
        },
      }
    },
  }
}

export function streamSimpleWithAiHttpLogging(model, context, options = {}) {
  const providerOptions = withDefaultAiProviderOptions(options)
  const legacyDeadlineMs = Number.isFinite(providerOptions.deadlineMs)
    ? Math.max(1, providerOptions.deadlineMs)
    : undefined
  const idleTimeoutMs = Number.isFinite(providerOptions.idleTimeoutMs)
    ? Math.max(1, providerOptions.idleTimeoutMs)
    : legacyDeadlineMs ?? DEFAULT_AI_STREAM_IDLE_TIMEOUT_MS
  const explicitIdleConfigured = Number.isFinite(providerOptions.idleTimeoutMs) || legacyDeadlineMs !== undefined
  const firstEventTimeoutMs = Number.isFinite(providerOptions.firstEventTimeoutMs)
    ? Math.max(1, providerOptions.firstEventTimeoutMs)
    : explicitIdleConfigured ? idleTimeoutMs : DEFAULT_AI_STREAM_FIRST_EVENT_TIMEOUT_MS
  const totalTimeoutMs = Number.isFinite(providerOptions.totalTimeoutMs)
    ? Math.max(1, providerOptions.totalTimeoutMs)
    : DEFAULT_AI_STREAM_TOTAL_TIMEOUT_MS
  const maxErrorRetries = normalizeAiMaxRetries(providerOptions.maxRetries, DEFAULT_AI_MAX_RETRIES)
  const maxStreamRetries = maxErrorRetries === 0 ? 0 : MAX_STREAM_RETRIES
  const maxRetryDelayMs = normalizeMaxRetryDelayMs(providerOptions.maxRetryDelayMs, DEFAULT_AI_MAX_RETRY_DELAY_MS)
  const timeoutController = new AbortController()
  const parentSignal = providerOptions.signal ?? null
  const onStreamRetry = typeof providerOptions.onStreamRetry === 'function' ? providerOptions.onStreamRetry : null
  const logContext = normalizeInternalLogContext(providerOptions.quickforgeInternalLogContext)

  const baseOptions = { ...providerOptions, maxRetries: 0 }
  delete baseOptions.deadlineMs
  delete baseOptions.idleTimeoutMs
  delete baseOptions.firstEventTimeoutMs
  delete baseOptions.totalTimeoutMs
  delete baseOptions.onStreamRetry
  delete baseOptions.quickforgeInternalLogContext

  let attemptController = null
  const createStream = () => {
    attemptController?.abort()
    attemptController = new AbortController()
    const effectiveOptions = {
      ...baseOptions,
      signal: combineAbortSignals(parentSignal, timeoutController.signal, attemptController.signal),
    }
    return runWithAiHttpLogContext(model, effectiveOptions, () => streamSimple(model, context, effectiveOptions))
  }
  return wrapStreamWithTimeouts(createStream, timeoutController, {
    idleTimeoutMs,
    firstEventTimeoutMs,
    totalTimeoutMs,
    maxStreamRetries,
    maxErrorRetries,
    maxRetryDelayMs,
    onStreamRetry,
    parentSignal,
    modelInfo: model,
    provider: model?.provider,
    model: model?.id,
    purpose: providerOptions.metadata?.quickforgePurpose || 'chat',
    logContext,
  })
}
