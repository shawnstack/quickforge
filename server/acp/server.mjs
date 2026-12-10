import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { ndJsonStream, AgentSideConnection, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import {
  createAgent,
  runPrompt,
  abortRun,
  destroyAgent,
  restoreAgent,
  getSessionState,
  listSessions as listAgentSessions,
} from '../agent-manager.mjs'
import {
  getDefaultWorkspaceRoot,
  readProjectConfig,
  setDefaultWorkspaceRoot,
} from '../project-config.mjs'
import { dataDir, readStore } from '../storage.mjs'
import { resolveModelBinding } from '../model-catalog.mjs'
import {
  convertEventToUpdates,
  convertMessagesToHistoryUpdates,
  normalizePromptText,
} from './protocol-updates.mjs'
import {
  buildAcpContextPrompt,
  closeAcpDocument,
  focusAcpDocument,
  getPendingPrompt,
  replaySessionHistory,
  updateAcpDocument,
  waitForPromptEnd,
} from './prompt-runtime.mjs'
import {
  MODEL_CONFIG_ID,
  THINKING_LEVEL_CONFIG_ID,
  assertSafeAcpAdditionalDirectories,
  assertSafeAcpCwd,
  resolveInitialModel,
  resolveInitialThinkingLevel,
  resolveProjectForCwd,
  selectSessionModel,
  selectSessionThinkingLevel,
  sessionConfigOptions,
  sessionConfigOptionsForSession,
  sessionModes,
} from './session-config.mjs'

export { convertEventToUpdates, convertMessagesToHistoryUpdates }

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const packageJsonPath = path.resolve(__dirname, '..', '..', 'package.json')

const APP_NAME = 'QuickForge'
const acpSessions = new Map()
let packageInfoPromise = null

async function readPackageInfo() {
  if (!packageInfoPromise) {
    packageInfoPromise = fs.readFile(packageJsonPath, 'utf8')
      .then((text) => JSON.parse(text))
      .catch(() => ({ name: '@shawnstack/quickforge', version: '0.0.0' }))
  }
  return packageInfoPromise
}

async function createQuickForgeSession(params = {}) {
  const cwd = await assertSafeAcpCwd(params.cwd)
  const additionalDirectories = await assertSafeAcpAdditionalDirectories(params.additionalDirectories)
  const project = await resolveProjectForCwd(cwd)
  const sessionId = params._meta?.quickforgeSessionId || randomUUID()
  const model = await resolveInitialModel()
  const binding = model
    ? await resolveModelBinding(
        { modelRef: model.quickforgeModelRef, model },
        { context: { source: 'acp' }, legacySnapshot: model },
      )
    : null
  const thinkingLevel = await resolveInitialThinkingLevel(binding?.model || model)
  await createAgent(sessionId, {
    scope: project?.id ? 'project' : 'global',
    projectId: project?.id || null,
    source: 'acp',
    accessMode: 'default',
    yoloMode: false,
    model: binding?.model || model,
    modelRef: binding?.modelRef || null,
    modelAccessContext: { source: 'acp' },
    thinkingLevel,
    title: 'ACP session',
    idleRetention: 'always',
  })
  acpSessions.set(sessionId, { cwd, additionalDirectories, projectId: project?.id || null })
  return { sessionId, modes: sessionModes(), configOptions: await sessionConfigOptions(binding?.model || model, thinkingLevel) }
}

async function listPersistedAcpSessions(params = {}) {
  const [metadata, projectConfig] = await Promise.all([
    readStore('sessions-metadata').catch(() => ({})),
    readProjectConfig().catch(() => ({ projects: [] })),
  ])
  const projectPathById = new Map((projectConfig.projects || []).map((project) => [project.id, path.resolve(project.path)]))
  const requestedCwd = params.cwd ? path.resolve(params.cwd) : null
  const sessionsById = new Map()

  for (const meta of Object.values(metadata || {})) {
    if (!meta?.id) continue
    const cwd = meta.scope === 'project' && meta.projectId && projectPathById.has(meta.projectId)
      ? projectPathById.get(meta.projectId)
      : getDefaultWorkspaceRoot() || process.cwd()
    if (requestedCwd && path.resolve(cwd) !== requestedCwd) continue
    sessionsById.set(meta.id, {
      sessionId: meta.id,
      cwd,
      additionalDirectories: [],
      title: meta.title || 'ACP session',
      updatedAt: meta.lastModified || meta.createdAt || new Date().toISOString(),
    })
  }

  for (const session of listAgentSessions()) {
    const context = acpSessions.get(session.sessionId)
    const cwd = context?.cwd || process.cwd()
    if (requestedCwd && path.resolve(cwd) !== requestedCwd) continue
    sessionsById.set(session.sessionId, {
      sessionId: session.sessionId,
      cwd,
      additionalDirectories: context?.additionalDirectories || [],
      title: session.title || sessionsById.get(session.sessionId)?.title || 'ACP session',
      updatedAt: new Date().toISOString(),
    })
  }

  return [...sessionsById.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

function ensureDefaultWorkspaceRoot() {
  if (!getDefaultWorkspaceRoot()) {
    setDefaultWorkspaceRoot(process.env.QUICKFORGE_WORKSPACE_DIR || path.join(dataDir, 'workspace'))
  }
}

export async function createQuickForgeAcpAgent() {
  ensureDefaultWorkspaceRoot()
  const pkg = await readPackageInfo()
  return {
    async initialize(params = {}) {
      return {
        protocolVersion: Math.min(params.protocolVersion || PROTOCOL_VERSION, PROTOCOL_VERSION),
        agentCapabilities: {
          promptCapabilities: {
            embeddedContext: true,
          },
          sessionCapabilities: {
            list: {},
            delete: {},
            close: {},
            additionalDirectories: {},
          },
          nes: {
            events: {
              document: {
                didOpen: {},
                didChange: { syncKind: 'full' },
                didClose: {},
                didSave: {},
                didFocus: {},
              },
            },
          },
        },
        authMethods: [],
        agentInfo: {
          name: APP_NAME,
          version: pkg.version || '0.0.0',
        },
      }
    },

    async newSession(params = {}) {
      return createQuickForgeSession(params)
    },

    async loadSession(params = {}, conn = null) {
      const additionalDirectories = await assertSafeAcpAdditionalDirectories(params.additionalDirectories)
      const session = await restoreAgent(params.sessionId)
      if (!session) throw new Error('Session not found')
      const projectConfig = await readProjectConfig().catch(() => ({ projects: [] }))
      const project = session.projectId ? projectConfig.projects.find((item) => item.id === session.projectId) : null
      acpSessions.set(params.sessionId, {
        cwd: params.cwd ? await assertSafeAcpCwd(params.cwd) : path.resolve(project?.path || process.cwd()),
        additionalDirectories,
        projectId: session.projectId || null,
      })
      await replaySessionHistory(params.sessionId, conn)
      return { modes: sessionModes(), configOptions: await sessionConfigOptionsForSession(params.sessionId) }
    },

    async listSessions(params = {}) {
      return { sessions: await listPersistedAcpSessions(params) }
    },

    async deleteSession(params = {}) {
      getPendingPrompt(params.sessionId)?.fail(new Error('ACP session deleted'))
      await destroyAgent(params.sessionId)
      acpSessions.delete(params.sessionId)
      return {}
    },

    async closeSession(params = {}) {
      const pendingPrompt = getPendingPrompt(params.sessionId)
      if (pendingPrompt) {
        pendingPrompt.cancel()
      }
      try {
        await abortRun(params.sessionId)
      } catch {
        void 0
      }
      await destroyAgent(params.sessionId)
      acpSessions.delete(params.sessionId)
      return {}
    },

    async setSessionConfigOption(params = {}) {
      if (params.type === 'boolean') throw new Error('QuickForge ACP config options require select values.')
      if (params.configId === MODEL_CONFIG_ID) return selectSessionModel(params.sessionId, params.value)
      if (params.configId === THINKING_LEVEL_CONFIG_ID) return selectSessionThinkingLevel(params.sessionId, params.value)
      throw new Error(`Unknown ACP config option: ${params.configId}`)
    },

    async prompt(params = {}, conn, signal) {
      const message = normalizePromptText(params.prompt)
      if (!message) throw new Error('Prompt is empty or unsupported.')
      const state = getSessionState(params.sessionId)
      if (!state) throw new Error('Session not found')
      const pendingPrompt = waitForPromptEnd(params.sessionId, conn, signal)
      try {
        await runPrompt(params.sessionId, message, [], null, buildAcpContextPrompt(acpSessions.get(params.sessionId) || null))
      } catch (error) {
        pendingPrompt.fail(error)
      }
      return pendingPrompt.done
    },

    async cancel(params = {}) {
      const pendingPrompt = getPendingPrompt(params.sessionId)
      if (pendingPrompt) {
        pendingPrompt.cancel()
        return
      }
      await abortRun(params.sessionId)
    },

    async didOpenDocument(params = {}) {
      updateAcpDocument(params, 'open')
    },

    async didChangeDocument(params = {}) {
      updateAcpDocument(params, 'change')
    },

    async didSaveDocument(params = {}) {
      updateAcpDocument(params, 'save')
    },

    async didCloseDocument(params = {}) {
      closeAcpDocument(params)
    },

    async didFocusDocument(params = {}) {
      focusAcpDocument(params)
    },
  }
}

/* eslint-disable no-console -- ACP stdio mode redirects console.log away from stdout protocol traffic. */
export async function runQuickForgeAcpStdio() {
  const originalConsoleLog = console.log
  console.log = (...args) => console.error(...args)
  let sqliteStorage
  try {
    const [storageModule, sqliteModule, sessionIndexModule] = await Promise.all([
      import('../storage.mjs'),
      import('../sqlite/database.mjs'),
      import('../session-index-service.mjs'),
    ])
    await storageModule.ensureStorage()
    sqliteStorage = await sqliteModule.initializeSqliteStorage()
    await sessionIndexModule.initializeSessionIndex()
    const quickForgeAgent = await createQuickForgeAcpAgent()
    const stream = ndJsonStream(
      Writable.toWeb(process.stdout),
      Readable.toWeb(process.stdin),
    )
    const connection = new AgentSideConnection((conn) => ({
      initialize: (params) => quickForgeAgent.initialize(params),
      newSession: (params) => quickForgeAgent.newSession(params),
      loadSession: (params) => quickForgeAgent.loadSession(params, conn),
      listSessions: (params) => quickForgeAgent.listSessions(params),
      deleteSession: (params) => quickForgeAgent.deleteSession(params),
      closeSession: (params) => quickForgeAgent.closeSession(params),
      setSessionConfigOption: (params) => quickForgeAgent.setSessionConfigOption(params),
      prompt: (params) => quickForgeAgent.prompt(params, conn, connection.signal),
      cancel: (params) => quickForgeAgent.cancel(params),
      unstable_didOpenDocument: (params) => quickForgeAgent.didOpenDocument(params),
      unstable_didChangeDocument: (params) => quickForgeAgent.didChangeDocument(params),
      unstable_didSaveDocument: (params) => quickForgeAgent.didSaveDocument(params),
      unstable_didCloseDocument: (params) => quickForgeAgent.didCloseDocument(params),
      unstable_didFocusDocument: (params) => quickForgeAgent.didFocusDocument(params),
    }), stream)
    await connection.closed
  } finally {
    try {
      await sqliteStorage?.closeSqliteStorage()
    } finally {
      console.log = originalConsoleLog
    }
  }
}
