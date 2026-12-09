import { writeGlobalMemory, writeWorkspaceMemory } from '../global-memory.mjs'
import { readProjectConfig } from '../project-config.mjs'

const BOT_MEMORY_UNAVAILABLE = 'Bot memory file is unavailable for this session.'

function botMemoryUnavailable(cause) {
  const error = new Error(BOT_MEMORY_UNAVAILABLE)
  error.errorCode = 'BOT_MEMORY_UNAVAILABLE'
  if (cause) error.cause = cause
  return error
}

function workspaceRootOf(context, project) {
  const fromContext = typeof context?.workspaceRoot === 'string' ? context.workspaceRoot.trim() : ''
  if (fromContext) return fromContext
  const fromProject = typeof project?.path === 'string' ? project.path.trim() : ''
  return fromProject || null
}

/**
 * The workspace root the bot's MEMORY.md lives in, or null when this session does
 * not belong to a bot.
 *
 * Bot sessions are always project-scoped (`bot-session.mjs` creates them with
 * scope 'project' + the bot project id), so a global conversation is the one
 * cheap "not a bot" answer. Everything else is decided by the project record.
 */
async function resolveBotWorkspaceRoot(context) {
  if (context?.scope !== 'project') return null

  let project = context.project
  if (typeof project?.kind !== 'string') {
    if (!context.projectId) throw botMemoryUnavailable()
    let config
    try {
      config = await readProjectConfig()
    } catch (error) {
      throw botMemoryUnavailable(error)
    }
    project = config.projects.find((item) => item.id === context.projectId) || null
    if (!project) throw botMemoryUnavailable()
  }

  if (project.kind !== 'bot') return null

  const workspaceRoot = workspaceRootOf(context, project)
  if (!workspaceRoot) throw botMemoryUnavailable()
  return workspaceRoot
}

export async function toolManageGlobalMemory(params, context = {}) {
  const botWorkspaceRoot = await resolveBotWorkspaceRoot(context)
  if (botWorkspaceRoot) return writeWorkspaceMemory(params, botWorkspaceRoot)
  return writeGlobalMemory(params)
}
