import { isBackgroundCommandMessage, isGoalInternalUserMessage as isGoalInternalUserMessageShared } from '../conversation-message-visibility'

/** Presentation only: keep internal turns in history, model context and DOM ordering. */
export function isGoalInternalUserMessage(message: unknown): boolean {
  return isGoalInternalUserMessageShared(message) || isBackgroundCommandMessage(message)
}

export function syncGoalInternalMessage(element: HTMLElement, message: unknown): boolean {
  const internal = isGoalInternalUserMessage(message)
  element.classList.toggle('quickforge-goal-internal-user-message', internal)
  return internal
}
