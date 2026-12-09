import { createSessionQueries } from './agent-session-queries.mjs'
import { getSessionLease } from './agent-session-lease.mjs'

export {
  acquireSessionLease,
  takeOverSessionLease,
  releaseSessionLease,
  getSessionLease,
  canWriteSession,
  clearSessionLease,
} from './agent-session-lease.mjs'
export { approveToolCall, rejectToolCall, answerAsk } from './agent-approval-responses.mjs'
export { getPendingAskForSession, normalizeAskQuestions } from './ask-store.mjs'
export { persistSessionState } from './agent-persistence.mjs'
export { hasFullAccess } from './agent-access-mode.mjs'
export {
  agentEvents,
  appendAssistantErrorMessageOnce,
  markLatestAssistantProcessFinished,
  stripSplitSessionState,
} from './agent-session-events.mjs'
export { currentSessionTurnId } from './agent-turn-ids.mjs'
export { createServerTools, attachTurnIdGetter } from './agent-tool-assembly.mjs'
export { resetIdleTimer, touchSession } from './agent-idle-recycler.mjs'
export { canApplyGeneratedTitle } from './agent-run-events.mjs'
export {
  createAgent,
  destroyAgent,
  restoreAgent,
  syncSessionFromStorage,
  ensureFullyMaterialized,
  listSessions,
  shutdown,
  resetStaleTaskStatuses,
} from './agent-session-lifecycle.mjs'
export { rollbackStartIndexFromMessage, rollbackSessionMessages } from './agent-rollback.mjs'
export {
  runPrompt,
  continueSession,
  abortRun,
  abortToolCall,
  steerAgent,
  followUpAgent,
  requestSessionCompaction,
} from './agent-run-orchestration.mjs'
export {
  updateSessionTitle,
  updateSessionAccessMode,
  updateSessionYoloMode,
  updateSessionModel,
  updateSessionThinkingLevel,
  refreshAllSessionModels,
  refreshAllSessionTools,
} from './agent-session-updaters.mjs'

import { sessionGoal } from './goal/engine.mjs'
import {
  agentEvents,
  emitSessionEvent,
  messagesWithRuntimeToolExecutions,
  runtimePendingToolCalls,
  getSessionContextUsage,
} from './agent-session-events.mjs'
import { listBackgroundCommandTasks } from './tools/index.mjs'

export const { getSessionState, isSessionFileRollbackBusy, getSessionStatus, getSessionContextBudget, tryAcquireSse, isSseConnected, releaseSse, getSessionEventBus } = createSessionQueries({
  sessionGoal, messagesWithRuntimeToolExecutions, runtimePendingToolCalls, getSessionContextUsage,
  listBackgroundCommands: listBackgroundCommandTasks,
  getWriteLease: getSessionLease,
})

agentEvents.setMaxListeners(100)

import { configureGoalRunner } from './goal/engine.mjs'
import { beginSessionTurn, endSessionTurn } from './agent-turn-ids.mjs'
import { rebuildSessionTools } from './agent-tool-assembly.mjs'
import { refreshSessionRuntime } from './agent-session-lifecycle.mjs'

configureGoalRunner({
  beginTurn: beginSessionTurn,
  endTurn: endSessionTurn,
  // Goal tools only exist while the session has an active goal (legacy
  // `goal_report`, v2 `get_goal`/`create_goal`/`update_goal`), so the tool set
  // is rebuilt whenever that flips (created/confirmed/finished).
  refreshTools: (session) => rebuildSessionTools(session),
  // Goal rounds bypass runPrompt and call agent.prompt directly, so they get
  // the same turn-boundary reconciliation (model/memory/skills) injected.
  refreshRuntime: (session) => refreshSessionRuntime(session),
  syncMessages: (session) => emitSessionEvent(session, { type: 'state', ...getSessionState(session.sessionId) }),
})
