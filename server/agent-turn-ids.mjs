import { randomUUID } from 'node:crypto'

export const sessionTurnIds = new Map()

export function currentSessionTurnId(sessionId) {
  return sessionTurnIds.get(sessionId) || null
}

/** 登记一轮并返回新 turnId（runPrompt / continueSession / goal runner 共用）。 */
export function beginSessionTurn(sessionId) {
  const turnId = randomUUID()
  sessionTurnIds.set(sessionId, turnId)
  return turnId
}

// 条件清除：仅当当前登记的还是这个 turnId（或调用方未指定）时才删除——
// goal 续行先于本轮 .finally 清理启动时不会误删新一轮的登记。
export function endSessionTurn(sessionId, turnId) {
  if (turnId === undefined || sessionTurnIds.get(sessionId) === turnId) sessionTurnIds.delete(sessionId)
}

export function clearSessionTurn(sessionId) {
  sessionTurnIds.delete(sessionId)
}
