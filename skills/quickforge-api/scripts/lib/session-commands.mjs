import { randomUUID } from 'node:crypto'
import {
  ALLOWED_ACCESS_MODES,
  ALLOWED_THINKING_LEVELS,
  DEFAULT_SPAWN_ACCESS_MODE,
  optionString,
  positiveInt,
  requireSelfSessionId,
  requiredOption,
  sleep,
} from './client.mjs'
import {
  summarizeOpenedProject,
  summarizeProject,
  summarizeSession,
} from './help-and-format.mjs'

const DEFAULT_WAIT_TIMEOUT_SECONDS = 120
const DEFAULT_WAIT_INTERVAL_SECONDS = 2

export async function commandWhoami(client, baseUrl, options) {
  const health = await client.get('/api/health')
  const sessionId = options.sessionId || process.env.QUICKFORGE_SESSION_ID || null
  let session = null
  let sessionError = null
  if (sessionId && sessionId !== true) {
    try {
      session = summarizeSession(await client.get(`/api/agents/${encodeURIComponent(sessionId)}/status`))
    } catch (error) {
      sessionError = error.status === 404 ? 'session not in memory (idle or evicted)' : error.message
    }
  }
  return {
    api: baseUrl,
    mode: health.mode,
    version: health.version,
    pid: health.pid,
    dataDir: health.dataDir,
    workspaceRoot: health.workspaceRoot,
    project: health.project ? { id: health.project.id ?? null, name: health.project.name ?? null } : null,
    env: {
      sessionId: process.env.QUICKFORGE_SESSION_ID || null,
      projectId: process.env.QUICKFORGE_PROJECT_ID || null,
    },
    session,
    sessionError,
    ...(Array.isArray(options.warnings) && options.warnings.length ? { warnings: options.warnings } : {}),
  }
}

export async function commandContext(client, options) {
  const sessionId = optionString(options, 'sessionId') || process.env.QUICKFORGE_SESSION_ID || null
  if (!sessionId) {
    throw new Error('context needs a session id: no QUICKFORGE_SESSION_ID in this process, pass --sessionId ID')
  }
  const budget = await client.get(`/api/agents/${encodeURIComponent(sessionId)}/context-usage`)
  const usage = budget?.usage ?? null
  const contextWindow = Number(usage?.contextWindow) || 0
  const inputTokens = Number(usage?.inputTokens) || 0
  return {
    sessionId: budget?.sessionId ?? sessionId,
    modelId: budget?.modelId ?? null,
    contextWindow,
    inputTokens,
    percent: contextWindow > 0 ? Math.round((inputTokens / contextWindow) * 1000) / 10 : null,
    remainingTokens: contextWindow > 0 ? Math.max(0, contextWindow - inputTokens) : null,
    inputTokenSource: usage?.inputTokenSource ?? null,
    isCompacted: Boolean(usage?.isCompacted),
    messageCount: budget?.messageCount ?? 0,
    breakdown: usage?.breakdown ?? null,
  }
}

export async function commandCompact(client, options) {
  const sessionId = optionString(options, 'sessionId') || process.env.QUICKFORGE_SESSION_ID || null
  if (!sessionId) {
    throw new Error('compact needs a session id: no QUICKFORGE_SESSION_ID in this process, pass --sessionId ID')
  }
  const selfSessionId = process.env.QUICKFORGE_SESSION_ID
  const headers = selfSessionId ? { 'x-quickforge-agent-session': selfSessionId } : {}
  const result = await client.postWithHeaders(`/api/agents/${encodeURIComponent(sessionId)}/compact`, {
    reason: optionString(options, 'reason') || 'agent_request',
  }, headers)

  const usageBefore = result?.usageBefore ?? null
  const usageAfter = result?.usageAfter ?? null
  return {
    sessionId: result?.sessionId ?? sessionId,
    scheduled: Boolean(result?.scheduled),
    compacted: Boolean(result?.compacted),
    reason: result?.reason ?? null,
    error: result?.error ?? null,
    summary: result?.summary ?? null,
    percentBefore: usageBefore?.percent ?? null,
    percentAfter: usageAfter?.percent ?? null,
    messageCountBefore: usageBefore?.effectiveMessageCount ?? null,
    messageCountAfter: usageAfter?.effectiveMessageCount ?? null,
  }
}

export async function commandAgents(client) {
  const payload = await client.get('/api/agents')
  const sessions = Array.isArray(payload.sessions) ? payload.sessions : []
  return {
    count: sessions.length,
    sessions: sessions.map((session) => ({
      sessionId: session.sessionId,
      title: session.title ?? null,
      status: session.status ?? null,
      scope: session.scope ?? null,
      source: session.source ?? null,
    })),
  }
}

