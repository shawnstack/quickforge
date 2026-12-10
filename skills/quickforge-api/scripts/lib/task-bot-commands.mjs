import {
  ALLOWED_THINKING_LEVELS,
  modelRefFromCatalogEntry,
  optionString,
  positiveInt,
  readModelCatalog,
  requiredOption,
} from './client.mjs'
import {
  messagePreview,
  summarizeBotDetail,
  summarizeBotListItem,
  summarizeRun,
  summarizeTask,
} from './help-and-format.mjs'

const SCHEDULE_TYPES = ['once', 'interval', 'daily', 'weekly', 'monthly', 'cron']
const INTERVAL_UNITS = ['minute', 'hour', 'day']
const DEFAULT_TASK_RUN_TIMEOUT_SECONDS = 300
const SELF_SCHEDULED_TITLE_PREFIX = '[自约]'

async function readSelfTaskModelBinding(client, sessionId) {
  try {
    const state = await client.get(`/api/agents/${encodeURIComponent(sessionId)}/state`)
    if (!state?.modelRef) return null
    return {
      modelRef: state.modelRef,
      thinkingLevel: ALLOWED_THINKING_LEVELS.includes(state.thinkingLevel) ? state.thinkingLevel : null,
      source: 'self',
    }
  } catch {
    return null
  }
}

async function resolveTaskModelBinding(client, hint) {
  if (hint) {
    const catalog = await readModelCatalog(client)
    const match = catalog.find((entry) => entry?.id === hint
      || entry?.name === hint
      || entry?.quickforgeModelRef?.modelId === hint)
    if (!match) {
      throw new Error(`--model "${hint}" is not in /api/models/catalog (pass the model id, e.g. deepseek-v4-flash)`)
    }
    return { modelRef: modelRefFromCatalogEntry(match), source: 'flag' }
  }

  const sessionId = process.env.QUICKFORGE_SESSION_ID
  if (sessionId) {
    const selfBinding = await readSelfTaskModelBinding(client, sessionId)
    if (selfBinding) return selfBinding
  }

  const catalog = await readModelCatalog(client)
  const first = catalog.find((entry) => entry?.quickforgeModelRef || entry?.id)
  if (!first) throw new Error('No model configured in QuickForge; add one in Settings → Models first.')
  return { modelRef: modelRefFromCatalogEntry(first), source: 'catalog' }
}

function resolveTaskProject(options) {
  const raw = options.project
  if (raw === 'none' || raw === 'global') return null
  if (typeof raw === 'string' && raw) return { projectId: raw, projectName: optionString(options, 'project-name') || null }
  const envProjectId = process.env.QUICKFORGE_PROJECT_ID
  return envProjectId ? { projectId: envProjectId, projectName: null } : null
}

function buildScheduleInput(options) {
  const scheduleType = requiredOption(options, 'schedule', '--schedule <once|interval|daily|weekly|monthly|cron>')
  if (!SCHEDULE_TYPES.includes(scheduleType)) {
    throw new Error(`--schedule needs one of: ${SCHEDULE_TYPES.join(', ')}`)
  }

  if (scheduleType === 'cron') {
    return { scheduleType, cronExpression: requiredOption(options, 'cron', '--cron "0 9 * * *" (5 fields, no seconds)') }
  }
  if (scheduleType === 'once') {
    return { scheduleType, executeAt: requiredOption(options, 'at', '--at "<local datetime, e.g. 2026-11-11T09:00:00+08:00>"') }
  }
  if (scheduleType === 'interval') {
    const intervalValue = positiveInt(options.every, null)
    if (!intervalValue) throw new Error('--every needs a positive integer, e.g. --every 30 --unit minute')
    const intervalUnit = optionString(options, 'unit') || 'minute'
    if (!INTERVAL_UNITS.includes(intervalUnit)) throw new Error(`--unit needs one of: ${INTERVAL_UNITS.join(', ')}`)
    return {
      scheduleType,
      intervalValue,
      intervalUnit,
      executeAt: requiredOption(options, 'at', '--at "<first run datetime, must be in the future>"'),
    }
  }

  const executeTime = requiredOption(options, 'time', '--time HH:MM (local)')
  if (scheduleType === 'daily') return { scheduleType, executeTime }

  if (scheduleType === 'weekly') {
    const raw = requiredOption(options, 'days', '--days 1,3,5 (0 = Sunday)')
    const weekDays = raw.split(',').map((part) => Number.parseInt(part.trim(), 10))
    if (weekDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
      throw new Error('--days takes comma-separated numbers 0-6 (0 = Sunday)')
    }
    return { scheduleType, executeTime, weekDays: [...new Set(weekDays)] }
  }

  const monthDay = Number.parseInt(optionString(options, 'day'), 10)
  if (!Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31) {
    throw new Error('--day needs a number 1-31 for --schedule monthly')
  }
  return { scheduleType, executeTime, monthDay }
}

