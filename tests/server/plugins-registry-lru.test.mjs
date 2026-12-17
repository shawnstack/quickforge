import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const routeMocks = vi.hoisted(() => ({
  workspaceRoot: '',
  refreshAllSessionTools: vi.fn(async () => 0),
}))

vi.mock('../../server/agent-manager.mjs', () => ({
  refreshAllSessionTools: routeMocks.refreshAllSessionTools,
}))

vi.mock('../../server/project-config.mjs', () => ({
  readProjectConfig: vi.fn(async () => ({
    activeProjectId: 'plugin-lru-project',
    projects: [{ id: 'plugin-lru-project' }],
  })),
  projectContextFromId: vi.fn(() => ({
    id: 'plugin-lru-project',
    workspaceRoot: routeMocks.workspaceRoot,
  })),
}))

const tempDirs = []
let previousDataDir
let testRoot
let workspaceRoot
let pluginDir
let trackerPath

function mockResponse() {
  return {
    status: null,
    body: null,
    writeHead(status) {
      this.status = status
    },
    end(body) {
      this.body = body ? JSON.parse(body) : null
    },
  }
}

async function readTracker() {
  try {
    const content = await fs.readFile(trackerPath, 'utf8')
    return content.trim().split('\n').filter(Boolean)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

async function writePlugin(dir, name, version, { dispose = false, gateKey = '' } = {}) {
  const trackerLiteral = JSON.stringify(trackerPath)
  const gateBlock = gateKey
    ? [
      `  const gate = globalThis[${JSON.stringify(gateKey)}]`,
      '  if (gate && !gate.consumed) {',
      '    gate.consumed = true',
      '    gate.notifyEntered()',
      '    await gate.releasePromise',
      '  }',
    ].join('\n')
    : ''
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'plugin.json'), JSON.stringify({
    name,
    displayName: name,
    version: '1.0.0',
    apiVersion: 1,
    enabledByDefault: true,
    main: 'index.mjs',
    contributes: {
      tools: [{
        name: 'ping',
        description: 'Ping',
        parameters: { type: 'object', properties: {} },
      }],
    },
  }, null, 2))
  await fs.writeFile(path.join(dir, 'index.mjs'), [
    "import { appendFileSync } from 'node:fs'",
    `const trackerPath = ${trackerLiteral}`,
    'export async function createPlugin() {',
    gateBlock,
    `  appendFileSync(trackerPath, 'create:${version}\\n')`,
    '  return {',
    `    tools: { ping() { return ${JSON.stringify(version)} } },`,
    dispose ? `    async dispose() { appendFileSync(trackerPath, 'dispose:${version}\\n') },` : '',
    '  }',
    '}',
    '',
  ].filter(Boolean).join('\n'))
}

function createPluginLoadGate(gateKey) {
  let notifyEntered
  let release
  const entered = new Promise((resolve) => {
    notifyEntered = resolve
  })
  const releasePromise = new Promise((resolve) => {
    release = resolve
  })
  globalThis[gateKey] = {
    consumed: false,
    notifyEntered,
    releasePromise,
  }
  return {
    entered,
    release,
    cleanup() {
      delete globalThis[gateKey]
    },
  }
}

async function importModules() {
  const registry = await import('../../server/plugins/registry.mjs')
  const routes = await import('../../server/routes/plugins.mjs')
  return { registry, routes }
}

async function requestPlugins(routes, method, pathname, context = {}) {
  const response = mockResponse()
  await routes.handlePluginsApi(
    { method },
    response,
    new URL(`http://localhost${pathname}`),
    context,
  )
  return response
}

beforeEach(async () => {
  testRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-plugin-lru-'))
  tempDirs.push(testRoot)
  workspaceRoot = path.join(testRoot, 'workspace-a')
  pluginDir = path.join(workspaceRoot, '.quickforge', 'plugins', 'lifecycle-test')
  trackerPath = path.join(testRoot, 'tracker.log')
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = path.join(testRoot, 'data')
  routeMocks.workspaceRoot = workspaceRoot
  routeMocks.refreshAllSessionTools.mockClear()
  vi.resetModules()
})

