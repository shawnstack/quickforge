/**
 * 后台命令回调那一行的数据投影。
 *
 * 契约来自 `server/agent-background-commands.mjs`：进程退出时服务端写一条
 * `role: 'user'` 的消息，`details.quickforgeBackgroundCommand` 上带
 * `{ taskId, toolCallId, outputFile, status }`，正文是给模型看的
 * `<task-notification>` 原文。这条消息一直都在 `messages` 里（它本身是轮次边界），
 * 以前只是被渲染层整行滤掉，界面上完全看不到；现在由 `BackgroundCommandNotice`
 * 渲染成一行系统提示。
 *
 * 命令名 / 退出码 / 耗时优先取同 `toolCallId` 的 toolResult：服务端退出时会把
 * 原来那条 `toolResult` 原地换成终态（`settleBackgroundCommandToolResult`），
 * 那里带着结构化字段。会话被压缩或窗口裁剪掉 toolResult 时退回通知自带的
 * `status`，这一行至少要能说清「结束了、成功还是失败」。
 */

export type BackgroundCommandNoticeDetails = {
  taskId?: string
  toolCallId?: string
  outputFile?: string
  status?: string
}

export type BackgroundCommandNoticeStatus = 'completed' | 'failed' | 'timed_out' | 'aborted' | 'unknown'

export type BackgroundCommandNoticeView = {
  status: BackgroundCommandNoticeStatus
  command?: string
  description?: string
  exitCode?: number
  durationMs?: number
  outputFile?: string
  /** 服务端原文（`<task-notification>…`），展开时显示。 */
  text: string
}

type MessageRecord = Record<string, unknown>

function recordOf(value: unknown): MessageRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as MessageRecord
}

function readString(source: MessageRecord, key: string): string | undefined {
  const value = source[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function readNumber(source: MessageRecord, key: string): number | undefined {
  const value = source[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * 读取 `details.quickforgeBackgroundCommand`（不是后台命令回调则返回 null）。
 *
 * 只认裸 `user` 角色：真实用户输入永远不会带这个标记，但界面判定统一由
 * `conversation-message-visibility.ts` 负责，这里保持同一口径。
 */
export function backgroundCommandNoticeDetailsOf(message: unknown): BackgroundCommandNoticeDetails | null {
  const record = recordOf(message)
  if (record?.role !== 'user') return null
  const details = recordOf(record.details)?.quickforgeBackgroundCommand
  const notice = recordOf(details)
  if (!notice) return null
  return {
    taskId: readString(notice, 'taskId'),
    toolCallId: readString(notice, 'toolCallId'),
    outputFile: readString(notice, 'outputFile'),
    status: readString(notice, 'status'),
  }
}

/** 通知正文（服务端原文）。展开时原样显示，不做 Markdown 解析。 */
export function backgroundCommandNoticeTextOf(message: unknown): string {
  const content = recordOf(message)?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (recordOf(part)?.type === 'text' ? String(recordOf(part)?.text ?? '') : ''))
    .filter((text) => text !== '')
    .join('\n')
}

function statusFromServerField(value: string | undefined): BackgroundCommandNoticeStatus | null {
  if (value === 'completed' || value === 'failed' || value === 'timed_out' || value === 'aborted') return value
  return null
}

function statusFromToolResult(details: MessageRecord): BackgroundCommandNoticeStatus | null {
  if (details.timedOut === true) return 'timed_out'
  if (details.aborted === true) return 'aborted'
  const code = readNumber(details, 'code')
  if (code === undefined) return null
  return code === 0 ? 'completed' : 'failed'
}

/**
 * 一行摘要所需的全部字段（`message` 不是后台命令回调时返回 null）。
 *
 * `toolResult` 传同 `toolCallId` 的那条消息，缺失时按只有通知正文的情况降级。
 */
export function backgroundCommandNoticeViewOf(
  message: unknown,
  toolResult?: unknown,
): BackgroundCommandNoticeView | null {
  const details = backgroundCommandNoticeDetailsOf(message)
  if (!details) return null
  const resultDetails = recordOf(recordOf(toolResult)?.details) ?? {}
  const status = statusFromServerField(details.status)
    ?? statusFromToolResult(resultDetails)
    ?? 'unknown'
  return {
    status,
    command: readString(resultDetails, 'command'),
    description: readString(resultDetails, 'description'),
    exitCode: readNumber(resultDetails, 'code'),
    durationMs: readNumber(resultDetails, 'durationMs'),
    outputFile: details.outputFile ?? readString(resultDetails, 'outputFile'),
    text: backgroundCommandNoticeTextOf(message),
  }
}
