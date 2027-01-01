import { agentSessions } from './agent-session-store.mjs'
import { isSessionFileRollbackBusy } from './agent-manager.mjs'
import { normalizeReflection, patchBotRecord, requireBotRecord } from './bots.mjs'
import { reflecting, reflectionBusy, withReflection } from './bot-reflection-activity.mjs'
import { beginReflectionRun, markReflectionRestored } from './bot-reflection-timeline.mjs'
import {
  digest,
  invalidReflection,
  listReflectionReports,
  reflectionDirectory,
  restoreReflection,
  saveReflectionReport,
} from './bot-reflection-reports.mjs'
import { collectReflectionSource } from './bot-reflection-source.mjs'
import { analyzeReflection } from './bot-reflection-analyzer.mjs'
import { extractSafeReflectionDiagnostics } from './bot-reflection-prompt.mjs'
import {
  captureWorkspaceSnapshot,
  diffWorkspaceSnapshot,
  removeWorkspaceSnapshot,
  restoreWorkspaceSnapshot,
} from './bot-reflection-snapshot.mjs'
import { logger } from './utils/logger.mjs'

export function nextReflectionAt(time, from = Date.now()) {
  const [hours, minutes] = time.split(':').map(Number)
  const next = new Date(from)
  next.setHours(hours, minutes, 0, 0)
  if (next.getTime() <= from) {
    next.setDate(next.getDate() + 1)
    next.setHours(hours, minutes, 0, 0)
  }
  return next.toISOString()
}

export function reflectionDue(bot, now = Date.now()) {
  const { enabled, nextRunAt } = normalizeReflection(bot.reflection)
  return enabled && (!Number.isFinite(Date.parse(nextRunAt)) || Date.parse(nextRunAt) <= now)
}

function assertIdle(bot, signal) {
  signal.throwIfAborted()
  if (!bot.sessionId) return
  const session = agentSessions.get(bot.sessionId)
  if (isSessionFileRollbackBusy(bot.sessionId) || session?.activePromptPromise || session?.autoCompacting
    || session?.botTurnCompacting || session?.goalRun || session?.goalRunSettling) throw reflectionBusy()
}

export async function reflectionState(id, cursor) {
  const bot = await requireBotRecord(id)
  const { enabled, time, mode, nextRunAt, lastRunAt, lastStatus, revision } = bot.reflection
  return {
    settings: { enabled, time, mode, nextRunAt, lastRunAt, lastStatus, revision },
    running: reflecting(id),
    ...await listReflectionReports(bot, cursor),
  }
}

export async function configureReflection(id, patch) {
  if (!patch || !Number.isSafeInteger(patch.revision) || Object.keys(patch).some(key => !['time', 'enabled', 'mode', 'revision'].includes(key))
    || (patch.enabled !== undefined && typeof patch.enabled !== 'boolean')
    || (patch.mode !== undefined && !['safe', 'review'].includes(patch.mode))
    || (patch.time !== undefined && normalizeReflection(patch).time !== patch.time)) throw invalidReflection('自省设置无效。')
  await withReflection(await requireBotRecord(id), () => patchBotRecord(id, current => {
    const old = current.reflection
    if (old.revision !== patch.revision) throw invalidReflection('自省设置已更新，请刷新。', 409)
    const settings = { ...old, ...patch, revision: old.revision + 1 }
    if (!settings.enabled) settings.nextRunAt = null
    else if (!old.enabled || settings.time !== old.time || !old.nextRunAt) settings.nextRunAt = nextReflectionAt(settings.time)
    return { reflection: settings }
  }))
}

function ensureSameBot(bot, current) {
  if (bot.createdAt !== current.createdAt || bot.workspacePath !== current.workspacePath || bot.sessionId !== current.sessionId
    || bot.reflection.revision !== current.reflection.revision) throw reflectionBusy()
}

async function recordCheck(bot, status, changes = {}) {
  const now = Date.now()
  await patchBotRecord(bot.id, current => {
    ensureSameBot(bot, current)
    const { enabled, time } = current.reflection
    return { reflection: {
      ...changes, lastStatus: status, lastRunAt: new Date(now).toISOString(),
      nextRunAt: enabled ? nextReflectionAt(time, now) : null,
    } }
  })
}

function fingerprint(source) {
  return digest(JSON.stringify(source))
}

async function rollbackAbandonedSnapshot(bot, reflectionDir, runId, snapshot) {
  if (!snapshot) return
  try {
    const { changes } = await diffWorkspaceSnapshot(bot, snapshot)
    if (changes.length > 0) {
      await restoreWorkspaceSnapshot(bot, reflectionDir, runId, changes, { force: true })
    }
  } catch (rollbackError) {
    logger.warn('Bot reflection rollback after interruption/failure failed', {
      botId: bot.id,
      runId,
      message: rollbackError?.message || String(rollbackError),
    })
  } finally {
    await removeWorkspaceSnapshot(reflectionDir, runId)
  }
}

