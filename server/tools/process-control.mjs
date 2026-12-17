import path from 'node:path'

function normalizeCwdForMatch(value) {
  if (!value || typeof value !== 'string') return ''
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isSameOrInsideCwd(childCwd, parentCwd) {
  const child = normalizeCwdForMatch(childCwd)
  const parent = normalizeCwdForMatch(parentCwd)
  if (!child || !parent) return false
  if (child === parent) return true
  const prefix = parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`
  return child.startsWith(prefix)
}

const runningCommands = new Map()

export function registerRunningCommand(toolCallId, stop) {
  if (!toolCallId) return
  runningCommands.set(toolCallId, stop)
}

export function unregisterRunningCommand(toolCallId) {
  if (!toolCallId) return
  runningCommands.delete(toolCallId)
}

export function abortRunningCommand(toolCallId) {
  if (!toolCallId) return false
  const stop = runningCommands.get(toolCallId)
  if (!stop) return false
  try {
    return stop('abort') !== false
  } catch {
    return false
  }
}

const backgroundTasks = new Map()
const MAX_TRACKED_BACKGROUND_TASKS = 200

export function getBackgroundTaskRecord(taskId) {
  return backgroundTasks.get(taskId)
}

/** 记录后台任务状态；超限时仅淘汰最早的已终态记录，绝不驱逐运行中任务。 */
export function rememberBackgroundTask(record) {
  backgroundTasks.set(record.taskId, record)
  if (backgroundTasks.size <= MAX_TRACKED_BACKGROUND_TASKS) return
  for (const [taskId, task] of backgroundTasks) {
    if (backgroundTasks.size <= MAX_TRACKED_BACKGROUND_TASKS) break
    if (task.status === 'running') continue
    backgroundTasks.delete(taskId)
  }
}

function publicBackgroundCommandTask(task) {
  return {
    taskId: task.taskId,
    toolCallId: task.toolCallId,
    sessionId: task.sessionId,
    command: task.command,
    description: task.description,
    outputFile: task.outputFile,
    pid: task.pid,
    startedAt: task.startedAt,
    status: task.status,
  }
}

export function listBackgroundCommandTasks(sessionId) {
  const tasks = []
  for (const task of backgroundTasks.values()) {
    if (task.status !== 'running') continue
    if (sessionId && task.sessionId !== sessionId) continue
    tasks.push(publicBackgroundCommandTask(task))
  }
  return tasks
}

/** 停止指定会话下所有运行中的后台任务，仅累计实际成功中止的数量。 */
export function stopBackgroundCommandTasksForSession(sessionId) {
  if (!sessionId) return 0
  let stopped = 0
  for (const task of backgroundTasks.values()) {
    if (task.sessionId !== sessionId || task.status !== 'running') continue
    const controlKey = task.toolCallId || task.taskId
    if (abortRunningCommand(controlKey)) stopped += 1
  }
  return stopped
}

export function stopBackgroundCommandTasksForCwd(targetCwd) {
  if (!targetCwd) return 0
  let stopped = 0
  for (const task of backgroundTasks.values()) {
    if (task.status !== 'running') continue
    if (!isSameOrInsideCwd(task.cwd, targetCwd)) continue
    const controlKey = task.toolCallId || task.taskId
    if (abortRunningCommand(controlKey)) stopped += 1
  }
  return stopped
}
