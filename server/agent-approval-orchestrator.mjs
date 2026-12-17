import { randomUUID } from 'node:crypto'
import { emitSessionEvent } from './agent-session-events.mjs'
import {
  APPROVAL_TIMEOUT_MS,
  pendingApprovals,
} from './approval-store.mjs'
import {
  ASK_TIMEOUT_MS,
  pendingAsks,
  normalizeAskQuestions,
  formatAskResult,
  formatAskBusyResult,
  formatAskNonInteractiveResult,
  enqueueAskForSession,
} from './ask-store.mjs'
import {
  notifyGoalApprovalOutcome,
  notifyGoalApprovalRequested,
  notifyGoalAskOutcome,
  notifyGoalAskRequested,
} from './goal/engine.mjs'

/**
 * Create a Promise that only resolves when the user accepts or rejects the tool call.
 * The agent loop's `await config.beforeToolCall(...)` pauses on this promise,
 * effectively freezing the agent until the user decides.
 */
export function createApprovalPromise(session, toolCallId, toolName, args, source, options = {}) {
  if (!session) return { block: true, reason: 'No active session for tool approval.' }
  return new Promise((resolve, reject) => {
    let settled = false
    const requestedAt = Date.now()
    const expiresAt = requestedAt + APPROVAL_TIMEOUT_MS
    const abortSignals = []

    const timeout = setTimeout(() => {
      if (settled) return
      cleanup()
      void notifyGoalApprovalOutcome(session, { outcome: 'timeout' })
      resolve({ block: true, reason: `Approval timeout for ${toolName}` })
    }, APPROVAL_TIMEOUT_MS)

    let onAbort = null

    const cleanup = () => {
      clearTimeout(timeout)
      if (onAbort) {
        for (const signal of abortSignals) signal.removeEventListener('abort', onAbort)
        abortSignals.length = 0
        onAbort = null
      }
      if (settled) return
      settled = true
      pendingApprovals.delete(toolCallId)
    }

    const signals = [...new Set([session.agent?.signal, options.signal].filter((signal) => signal && typeof signal.addEventListener === 'function'))]
    if (signals.length > 0) {
      onAbort = () => {
        cleanup()
        void notifyGoalApprovalOutcome(session, { outcome: 'aborted' })
        reject(new Error('Run aborted'))
      }
      for (const signal of signals) {
        if (signal.aborted) {
          cleanup()
          void notifyGoalApprovalOutcome(session, { outcome: 'aborted' })
          reject(new Error('Run aborted'))
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
        abortSignals.push(signal)
      }
    }

    const remoteTarget = session.projectContext?.remote?.type === 'ssh'
      ? {
          hostId: session.projectContext.remote.hostId,
          hostName: session.projectContext.remote.hostName,
          host: session.projectContext.remote.host,
          port: session.projectContext.remote.port,
          username: session.projectContext.remote.username,
          remotePath: session.projectContext.remote.remotePath,
        }
      : null

    pendingApprovals.set(toolCallId, {
      resolve: (approved) => {
        cleanup()
        void notifyGoalApprovalOutcome(session, { outcome: approved ? 'approved' : 'rejected' })
        resolve(approved ? undefined : { block: true, reason: `User rejected ${toolName}` })
      },
      reject: (err) => {
        cleanup()
        reject(err)
      },
      sessionId: session.sessionId,
      toolName,
      args,
      source,
      remoteTarget,
      requestedAt,
      expiresAt,
    })

    emitSessionEvent(session, {
      type: 'tool_approval_required',
      sessionId: session.sessionId,
      toolCallId,
      toolName,
      args,
      source,
      ...(remoteTarget ? { remoteTarget } : {}),
    })
    void notifyGoalApprovalRequested(session)
  })
}

/** Collect unique valid AbortSignals from the session and optional caller scope. */
function collectAbortSignals(session, extraSignal) {
  return [...new Set([session?.agent?.signal, extraSignal].filter((signal) => signal && typeof signal.addEventListener === 'function'))]
}

/** Whether the session currently runs without an interactive ask-card UI. */
function isNonInteractiveAskContext(session) {
  if (!session) return false
  if (session.interactiveAsk === false) return true
  if (session.source === 'acp' || session.source === 'scheduled') return true
  return Boolean(session.activeHeartbeat)
}

/** Build an immediate skipped ask result when an ask is aborted before activation. */
function abortedAskResult(questions) {
  return {
    content: [{ type: 'text', text: formatAskResult(questions, null, true, 'aborted') }],
    details: {
      askId: null,
      questions,
      answers: null,
      skipped: true,
      skipReason: 'aborted',
    },
  }
}

/**
 * Create a Promise that resolves when the user answers (or skips) an ask_user
 * tool call. The tool's execute blocks on this promise, pausing the agent loop
 * until the user responds.
 *
 * Only one ask per session may be visible at a time: the pending-ask projection
 * and the composer card are single-slot, so a second ask_user from the same
 * assistant message waits for the first to settle (and only then emits its own
 * `ask_user_required`) instead of overwriting it. See `enqueueAskForSession`.
 */
export function createAskUserPromise(session, toolCallId, params, options = {}) {
  const questions = normalizeAskQuestions(params)
  if (isNonInteractiveAskContext(session)) {
    return Promise.resolve({
      content: [{ type: 'text', text: formatAskNonInteractiveResult() }],
      details: {
        askId: null,
        questions,
        answers: null,
        skipped: true,
        skipReason: 'non-interactive',
      },
    })
  }
  if (!questions.length) {
    return Promise.resolve({
      content: [{ type: 'text', text: formatAskResult(questions, null, true, 'no-questions') }],
      details: { askId: null, skipped: true, skipReason: 'no-questions' },
    })
  }
  const capturedSignals = collectAbortSignals(session, options.signal)
  if (capturedSignals.some((signal) => signal.aborted)) {
    return Promise.resolve(abortedAskResult(questions))
  }
  let queuedAborted = false
  const onQueuedAbort = () => {
    queuedAborted = true
  }
  for (const signal of capturedSignals) {
    signal.addEventListener('abort', onQueuedAbort, { once: true })
  }
  const detachQueuedAbort = () => {
    for (const signal of capturedSignals) {
      signal.removeEventListener('abort', onQueuedAbort)
    }
  }
  const queued = enqueueAskForSession(session.sessionId, () => {
    detachQueuedAbort()
    if (queuedAborted || capturedSignals.some((signal) => signal.aborted)) {
      return Promise.resolve(abortedAskResult(questions))
    }
    if (
      session.goalRun
      && session.goal?.status === 'paused'
      && (session.goal.blocker === 'ask_skipped' || session.goal.blocker === 'ask_timeout')
    ) {
      return Promise.resolve(abortedAskResult(questions))
    }
    return activateAsk(session, toolCallId, questions, capturedSignals)
  })
  if (queued) return queued
  detachQueuedAbort()
  return Promise.resolve({
    content: [{ type: 'text', text: formatAskBusyResult() }],
    details: { askId: null, skipped: true, skipReason: 'busy' },
  })
}

/** Register one ask, emit it to the client and wait for the answer. */
function activateAsk(session, toolCallId, questions, capturedSignals = []) {
  const askId = randomUUID()
  return new Promise((resolve) => {
    let settled = false
    const requestedAt = Date.now()
    const expiresAt = requestedAt + ASK_TIMEOUT_MS
    const abortSignals = []

    const timeout = setTimeout(() => {
      if (settled) return
      finish({ skipped: true, reason: 'timeout' })
    }, ASK_TIMEOUT_MS)

    let onAbort = null

    const finish = (payload) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (onAbort) {
        for (const signal of abortSignals) signal.removeEventListener('abort', onAbort)
        abortSignals.length = 0
        onAbort = null
      }
      pendingAsks.delete(askId)
      const answers = payload.skipped ? null : payload.answers
      const remark = payload.skipped ? undefined : payload.remark
      void notifyGoalAskOutcome(session, { skipped: !!payload.skipped, reason: payload.reason })
      resolve({
        content: [{ type: 'text', text: formatAskResult(questions, answers, payload.skipped, payload.reason, remark) }],
        details: {
          askId,
          questions,
          answers,
          skipped: !!payload.skipped,
          ...(remark ? { remark } : {}),
          ...(payload.reason ? { skipReason: payload.reason } : {}),
        },
      })
      emitSessionEvent(session, {
        type: 'ask_user_answered',
        sessionId: session.sessionId,
        askId,
        toolCallId,
        skipped: !!payload.skipped,
        answers: answers || [],
      })
    }

    const signals = [...new Set([...capturedSignals, session.agent?.signal].filter((signal) => signal && typeof signal.addEventListener === 'function'))]
    if (signals.length > 0) {
      onAbort = () => finish({ skipped: true, reason: 'aborted' })
      for (const signal of signals) {
        if (signal.aborted) {
          finish({ skipped: true, reason: 'aborted' })
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
        abortSignals.push(signal)
      }
    }

    pendingAsks.set(askId, {
      finish: (payload) => finish(payload),
      sessionId: session.sessionId,
      toolCallId,
      questions,
      requestedAt,
      expiresAt,
    })

    emitSessionEvent(session, {
      type: 'ask_user_required',
      sessionId: session.sessionId,
      askId,
      toolCallId,
      questions,
      requestedAt,
      expiresAt,
    })
    void notifyGoalAskRequested(session)
  })
}
