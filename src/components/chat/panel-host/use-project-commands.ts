import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { CustomCommandSummary } from '../chat-utils'
import type { ChatDecorateMode } from '../panel-decoration/decorate-scheduler'

/**
 * 同步任务启动器可见状态、Slash 目录项目上下文以及项目自定义命令列表。
 */
export function useProjectCommands(params: {
  projectId?: string
  revision: number
  commandsEnabled: boolean
  taskLauncherVisible: boolean
  onTaskLauncherDismiss?: () => void
  scheduleDecorateRef: { current: ((mode?: ChatDecorateMode) => void) | null }
}) {
  const {
    projectId,
    revision,
    commandsEnabled,
    taskLauncherVisible,
    onTaskLauncherDismiss,
    scheduleDecorateRef,
  } = params
  const customCommandsRef = useRef<CustomCommandSummary[]>([])
  const taskLauncherStateRef = useRef({ visible: taskLauncherVisible, dismiss: onTaskLauncherDismiss })

  useLayoutEffect(() => {
    taskLauncherStateRef.current = { visible: taskLauncherVisible, dismiss: onTaskLauncherDismiss }
    scheduleDecorateRef.current?.()
  }, [taskLauncherVisible, onTaskLauncherDismiss, scheduleDecorateRef])

  const slashCatalogProjectIdRef = useRef<string | undefined>(projectId)

  useEffect(() => {
    slashCatalogProjectIdRef.current = projectId
  }, [projectId])

  useEffect(() => {
    let disposed = false

    if (!commandsEnabled || !projectId) {
      customCommandsRef.current = []
      return () => { disposed = true }
    }

    fetch(`/api/project/commands?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : { commands: [] })
      .then((payload: { commands?: CustomCommandSummary[] }) => {
        if (disposed) return
        customCommandsRef.current = Array.isArray(payload.commands) ? payload.commands : []
        scheduleDecorateRef.current?.()
      })
      .catch(() => {
        if (!disposed) {
          customCommandsRef.current = []
          scheduleDecorateRef.current?.()
        }
      })

    return () => { disposed = true }
  }, [projectId, revision, commandsEnabled, scheduleDecorateRef])

  return useMemo(() => ({
    customCommandsRef,
    taskLauncherStateRef,
    slashCatalogProjectIdRef,
  }), [])
}