export async function commandTasks(client, options) {
  const payload = await client.get('/api/scheduled-tasks')
  const tasks = Array.isArray(payload.tasks) ? payload.tasks : []
  const summarized = tasks.map(summarizeTask)
  const status = optionString(options, 'status')
  return {
    count: summarized.length,
    tasks: status ? summarized.filter((task) => task.status === status) : summarized,
  }
}

export async function commandTaskAdd(client, options) {
  const rawTitle = requiredOption(options, 'title', '--title "任务名"')
  const selfScheduled = options['self-scheduled'] === true
  const title = selfScheduled && !rawTitle.startsWith(SELF_SCHEDULED_TITLE_PREFIX)
    ? `${SELF_SCHEDULED_TITLE_PREFIX} ${rawTitle}`
    : rawTitle
  const instruction = requiredOption(options, 'instruction', '--instruction "到点后真正要做什么"')
  const scheduleInput = buildScheduleInput(options)
  const binding = await resolveTaskModelBinding(client, optionString(options, 'model'))
  const project = resolveTaskProject(options)
  const thinkingLevel = optionString(options, 'thinking')
    || binding.thinkingLevel
    || 'off'

  const body = {
    task: {
      title,
      instruction,
      ...scheduleInput,
      enabled: options.paused !== true,
      executionMode: optionString(options, 'execution-mode') === 'parallel' ? 'parallel' : 'serial',
    },
    modelRef: binding.modelRef,
    thinkingLevel,
  }
  if (selfScheduled) body.createdBy = 'agent'
  if (project) {
    body.projectId = project.projectId
    if (project.projectName) body.projectName = project.projectName
  }

  const created = await client.post('/api/scheduled-tasks', body)
  return {
    ...summarizeTask(created.task),
    modelSource: binding.source,
  }
}

export async function commandTaskAction(client, positional, options, action) {
  const taskId = positional[0]
  if (!taskId) throw new Error(`task-${action} needs a taskId (see "tasks")`)

  if (action === 'run') {
    const timeoutSeconds = positiveInt(options.timeout, DEFAULT_TASK_RUN_TIMEOUT_SECONDS)
    try {
      const result = await client.post(`/api/scheduled-tasks/${encodeURIComponent(taskId)}/run`, {}, timeoutSeconds * 1000)
      return { ok: true, task: summarizeTask(result.task) }
    } catch (error) {
      if (error?.name === 'TimeoutError' || /aborted|timeout/i.test(error?.message || '')) {
        throw new Error(
          `task-run gave up waiting after ${timeoutSeconds}s. The run itself may still be going on the server `
          + '— check "task-runs", and pass --timeout to wait longer next time.',
        )
      }
      throw error
    }
  }

  const result = await client.post(`/api/scheduled-tasks/${encodeURIComponent(taskId)}/${action}`, {})
  return { ok: true, task: summarizeTask(result.task) }
}

export async function commandTaskRuns(client, options) {
  const params = new URLSearchParams()
  params.set('page', String(positiveInt(options.page, 1)))
  params.set('pageSize', String(positiveInt(options.pageSize ?? options['page-size'], 20)))
  for (const key of ['taskId', 'status', 'trigger']) {
    const value = optionString(options, key)
    if (value) params.set(key, value)
  }
  const payload = await client.get(`/api/scheduled-tasks/runs?${params.toString()}`)
  const runs = Array.isArray(payload.runs) ? payload.runs : []
  return {
    total: payload.total ?? runs.length,
    page: payload.page ?? null,
    pageSize: payload.pageSize ?? null,
    runs: runs.map(summarizeRun),
  }
}

export async function commandTaskParse(client, options) {
  const instruction = requiredOption(options, 'instruction', '--instruction "每天九点把昨天的错误日志汇总一下"')
  const binding = await resolveTaskModelBinding(client, optionString(options, 'model'))
  const body = { instruction, modelRef: binding.modelRef }
  const thinkingLevel = optionString(options, 'thinking') || binding.thinkingLevel
  if (thinkingLevel) body.thinkingLevel = thinkingLevel
  const payload = await client.post('/api/scheduled-tasks/parse', body, 120000)
  return {
    needMoreInfo: payload.needMoreInfo === true,
    question: payload.question ?? null,
    task: payload.task ? summarizeTask(payload.task) : null,
    next: payload.task ? `task-add --title "${payload.task.title ?? ''}" --instruction "..." --schedule cron --cron "${payload.task.cronExpression ?? ''}"` : null,
  }
}

async function listBots(client) {
  const payload = await client.get('/api/bots')
  return Array.isArray(payload.bots) ? payload.bots : []
}

async function resolveBot(client, nameOrId) {
  const bots = await listBots(client)
  const bot = bots.find((item) => item?.id === nameOrId || item?.name === nameOrId)
  if (!bot) {
    const known = bots.length ? bots.map((item) => item.name).join(', ') : 'none yet'
    throw new Error(`No bot matches "${nameOrId}" (known bots: ${known}). Run "bots" first.`)
  }
  return bot
}

