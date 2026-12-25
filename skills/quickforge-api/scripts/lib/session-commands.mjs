import { randomUUID } from 'node:crypto'
import { messagePreview, readResult, requestFailure } from './session-result.mjs'
import {
  ALLOWED_ACCESS_MODES,
  ALLOWED_THINKING_LEVELS,
  DEFAULT_SPAWN_ACCESS_MODE,
  optionString,
  positiveInt,
  readModelCatalog,
  modelRefFromCatalogEntry,
  requireSelfSessionId,
  requiredOption,
  sleep,
} from './client.mjs'
import {
  sensitiveText,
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
    title: sensitiveText(view.title) ? '[redacted]' : view.title ?? null,
    status: view.status ?? null,
    modelRef: spawnModelRef(view.modelRef),
    thinkingLevel: view.thinkingLevel ?? null,
    accessMode: view.accessMode ?? null,
    projectId: view.projectId ?? null,
    messagesAfter: view.messagesAfter ?? 0,
    totalMessages: view.messagesSummary?.count ?? messages.length,
    goal: view.goal && !sensitiveText(JSON.stringify(view.goal)) ? view.goal : null,
    messages: messages.map((message) => ({
      role: message.role ?? null,
      at: message.timestamp ?? null,
      ...messagePreview(message, 200),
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
      preview: messagePreview(message, 400).preview,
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

export async function commandResult(client, positional, options) {
  if (!positional[0]) throw new Error('result needs a sessionId')
  return readResult(client, positional[0], options)
}

export async function commandWait(client, options) {
  const sessionId = requireSelfSessionId(options)
  const timeoutSeconds = positiveInt(options.timeout, DEFAULT_WAIT_TIMEOUT_SECONDS)
  const intervalSeconds = positiveInt(options.interval, DEFAULT_WAIT_INTERVAL_SECONDS)
  const deadline = Date.now() + timeoutSeconds * 1000
  let last = { sessionId, terminal: null, outcome: 'unknown', delivery: 'unavailable', error: null, summary: null }
  while (Date.now() < deadline) {
    const result = await readResult(client, sessionId, options, deadline)
    if (!result) break
    last = result
    if (result.outcome !== 'running') return { ...last, timedOut: false }
    await sleep(Math.min(intervalSeconds * 1000, Math.max(0, deadline - Date.now())))
  }
  return { ...last, timedOut: true, waitedSeconds: timeoutSeconds }
}

async function spawnParent(client) {
  const sessionId = process.env.QUICKFORGE_SESSION_ID
  if (!sessionId) return null
  try {
    return await client.get(`/api/agents/${encodeURIComponent(sessionId)}/state`)
  } catch (error) {
    if ([401, 403].includes(error.status)) throw new Error('Parent state access denied', { cause: error })
    return null
  }
}

/** Mirror the two selectable wire shapes in server/model-catalog.mjs without importing the server into the skill. */
function spawnModelRef(value) {
  const field = (s) => typeof s === 'string' && !sensitiveText(s) ? s.trim() : ''
  const source = field(value?.source)
  const modelId = field(value?.modelId || value?.id)
  if (!modelId || (value.version !== undefined && value.version !== 1)) return null
  if (source === 'custom' && field(value.providerId)) {
    return { version: 1, source, providerId: field(value.providerId), modelId }
  }
  if (source !== 'legacy-custom' || !field(value.provider)) return null
  const ref = { version: 1, source, provider: field(value.provider), modelId }
  for (const key of ['api', 'baseUrl']) {
    if (value[key] == null) continue
    if (!field(value[key])) return null
    ref[key] = field(value[key])
  }
  return ref
}

function matchesModel(entry, ref) {
  const candidate = modelRefFromCatalogEntry(entry)
  if (entry.quickforgeHidden || candidate.modelId !== ref.modelId) return false
  if (ref.source === 'custom') return candidate.source === 'custom' && candidate.providerId === ref.providerId
  const url = (value) => String(value || '').trim().replace(/\/$/, '')
  return entry.provider === ref.provider && (!ref.api || ref.api === entry.api)
    && (!ref.baseUrl || url(ref.baseUrl) === url(entry.baseUrl))
}

async function selectSpawnModel(client, explicit, parent) {
  const refs = explicit.length ? explicit : [spawnModelRef(parent?.modelRef)]
  if (!refs[0]) return { modelSource: 'fallback', modelFallbackReason: parent ? 'no_valid_reference' : 'no_parent_state' }
  let entries
  try {
    entries = await readModelCatalog(client)
  } catch (error) {
    throw requestFailure('catalog', null, error)
  }
  let selected
  for (const ref of refs) {
    const matches = entries.filter((entry) => entry && matchesModel(entry, ref))
    selected = matches.length === 1 ? spawnModelRef(modelRefFromCatalogEntry(matches[0])) : null
    if (!selected) {
      if (explicit.length) throw new Error('--model must identify one selectable model')
      return { modelSource: 'fallback', modelFallbackReason: 'not_uniquely_selectable' }
    }
  }
  return { modelSource: explicit.length ? 'flag' : 'inherited', modelRef: selected }
}

export async function commandSpawn(client, options) {
  const sessionId = randomUUID()
  const projectId = options.project && options.project !== true
    ? options.project
    : (process.env.QUICKFORGE_PROJECT_ID || null)

  const accessMode = Object.hasOwn(options, 'access-mode') ? options['access-mode'] : DEFAULT_SPAWN_ACCESS_MODE
  if (!ALLOWED_ACCESS_MODES.includes(accessMode) || Object.keys(options).some((key) => key !== 'access-mode' && /^access/i.test(key))) {
    throw new Error(`--access-mode needs one of: ${ALLOWED_ACCESS_MODES.join(', ')}`)
  }

  const levels = Array.isArray(options.thinking) ? options.thinking : [options.thinking]
  const validLevels = levels.length && levels.every((level) => ALLOWED_THINKING_LEVELS.includes(level))
  if ((Object.hasOwn(options, 'thinking') && !validLevels)
    || Object.keys(options).some((key) => key.startsWith('thinking='))) {
    throw new Error(`--thinking needs one of: ${ALLOWED_THINKING_LEVELS.join(', ')}`)
  }
  const explicitThinking = levels.at(-1)
  if (Object.keys(options).some((key) => key.startsWith('model='))) throw new Error('--model needs a separate JSON argument')
  const explicitModels = []
  if (Object.hasOwn(options, 'model')) {
    const values = Array.isArray(options.model) ? options.model : [options.model]
    if (!values.length) throw new Error('--model needs a separate JSON argument')
    for (const value of values) {
      let ref
      try {
        ref = spawnModelRef(JSON.parse(value))
      } catch {
        ref = null
      }
      if (!ref) throw new Error('--model must be a JSON custom or legacy-custom model reference')
      explicitModels.push(ref)
    }
  }
  const parent = explicitThinking && explicitModels.length ? null : await spawnParent(client)
  const selection = await selectSpawnModel(client, explicitModels, parent)
  const inheritedThinking = ALLOWED_THINKING_LEVELS.includes(parent?.thinkingLevel) ? parent.thinkingLevel : null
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
  if (selection.modelRef) createBody.modelRef = selection.modelRef
  let created
  const parentSessionId = process.env.QUICKFORGE_SESSION_ID
  const spawnHeaders = parentSessionId ? { 'x-quickforge-agent-session': parentSessionId } : {}
  try {
    created = await (parentSessionId && projectId && typeof client.postWithHeaders === 'function'
      ? client.postWithHeaders(`/api/agents/${encodeURIComponent(sessionId)}`, createBody, spawnHeaders)
      : client.post(`/api/agents/${encodeURIComponent(sessionId)}`, createBody))
  } catch (error) {
    throw requestFailure('create', sessionId, error)
  }
  if (created.sessionId != null && created.sessionId !== sessionId) {
    throw new Error(JSON.stringify({ stage: 'create', sessionId, type: 'session_mismatch', retryable: false }))
  }
  const message = typeof options.message === 'string' ? options.message : ''
  if (message) {
    try {
      await client.post(`/api/agents/${encodeURIComponent(sessionId)}/prompt`, { message })
    } catch (error) {
      throw requestFailure('prompt', sessionId, error)
    }
  }
  return {
    sessionId,
    title: created.title ?? createBody.title,
    projectId: projectId ?? null,
    prompted: Boolean(message),
    modelSource: selection.modelSource,
    modelFallbackReason: selection.modelFallbackReason ?? null,
    modelId: selection.modelRef?.modelId ?? null,
    accessMode: created.accessMode ?? accessMode,
    thinkingLevel: created.thinkingLevel ?? thinkingLevel,
    thinkingSource: explicitThinking ? 'flag' : (inheritedThinking ? 'inherited' : 'fallback'),
    hint: 'Use "wait --sessionId <id>" or "result <id>"; check outcome, not idle status.',
  }
}

export async function commandAbort(client, positional) {
  const sessionId = positional[0]
  if (!sessionId) throw new Error('abort needs a sessionId')
  return client.post(`/api/agents/${encodeURIComponent(sessionId)}/abort`, {})
}
