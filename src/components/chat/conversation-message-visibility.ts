/**
 * 展示层可见性判定：哪些 user 消息不该作为「对话气泡」出现在消息列表里。
 *
 * 只影响 DOM 渲染与会话回放，不改 `state.messages`、不改历史持久化、也不改发给
 * 模型的上下文——这些内部轮次仍要按原顺序留在数组里（goal 的轮次分隔线、
 * 后台命令的执行记录都靠它们定位）。
 */

function recordOf(message: unknown): Record<string, unknown> | null {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null
  return message as Record<string, unknown>
}

/** 只认裸 user 角色：`user-with-attachments` 是用户真实输入，永远要显示。 */
function plainUserRecord(message: unknown): Record<string, unknown> | null {
  const record = recordOf(message)
  return record?.role === 'user' ? record : null
}

function objectField(record: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = record[key]
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

/**
 * Agent 自己发起的 goal 轮次（planning / execution）。历史恢复后靠
 * `metadata.quickforgeGoalRun` 识别，所以必须能接受 JSON 往返后的普通对象。
 */
export function isGoalInternalUserMessage(message: unknown): boolean {
  const record = plainUserRecord(message)
  if (!record) return false
  const kind = objectField(record, 'metadata')?.quickforgeGoalRun
  return kind === 'execution' || kind === 'planning'
}

/** 后台命令产生的内部轮次，标记在 `details.quickforgeBackgroundCommand` 上。 */
export function isBackgroundCommandMessage(message: unknown): boolean {
  const record = plainUserRecord(message)
  if (!record) return false
  return Boolean(objectField(record, 'details')?.quickforgeBackgroundCommand)
}

/** 不属于用户真实对话的 user 消息：不渲染气泡、不参与动作装饰。 */
export function isNonConversationUserMessage(message: unknown): boolean {
  return isGoalInternalUserMessage(message) || isBackgroundCommandMessage(message)
}