export async function commandBots(client) {
  const bots = await listBots(client)
  return { count: bots.length, bots: bots.map(summarizeBotListItem) }
}

export async function commandBot(client, positional) {
  const nameOrId = positional[0]
  if (!nameOrId) throw new Error('bot needs a bot name or id (see "bots")')
  const resolved = await resolveBot(client, nameOrId)
  const payload = await client.get(`/api/bots/${encodeURIComponent(resolved.id)}`)
  const bot = payload?.bot ?? payload
  return summarizeBotDetail(bot, {
    busy: payload?.busy ?? resolved.busy ?? null,
    status: payload?.status ?? resolved.status ?? null,
  })
}

export async function commandBotCreate(client, options) {
  const name = requiredOption(options, 'name', '--name "bot 名字（≤40 字符，全局唯一）"')
  const body = { name }

  const thinkingLevel = optionString(options, 'thinking')
  if (thinkingLevel) {
    if (!ALLOWED_THINKING_LEVELS.includes(thinkingLevel)) {
      throw new Error(`--thinking needs one of: ${ALLOWED_THINKING_LEVELS.join(', ')}`)
    }
    body.thinkingLevel = thinkingLevel
  }

  const modelHint = optionString(options, 'model')
  if (modelHint) {
    const catalog = await readModelCatalog(client)
    const match = catalog.find((entry) => entry?.id === modelHint
      || entry?.name === modelHint
      || entry?.quickforgeModelRef?.modelId === modelHint)
    if (!match) {
      throw new Error(`--model "${modelHint}" is not in /api/models/catalog (pass the model id, e.g. deepseek-v4-flash)`)
    }
    body.modelRef = modelRefFromCatalogEntry(match)
  }

  const heartbeatMinutes = positiveInt(options['heartbeat-minutes'], 0)
  if (options['no-heartbeat'] === true) {
    body.heartbeat = { enabled: false }
  } else if (heartbeatMinutes > 0) {
    body.heartbeat = { enabled: true, intervalMinutes: heartbeatMinutes }
  }

  const created = await client.post('/api/bots', body)
  return {
    ...summarizeBotDetail(created?.bot ?? created),
    hint: 'Chat with it in the UI (sidebar → BOT), or run "bot-wake <name>" to give it a first heartbeat now.',
  }
}

export async function commandBotMessages(client, positional, options) {
  const nameOrId = positional[0]
  if (!nameOrId) throw new Error('bot-messages needs a bot name or id (see "bots")')
  const bot = await resolveBot(client, nameOrId)
  if (!bot.sessionId) {
    throw new Error(`Bot "${bot.name}" has no session yet. Run "bot-wake ${bot.name}" or open it once in the UI.`)
  }
  const tail = positiveInt(options.tail, 8)
  let view
  try {
    view = await client.get(`/api/sessions/${encodeURIComponent(bot.sessionId)}/view?tail=${tail}`)
  } catch (error) {
    if (error?.status === 404) {
      return {
        botId: bot.id,
        name: bot.name,
        sessionId: bot.sessionId,
        empty: true,
        note: 'Session not stored yet: a bot session only lands in storage after its first message. Wake it first, or chat with it in the UI.',
      }
    }
    throw error
  }
  const messages = Array.isArray(view.messages) ? view.messages : []
  return {
    botId: bot.id,
    name: bot.name,
    sessionId: bot.sessionId,
    status: view.status ?? null,
    totalMessages: view.messagesSummary?.count ?? messages.length,
    messages: messages.map((message) => ({
      role: message.role ?? null,
      at: message.timestamp ?? null,
      ...messagePreview(message, 200),
    })),
  }
}

export async function commandBotMemory(client, positional) {
  const nameOrId = positional[0]
  if (!nameOrId) throw new Error('bot-memory needs a bot name or id (see "bots")')
  const bot = await resolveBot(client, nameOrId)
  const payload = await client.get(`/api/bots/${encodeURIComponent(bot.id)}/memory`)
  return { botId: bot.id, name: bot.name, content: payload?.content ?? '' }
}

export async function commandBotWake(client, positional) {
  const nameOrId = positional[0]
  if (!nameOrId) throw new Error('bot-wake needs a bot name or id (see "bots")')
  const bot = await resolveBot(client, nameOrId)
  const result = await client.post(`/api/bots/${encodeURIComponent(bot.id)}/wake`, {})
  const woke = result?.woke === true
  return {
    botId: bot.id,
    name: bot.name,
    woke,
    reason: result?.reason ?? null,
    nextRunAt: result?.nextRunAt ?? null,
    hint: woke
      ? 'Heartbeat fired: one real model run. Check "bot-messages" in a moment for what it said.'
      : 'Nothing ran this time (see reason). busy/generating means someone is already talking to it.',
  }
}
