import { useState } from 'react'
import { t } from '@/lib/i18n'
import { formatBackgroundTaskDuration } from '@/lib/background-tasks-model'
import { backgroundCommandNoticeViewOf } from './background-command-notice'
import type { BackgroundCommandNoticeStatus } from './background-command-notice'
import type { AgentMessage } from './ChatTypes'
import type { AppTextKey } from '@/lib/i18n'

/**
 * 后台命令回调那一行（`run_command` 以 `run_in_background` 跑完时由服务端写入）。
 *
 * 这条消息本来就是 `messages` 里的一条：服务端拿它开一轮，模型据此去读输出文件。
 * 以前渲染层把它整行滤掉，用户只看得到工具卡和「后台任务」面板，看不到对话里
 * 「什么时候结束、哪条命令、成功没有」。
 *
 * 形态与 `BotHeartbeatMessage` 同一套：一行弱化摘要 + 可展开的原文，不占用户气泡
 * 的视觉重量。外层**必须**带 `.qf-user-message`（同心跳行/压缩行）：这条消息本身
 * 是轮次边界，过程折叠按消息行切轮——漏掉这个 class，回调之后的 assistant 输出
 * 就会被并进上一轮、折进上一轮的过程组里。装饰层（`panel-decoration/message-actions.ts`）
 * 按 `data-quickforge-background-command` 给这一行提前返回，不挂编辑/回滚/重试。
 */
export function BackgroundCommandNotice({ message, toolResult }: {
  message: AgentMessage
  /** 同 `toolCallId` 的 toolResult（服务端退出时已换成终态），缺失时降级。 */
  toolResult?: unknown
}) {
  const [open, setOpen] = useState(false)
  const view = backgroundCommandNoticeViewOf(message, toolResult)
  if (!view) return null
  const meta = [
    view.command,
    view.exitCode === undefined ? null : t('backgroundTaskExitCode', { code: view.exitCode }),
    view.durationMs === undefined ? null : formatBackgroundTaskDuration(view.durationMs),
  ].filter((value): value is string => Boolean(value))
  return (
    <div
      className="qf-user-message quickforge-background-command-notice mx-4 my-2 flex flex-col gap-1 border-l-2 border-border pl-3 text-xs text-muted-foreground"
      data-quickforge-background-command="true"
      role="note"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="quickforge-background-command-notice-status">{t(STATUS_LABEL_KEYS[view.status])}</span>
        {meta.length > 0 ? (
          <span className="min-w-0 truncate font-mono">{meta.join(' · ')}</span>
        ) : null}
        <button
          type="button"
          className="underline-offset-2 hover:underline"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t('collapse') : t('expand')}
        </button>
      </div>
      {open ? (
        <pre className="quickforge-background-command-notice-body m-0 whitespace-pre-wrap break-words font-mono">
          {view.text}
        </pre>
      ) : null}
    </div>
  )
}

const STATUS_LABEL_KEYS: Record<BackgroundCommandNoticeStatus, AppTextKey> = {
  completed: 'backgroundCommandNoticeCompleted',
  failed: 'backgroundCommandNoticeFailed',
  timed_out: 'backgroundCommandNoticeTimedOut',
  aborted: 'backgroundCommandNoticeAborted',
  unknown: 'backgroundCommandNoticeFinished',
}
