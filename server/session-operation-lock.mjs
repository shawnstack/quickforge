const activeOperations = new Map()

/**
 * 同步抢占某会话的独占写操作槽位，消除「状态检查 -> await -> 实际写入/启动运行」
 * 之间的 TOCTOU 空窗。仅保护同进程内同一 sessionId 的互斥操作
 *（prompt / continue / rollback / rollback-turn / compact / destroy / worktree）。
 *
 * @param {string} sessionId
 * @param {string} operation
 * @returns {{ ok: true, release: () => void } | { ok: false, activeOperation: string }}
 */
export function tryAcquireSessionOperation(sessionId, operation) {
  if (!sessionId) {
    return { ok: true, release: () => {} }
  }
  const existing = activeOperations.get(sessionId)
  if (existing) {
    return { ok: false, activeOperation: existing.operation }
  }
  const token = { operation, acquiredAt: Date.now() }
  activeOperations.set(sessionId, token)
  return {
    ok: true,
    release() {
      if (activeOperations.get(sessionId) === token) {
        activeOperations.delete(sessionId)
      }
    },
  }
}

/** 返回会话当前正在进行的独占操作名，无则返回 null。 */
export function getActiveSessionOperation(sessionId) {
  return activeOperations.get(sessionId)?.operation ?? null
}

/** 判断会话当前是否处于独占写操作中。 */
export function isSessionOperationActive(sessionId) {
  return activeOperations.has(sessionId)
}

/** 构造统一的 409 冲突错误：运行类冲突沿用既有错误码，其余互斥操作返回 SESSION_WRITE_CONFLICT。 */
export function sessionOperationConflictError(activeOperation, requestedOperation = 'write') {
  const isRunOperation = activeOperation === 'prompt' || activeOperation === 'continue' || activeOperation === 'compact'
  if (requestedOperation === 'rollback' && isRunOperation) {
    return Object.assign(new Error('Generation is still running. Stop it or wait until it finishes before rolling back.'), {
      statusCode: 409,
      errorCode: 'GENERATION_STILL_RUNNING_BEFORE_ROLLBACK',
    })
  }
  if (isRunOperation) {
    return Object.assign(new Error('Generation is still running. Stop it or wait until it finishes.'), {
      statusCode: 409,
      errorCode: 'GENERATION_ALREADY_RUNNING',
    })
  }
  return Object.assign(new Error('Another operation is modifying this session. Please try again in a moment.'), {
    statusCode: 409,
    errorCode: 'SESSION_WRITE_CONFLICT',
    activeOperation,
  })
}

/** 在会话级独占写操作锁内执行异步回调，冲突时立即抛 409 并在退出时自动释放。 */
export async function withSessionOperation(sessionId, operation, fn, requestedOperation = operation) {
  const opLock = tryAcquireSessionOperation(sessionId, operation)
  if (!opLock.ok) throw sessionOperationConflictError(opLock.activeOperation, requestedOperation)
  try {
    return await fn()
  } finally {
    opLock.release()
  }
}