export async function commandProjects(client) {
  const payload = await client.get('/api/project')
  const activeProjectId = payload?.project?.id ?? null
  const projects = Array.isArray(payload?.projects) ? payload.projects : []
  return {
    activeProjectId,
    projects: projects.map((project) => summarizeProject(project, activeProjectId)),
  }
}

export async function commandProjectCreate(client, options) {
  const name = requiredOption(options, 'name', '--name "项目名"')
  const payload = await client.post('/api/project/create', { name })
  return {
    project: summarizeOpenedProject(payload?.project),
    createdPath: payload?.createdPath ?? null,
    activeProjectChanged: true,
  }
}

export async function commandProjectOpen(client, options) {
  const projectPath = requiredOption(options, 'path', '--path "目录"')
  const payload = await client.post('/api/project/path', { path: projectPath })
  const project = summarizeOpenedProject(payload?.project)
  return {
    project,
    activeProjectChanged: project.active,
  }
}

export async function commandSessions(client, options) {
  const limit = positiveInt(options.limit, 20)
  const offset = positiveInt(options.offset, 0)
  const query = `direction=desc&limit=${limit}&offset=${offset}`
  const payload = await client.get(`/api/storage/sessions-metadata/index/lastModified?${query}`)
  const values = Array.isArray(payload.values) ? payload.values : []
  return {
    total: payload.total ?? values.length,
    limit,
    offset,
    sessions: values.map((value) => ({
      sessionId: value.sessionId ?? value.id ?? null,
      title: value.title ?? null,
      lastModified: value.lastModified ?? null,
      projectId: value.projectId ?? null,
      archived: value.archived ?? null,
    })),
  }
}

export async function commandShow(client, positional, options) {
  const sessionId = positional[0]
  if (!sessionId) throw new Error('show needs a sessionId')
  const tail = positiveInt(options.tail, 8)
  const view = await client.get(`/api/sessions/${encodeURIComponent(sessionId)}/view?tail=${tail}`)
  const messages = Array.isArray(view.messages) ? view.messages : []
  return {
    sessionId: view.sessionId,
    title: view.title ?? null,
    status: view.status ?? null,
    modelRef: view.modelRef ?? null,
    thinkingLevel: view.thinkingLevel ?? null,
    accessMode: view.accessMode ?? null,
    projectId: view.projectId ?? null,
    messagesAfter: view.messagesAfter ?? 0,
    totalMessages: view.messagesSummary?.count ?? messages.length,
    goal: view.goal ?? null,
    messages: messages.map((message) => ({
      role: message.role ?? null,
      at: message.timestamp ?? null,
      chars: typeof message.content === 'string' ? message.content.length : null,
      preview: typeof message.content === 'string' ? message.content.slice(0, 200) : null,
    })),
  }
}

export async function commandMessages(client, positional, options) {
  const sessionId = positional[0]
  if (!sessionId) throw new Error('messages needs a sessionId')
  const from = positiveInt(options.from, 0)
  const limit = positiveInt(options.limit, 20)
  const payload = await client.get(`/api/agents/${encodeURIComponent(sessionId)}/messages?from=${from}&limit=${limit}`)
  const messages = Array.isArray(payload.messages) ? payload.messages : []
  return {
    sessionId,
    from: payload.from ?? from,
    total: payload.total ?? messages.length,
    logVersion: payload.logVersion ?? null,
    messages: messages.map((message) => ({
      role: message.role ?? null,
      at: message.timestamp ?? null,
      preview: typeof message.content === 'string' ? message.content.slice(0, 400) : null,
    })),
  }
}

export async function commandInstructions(client, options) {
  const projectId = options.projectId || process.env.QUICKFORGE_PROJECT_ID
  const query = projectId && projectId !== true ? `?projectId=${encodeURIComponent(projectId)}` : ''
  const payload = await client.get(`/api/instructions${query}`)
  const skills = Array.isArray(payload.skills) ? payload.skills : []
  const systemPrompt = typeof payload.systemPrompt === 'string' ? payload.systemPrompt : ''
  const result = {
    projectId: projectId && projectId !== true ? projectId : null,
    systemPromptChars: systemPrompt.length,
    skills: skills.map((skill) => ({ name: skill.name, source: skill.source ?? null })),
  }
  if (options['system-prompt'] === true) result.systemPrompt = systemPrompt
  return result
}

export async function commandSkills(client, options) {
  const projectId = options.projectId || process.env.QUICKFORGE_PROJECT_ID
  const query = projectId && projectId !== true ? `?available=true&projectId=${encodeURIComponent(projectId)}` : '?available=true'
  const payload = await client.get(`/api/skills${query}`)
  const skills = Array.isArray(payload.skills) ? payload.skills : []
  return { count: skills.length, skills: skills.map((skill) => ({ name: skill.name, source: skill.source ?? null, description: skill.description ?? null })) }
}