afterEach(async () => {
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  vi.resetModules()
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('plugin registry multi-project LRU cache and serverBootId', () => {
  it('includes a stable process serverBootId in /api/plugins/features and plugins_changed events', async () => {
    await writePlugin(pluginDir, 'lifecycle-test', 'v1')
    const { routes } = await importModules()
    const { agentEvents } = await import('../../server/agent-session-events.mjs')
    const emitted = []
    const onEvent = (event) => emitted.push(event)
    agentEvents.on('agent_event', onEvent)
    try {
      const featuresRes = await requestPlugins(routes, 'GET', '/api/plugins/features')
      expect(featuresRes.status).toBe(200)
      expect(typeof featuresRes.body.serverBootId).toBe('string')
      expect(featuresRes.body.serverBootId.length).toBeGreaterThan(0)

      const reloadRes = await requestPlugins(routes, 'POST', '/api/plugins/reload')
      expect(reloadRes.status).toBe(200)
      expect(reloadRes.body.serverBootId).toBe(featuresRes.body.serverBootId)

      const changedEvent = emitted.find((event) => event?.type === 'plugins_changed')
      expect(changedEvent).toBeDefined()
      expect(changedEvent.serverBootId).toBe(featuresRes.body.serverBootId)
      expect(changedEvent.pluginsRevision).toBe(reloadRes.body.pluginsRevision)
    } finally {
      agentEvents.off('agent_event', onEvent)
    }
  })

  it('keeps cached catalogs across multiple projects concurrently without disposing in-use handlers until mutation or shutdown', async () => {
    const gateKey = '__qfPluginMultiProjectGate'
    const gate = createPluginLoadGate(gateKey)
    try {
      await writePlugin(pluginDir, 'lifecycle-test', 'v1', { dispose: true, gateKey })
      const projectB = path.join(testRoot, 'workspace-b-multi')
      const projectBPluginDir = path.join(projectB, '.quickforge', 'plugins', 'project-b-only')
      await fs.mkdir(projectBPluginDir, { recursive: true })
      await fs.writeFile(path.join(projectBPluginDir, 'plugin.json'), JSON.stringify({
        name: 'project-b-only',
        displayName: 'Project B Only',
        version: '1.0.0',
        apiVersion: 1,
        enabledByDefault: true,
      }, null, 2))
      const { registry } = await importModules()

      const refreshA = registry.refreshPlugins({ workspaceRoot })
      await gate.entered

      const statusBPromise = registry.getPluginStatus({ workspaceRoot: projectB })
      const concurrentOutcome = await Promise.race([
        statusBPromise.then((status) => ({ kind: 'resolved', status })),
        new Promise((resolve) => setTimeout(() => resolve({ kind: 'blocked' }), 150)),
      ])
      expect(concurrentOutcome.kind).toBe('resolved')
      const statusB = concurrentOutcome.status
      expect(statusB.plugins.some((plugin) => plugin.name === 'lifecycle-test')).toBe(false)
      expect(statusB.plugins.some((plugin) => plugin.name === 'project-b-only')).toBe(true)

      gate.release()
      await Promise.all([refreshA, statusBPromise])

      await registry.getPluginStatus({ workspaceRoot })
      await registry.getPluginStatus({ workspaceRoot: projectB })
      const eventsBeforeMutation = await readTracker()
      expect(eventsBeforeMutation.filter((line) => line === 'create:v1')).toHaveLength(1)
      expect(eventsBeforeMutation.filter((line) => line === 'dispose:v1')).toHaveLength(0)

      await registry.setPluginConfig('lifecycle-test', { mode: 'mutated' })
      await registry.getPluginStatus({ workspaceRoot })
      const eventsAfterMutation = await readTracker()
      expect(eventsAfterMutation.filter((line) => line === 'create:v1')).toHaveLength(2)
      expect(eventsAfterMutation.filter((line) => line === 'dispose:v1')).toHaveLength(1)

      await registry.shutdownPlugins()
      const eventsAfterShutdown = await readTracker()
      expect(eventsAfterShutdown.filter((line) => line === 'dispose:v1')).toHaveLength(2)
    } finally {
      gate.release()
      gate.cleanup()
    }
  })

  it('evicts the least-recently-used project catalog and disposes its handlers when exceeding the LRU bound', async () => {
    const { registry } = await importModules()
    const limit = registry.MAX_CACHED_CATALOGS
    const ws0 = path.join(testRoot, 'lru-ws0')
    const ws1 = path.join(testRoot, 'lru-ws1')
    await writePlugin(path.join(ws0, '.quickforge', 'plugins', 'plugin-ws0'), 'plugin-ws0', 'ws0', { dispose: true })
    await writePlugin(path.join(ws1, '.quickforge', 'plugins', 'plugin-ws1'), 'plugin-ws1', 'ws1', { dispose: true })

    await registry.getPluginStatus({ workspaceRoot: ws0 })
    await registry.getPluginStatus({ workspaceRoot: ws1 })
    await registry.getPluginStatus({ workspaceRoot: ws0 })

    for (let index = 2; index <= limit; index += 1) {
      const filler = path.join(testRoot, `lru-filler-${index}`)
      await fs.mkdir(filler, { recursive: true })
      await registry.getPluginStatus({ workspaceRoot: filler })
    }

    const events = await readTracker()
    expect(events.filter((line) => line === 'dispose:ws1')).toHaveLength(1)
    expect(events.filter((line) => line === 'dispose:ws0')).toHaveLength(0)

    await registry.getPluginStatus({ workspaceRoot: ws0 })
    const afterTouch = await readTracker()
    expect(afterTouch.filter((line) => line === 'create:ws0')).toHaveLength(1)

    await registry.shutdownPlugins()
    const afterShutdown = await readTracker()
    expect(afterShutdown.filter((line) => line === 'dispose:ws0')).toHaveLength(1)
  })
})