export async function runReflection(id, { manual = false, analyze = analyzeReflection } = {}) {
  const initial = await requireBotRecord(id)
  if (initial.sessionId && !initial.sessionId.startsWith(`bot-${initial.id}-`)) throw invalidReflection('当前会话与 Bot 不匹配。', 409)
  return withReflection(initial, async signal => {
    const bot = await requireBotRecord(id)
    ensureSameBot(initial, bot)
    const settings = bot.reflection
    if (!manual && !reflectionDue(bot)) return
    const guard = () => assertIdle(bot, signal)
    guard()
    if (!manual && !Number.isFinite(Date.parse(settings.nextRunAt))) {
      await patchBotRecord(id, { reflection: { nextRunAt: nextReflectionAt(settings.time) } })
      return
    }
    const due = new Date(settings.nextRunAt)
    const sunday = new Date(due)
    sunday.setDate(due.getDate() + (7 - due.getDay()) % 7)
    const depth = manual || sunday.getTime() <= Date.now() ? 'deep' : 'light'
    const trigger = manual ? 'manual' : 'scheduled'
    const startedAt = Date.now()
    const run = beginReflectionRun(bot, depth, trigger)
    const refDir = reflectionDirectory(bot)
    let snapshot = null
    let enteredOrganize = false
    let currentStage = 'collect'

    try {
      const source = await collectReflectionSource(bot)
      guard()
      run.advance('compare', {
        messageCount: source.messages.length, scriptCount: source.scripts.length,
        duplicateCount: source.scripts.filter(script => script.duplicateOf).length,
        limited: source.limited,
      })
      const key = fingerprint(source)
      const nothing = !source.memory?.trim() && !source.heartbeat && !source.worklog && !source.messages.length && !source.scripts.length && !source.heartbeatState.lastError
      if (nothing || (!manual && key === settings.fingerprint)) {
        await recordCheck(bot, 'unchanged')
        await run.finish('unchanged')
        return
      }
      const prior = (await listReflectionReports(bot)).reports[0]
      const previous = prior?.summary ?? null
      const followUp = prior ? { status: prior.snapshot?.status ?? prior.proposal?.status ?? null, lessons: prior.findings.lessons, tasks: prior.findings.tasks } : null
      guard()

      if (settings.mode !== 'review') {
        currentStage = 'snapshot'
        snapshot = await captureWorkspaceSnapshot(bot, refDir, run.id)
      }
      guard()

      currentStage = 'analyze'
      run.advance('analyze')
      const analysis = await analyze(bot, source, {
        depth,
        mode: settings.mode,
        signal,
        previous,
        followUp,
        onProgress: (info) => {
          if (info?.stage === 'organize' && !enteredOrganize) {
            enteredOrganize = true
            run.advance('organize', { toolCallCount: info.toolCalls })
          }
        },
      })
      guard()
      ensureSameBot(bot, await requireBotRecord(id))

      if (!enteredOrganize) {
        enteredOrganize = true
        run.advance('organize', { toolCallCount: Number.isFinite(analysis?.toolCalls) ? analysis.toolCalls : 0 })
      }

      currentStage = 'diff'
      const { changes: workspaceChanges, memoryChange } = snapshot
        ? await diffWorkspaceSnapshot(bot, snapshot)
        : { changes: [], memoryChange: null }

      currentStage = 'save'
      const report = await saveReflectionReport(bot, source, analysis, {
        depth,
        trigger,
        guard,
        run,
        snapshot,
        workspaceChanges,
        memoryChange,
      })

      const latestSource = workspaceChanges.length > 0 ? await collectReflectionSource(bot) : source
      await recordCheck(bot, 'done', {
        fingerprint: fingerprint(latestSource),
        ...(depth === 'deep' ? { lastDeepAt: report.createdAt } : {}),
      })

      const mergedCount = memoryChange && memoryChange.before !== memoryChange.after
        ? Math.max(0, memoryChange.before.split('\n').length - memoryChange.after.split('\n').length)
        : 0
      await run.finish('done', {
        mergedCount,
        changedFileCount: workspaceChanges.length,
        toolCallCount: Number.isFinite(analysis?.toolCalls) ? analysis.toolCalls : 0,
      })
    } catch (error) {
      await rollbackAbandonedSnapshot(bot, refDir, run.id, snapshot)
      if (signal.aborted || error.errorCode === 'BOT_REFLECTION_BUSY') {
        await run.finish('interrupted')
        throw reflectionBusy()
      }
      const elapsedMs = Date.now() - startedAt
      const diagnostics = extractSafeReflectionDiagnostics(error, {
        fallbackStage: currentStage,
        depth,
        elapsedMs,
      })
      logger.warn('Bot reflection execution failed', {
        botId: bot.id,
        runId: run.id,
        trigger,
        ...diagnostics,
      })
      await run.finish('failed')
      await recordCheck(bot, 'failed')
      const wrapped = invalidReflection('自省失败，请检查模型配置、资料和工作区后重试。', 502)
      wrapped.reflectionStage = diagnostics.failureStage
      wrapped.reflectionDiagnostics = diagnostics
      throw wrapped
    }
  })
}

export async function reflectionAction(id, body) {
  if (body?.action === 'run') return runReflection(id, { manual: true })
  if (body?.action !== 'restore') throw invalidReflection('未知自省操作。')
  const bot = await requireBotRecord(id)
  await withReflection(bot, async signal => {
    ensureSameBot(bot, await requireBotRecord(id))
    await restoreReflection(bot, body.reportId, () => assertIdle(bot, signal))
    await markReflectionRestored(bot, body.reportId)
  })
}
