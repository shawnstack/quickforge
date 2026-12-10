import { t } from '@/lib/i18n'

export type ManualCompactionEvent = { type: string; status?: string; errorMessage?: string }

export type ManualCompactionDeps = {
  sessionId: string
  isStreaming: () => boolean
  canWrite: () => boolean
  send: (text: string) => Promise<boolean>
  addToast: (toast: { sessionId: string; title: string; status: 'idle' | 'error'; message?: string }) => void
  onChange: () => void
  startTimeoutMs?: number
}

export type ManualCompactionController = {
  isCompacting: () => boolean
  trigger: () => Promise<void>
  handleEvent: (event: ManualCompactionEvent) => void
  cleanup: () => void
}

/**
 * 上下文浮层「压缩上下文」按钮的编排：按钮本身只是替用户发一条 `/compact`，
 * 真正的压缩、对话里的命令与回执都由既有发送链路承担。
 *
 * 结算只认两件事：本次运行内收到过 `auto_compact_completed` 才算压成；
 * `agent_end` 带 error 即失败。「历史不够」既没有 completed 也不带 error，
 * 对话里已有回执，这里不再弹 toast。
 *
 * 看门狗：composer 的发送链路在「无模型 / 无 API key / 已在流式」时静默返回，
 * 既没有请求也没有 agent_end，超时未见 agent_start 即复位，避免按钮卡在「压缩中」。
 */
export function setupManualCompaction(deps: ManualCompactionDeps): ManualCompactionController {
  const startTimeoutMs = deps.startTimeoutMs ?? 8_000
  let running = false
  let completed = false
  let watchdog: ReturnType<typeof setTimeout> | undefined

  const clearWatchdog = () => {
    if (watchdog === undefined) return
    clearTimeout(watchdog)
    watchdog = undefined
  }

  const settle = () => {
    clearWatchdog()
    running = false
    deps.onChange()
  }

  const trigger = async () => {
    if (running) return
    if (deps.isStreaming() || !deps.canWrite()) return
    running = true
    completed = false
    deps.onChange()
    const accepted = await deps.send('/compact')
    if (!accepted) {
      settle()
      deps.addToast({ sessionId: deps.sessionId, title: t('contextUsageCompactFailed'), status: 'error', message: t('chatSendFailedNotAccepted') })
      return
    }
    watchdog = setTimeout(() => {
      if (!running) return
      if (deps.isStreaming()) return
      settle()
    }, startTimeoutMs)
  }

  const handleEvent = (event: ManualCompactionEvent) => {
    if (event.type === 'agent_start' && running) {
      clearWatchdog()
      return
    }
    if (event.type === 'auto_compact_completed') {
      completed = true
      return
    }
    if (event.type !== 'agent_end' || !running) return
    const failed = event.status === 'error' || Boolean(event.errorMessage)
    settle()
    if (failed) {
      deps.addToast({ sessionId: deps.sessionId, title: t('contextUsageCompactFailed'), status: 'error', message: event.errorMessage })
    } else if (completed) {
      deps.addToast({ sessionId: deps.sessionId, title: t('contextUsageCompactDone'), status: 'idle' })
    }
  }

  const cleanup = () => {
    clearWatchdog()
    running = false
  }

  return { isCompacting: () => running, trigger, handleEvent, cleanup }
}