export async function commandTitle(client, positional, options) {
  const title = positional.join(' ').trim()
  if (!title) throw new Error('title needs text')
  const sessionId = requireSelfSessionId(options)
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/title`, { title })
}

export async function commandModel(client, positional, options) {
  const modelRef = positional[0]
  if (!modelRef) throw new Error('model needs a modelRef')
  const sessionId = requireSelfSessionId(options)
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/model`, { modelRef })
}

export async function commandThinking(client, positional, options) {
  const thinkingLevel = positional[0]
  if (!ALLOWED_THINKING_LEVELS.includes(thinkingLevel)) throw new Error(`thinking needs one of: ${ALLOWED_THINKING_LEVELS.join(', ')}`)
  const sessionId = requireSelfSessionId(options)
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/thinking-level`, { thinkingLevel })
}

export async function commandGoal(client, positional, options) {
  const action = positional[0]
  const allowed = ['confirm', 'pause', 'resume', 'cancel', 'revise', 'accept']
  if (!allowed.includes(action)) throw new Error(`goal needs one of: ${allowed.join(', ')}`)
  const sessionId = requireSelfSessionId(options)
  const body = { action }
  if (options.objective && options.objective !== true) body.objective = options.objective
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/goal`, body)
}

export async function commandWait(client, options) {
  const sessionId = requireSelfSessionId(options)
  const timeoutSeconds = positiveInt(options.timeout, DEFAULT_WAIT_TIMEOUT_SECONDS)
  const intervalSeconds = positiveInt(options.interval, DEFAULT_WAIT_INTERVAL_SECONDS)
  const deadline = Date.now() + timeoutSeconds * 1000
  let last = null
  while (Date.now() < deadline) {
    last = summarizeSession(await client.get(`/api/agents/${encodeURIComponent(sessionId)}/status`))
    if (last.isStreaming !== true && last.status !== 'running') return { ...last, timedOut: false }
    await sleep(intervalSeconds * 1000)
  }
  return { ...last, timedOut: true, waitedSeconds: timeoutSeconds }
}

/**
 * 读取当前会话的思考档，使 spawn 默认继承父会话档位，读不到时静默回退。
 */
async function resolveSelfThinkingLevel(client) {
  const sessionId = process.env.QUICKFORGE_SESSION_ID
  if (!sessionId) return null
  try {
    const state = await client.get(`/api/agents/${encodeURIComponent(sessionId)}/state`)
    const level = state?.thinkingLevel
    return ALLOWED_THINKING_LEVELS.includes(level) ? level : null
  } catch {
    return null
  }
}

export async function commandSpawn(client, options) {
  const sessionId = randomUUID()
  const projectId = options.project && options.project !== true
    ? options.project
    : (process.env.QUICKFORGE_PROJECT_ID || null)

  const accessMode = typeof options['access-mode'] === 'string' ? options['access-mode'] : DEFAULT_SPAWN_ACCESS_MODE
  if (!ALLOWED_ACCESS_MODES.includes(accessMode)) {
    throw new Error(`--access-mode needs one of: ${ALLOWED_ACCESS_MODES.join(', ')}`)
  }

  const explicitThinking = typeof options.thinking === 'string' ? options.thinking : null
  if (explicitThinking && !ALLOWED_THINKING_LEVELS.includes(explicitThinking)) {
    throw new Error(`--thinking needs one of: ${ALLOWED_THINKING_LEVELS.join(', ')}`)
  }
  const inheritedThinking = explicitThinking ? null : await resolveSelfThinkingLevel(client)
  const thinkingLevel = explicitThinking || inheritedThinking || 'off'

  const createBody = {
    title: typeof options.title === 'string' ? options.title : 'Sub session',
    thinkingLevel,
    accessMode,
  }
  if (projectId) {
    createBody.scope = 'project'
    createBody.projectId = projectId
  }
  if (typeof options.model === 'string') createBody.modelRef = options.model
  const created = await client.post(`/api/agents/${encodeURIComponent(sessionId)}`, createBody)
  const message = typeof options.message === 'string' ? options.message : ''
  if (message) await client.post(`/api/agents/${encodeURIComponent(sessionId)}/prompt`, { message })
  return {
    sessionId: created.sessionId ?? sessionId,
    title: created.title ?? createBody.title,
    projectId: projectId ?? null,
    prompted: Boolean(message),
    accessMode: created.accessMode ?? accessMode,
    thinkingLevel: created.thinkingLevel ?? thinkingLevel,
    thinkingSource: explicitThinking ? 'flag' : (inheritedThinking ? 'inherited' : 'fallback'),
    hint: 'Use "wait <sessionId>" to block until it finishes, or "show <sessionId>" for a read-only peek.',
  }
}

export async function commandAbort(client, positional) {
  const sessionId = positional[0]
  if (!sessionId) throw new Error('abort needs a sessionId')
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/abort`, {})
}
