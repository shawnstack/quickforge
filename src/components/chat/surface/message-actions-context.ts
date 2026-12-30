import { createContext, useContext } from 'react'
import type { WorkspaceExternalOpenTarget } from '../../workspace/workspace-api'
import type { MessageWithUsage } from '../chat-utils'
import type { RetryActionResult, TurnErrorTracker } from '../panel-decoration/turn-error-state'
import type { BotProcessOpenRequest } from '@/lib/bot-process-turn'
import type { GoalState } from '@/lib/goal'

export type { BotProcessOpenRequest } from '@/lib/bot-process-turn'

export type MessageActionsConfig = {
  readOnly: boolean
  historyActionsDisabled: boolean
  allowRollback: boolean
  allowRetry: boolean
  disableFork: boolean
  fileChanges?: boolean
  sessionTitle?: string
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
  onCopyAnswer: (text: string) => Promise<void> | void
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onEditMessageAndResend?: (messageIndex: number, text: string) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => RetryActionResult
  onForkFromMessage: (messageIndex: number) => void
  onRetryAfterError?: (errorMessage: MessageWithUsage, fallbackRetry: () => RetryActionResult) => RetryActionResult
  goal?: GoalState | null
  onOpenGoal?: () => void
  onSwitchModel?: (anchor?: HTMLElement) => void
  turnErrorTracker?: TurnErrorTracker
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
  onOpenBotProcess?: (request: BotProcessOpenRequest) => void
}

export const MessageActionsContext = createContext<MessageActionsConfig | null>(null)

/** 读取当前对话表面注入的消息动作配置；独立渲染列表未注入时返回 null。 */
export function useMessageActions(): MessageActionsConfig | null {
  return useContext(MessageActionsContext)
}
