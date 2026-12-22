#!/usr/bin/env node

import { parseArgs, request, resolveBaseUrl } from './lib/client.mjs'
import { HELP } from './lib/help-and-format.mjs'
import {
  commandAbort,
  commandAgents,
  commandCompact,
  commandContext,
  commandGoal,
  commandInstructions,
  commandMessages,
  commandModel,
  commandProjectCreate,
  commandProjectOpen,
  commandProjects,
  commandResult,
  commandSessions,
  commandShow,
  commandSkills,
  commandSpawn,
  commandThinking,
  commandTitle,
  commandWait,
  commandWhoami,
} from './lib/session-commands.mjs'
import {
  commandBot,
  commandBotCreate,
  commandBotMemory,
  commandBotMessages,
  commandBots,
  commandBotWake,
  commandTaskAction,
  commandTaskAdd,
  commandTaskParse,
  commandTaskRuns,
  commandTasks,
} from './lib/task-bot-commands.mjs'

function createClient(baseUrl) {
  return {
    get: (apiPath, timeoutMs) => request(baseUrl, 'GET', apiPath, undefined, timeoutMs),
    post: (apiPath, body, timeoutMs) => request(baseUrl, 'POST', apiPath, body ?? {}, timeoutMs),
    postWithHeaders: (apiPath, body, headers, timeoutMs) => request(baseUrl, 'POST', apiPath, body ?? {}, timeoutMs, headers),
    delete: (apiPath, timeoutMs) => request(baseUrl, 'DELETE', apiPath, undefined, timeoutMs),
  }
}

async function commandPrompt(client, positional) {
  const [sessionId, ...rest] = positional
  const message = rest.join(' ').trim()
  if (!sessionId || !message) throw new Error('prompt needs <sessionId> <message...>')
  if (sessionId === process.env.QUICKFORGE_SESSION_ID) {
    throw new Error('Refusing to prompt myself: the running agent would hit 409 GENERATION_ALREADY_RUNNING. Use "spawn" for a sub session.')
  }
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/prompt`, { message })
}

async function commandTaskDelete(client, positional) {
  const taskId = positional[0]
  if (!taskId) throw new Error('task-delete needs a taskId (see "tasks", find the one with createdBy "agent")')
  await client.delete(`/api/scheduled-tasks/${encodeURIComponent(taskId)}?selfScheduledOnly=1`)
  return { ok: true, taskId }
}

async function main() {
  const { options, positional } = parseArgs(process.argv.slice(2))
  const command = positional.shift()

  if (!command || options.help === true || command === 'help') {
    process.stdout.write(`${HELP}\n`)
    return
  }

  const { baseUrl, warnings } = await resolveBaseUrl(options)
  options.warnings = warnings
  const client = createClient(baseUrl)

  let result
  switch (command) {
    case 'whoami': result = await commandWhoami(client, baseUrl, options); break
    case 'context': result = await commandContext(client, options); break
    case 'compact': result = await commandCompact(client, options); break
    case 'agents': result = await commandAgents(client); break
    case 'projects': result = await commandProjects(client); break
    case 'project-create': result = await commandProjectCreate(client, options); break
    case 'project-open': result = await commandProjectOpen(client, options); break
    case 'sessions': result = await commandSessions(client, options); break
    case 'show': result = await commandShow(client, positional, options); break
    case 'result': result = await commandResult(client, positional, options); break
    case 'messages': result = await commandMessages(client, positional, options); break
    case 'instructions': result = await commandInstructions(client, options); break
    case 'skills': result = await commandSkills(client, options); break
    case 'title': result = await commandTitle(client, positional, options); break
    case 'model': result = await commandModel(client, positional, options); break
    case 'thinking': result = await commandThinking(client, positional, options); break
    case 'goal': result = await commandGoal(client, positional, options); break
    case 'wait': result = await commandWait(client, options); break
    case 'spawn':
      if (positional.length) throw new Error('spawn accepts named options only')
      result = await commandSpawn(client, options)
      break
    case 'prompt': result = await commandPrompt(client, positional); break
    case 'abort': result = await commandAbort(client, positional); break
    case 'tasks': result = await commandTasks(client, options); break
    case 'task-add': result = await commandTaskAdd(client, options); break
    case 'task-pause': result = await commandTaskAction(client, positional, options, 'pause'); break
    case 'task-resume': result = await commandTaskAction(client, positional, options, 'resume'); break
    case 'task-run': result = await commandTaskAction(client, positional, options, 'run'); break
    case 'task-delete': result = await commandTaskDelete(client, positional); break
    case 'task-runs': result = await commandTaskRuns(client, options); break
    case 'task-parse': result = await commandTaskParse(client, options); break
    case 'bots': result = await commandBots(client); break
    case 'bot': result = await commandBot(client, positional); break
    case 'bot-create': result = await commandBotCreate(client, options); break
    case 'bot-messages': result = await commandBotMessages(client, positional, options); break
    case 'bot-memory': result = await commandBotMemory(client, positional); break
    case 'bot-wake': result = await commandBotWake(client, positional); break
    default:
      throw new Error(`Unknown command: ${command}. Run "node qf-api.mjs --help".`)
  }

  process.stdout.write(`${JSON.stringify(result, null, options.pretty === true ? 2 : 0)}\n`)
}

main().catch((error) => {
  process.stderr.write(`qf-api: ${error?.message || error}\n`)
  process.exitCode = 1
})
