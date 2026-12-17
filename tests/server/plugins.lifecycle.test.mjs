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
    activeProjectId: 'plugin-test-project',
    projects: [{ id: 'plugin-test-project' }],
  })),
  projectContextFromId: vi.fn(() => ({
    id: 'plugin-test-project',
    workspaceRoot: routeMocks.workspaceRoot,
  })),
}))

const tempDirs = []
let previousDataDir
let testRoot
let workspaceRoot
let pluginDir
let trackerPath
let sourceRevision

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

async function writePlugin(version, { dispose = false, gateKey = '' } = {}) {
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
  const source = [
    "import { appendFileSync } from 'node:fs'",
    `const trackerPath = ${trackerLiteral}`,
    `appendFileSync(trackerPath, 'module:${version}\\n')`,
    'export async function createPlugin() {',
    gateBlock,
    `  appendFileSync(trackerPath, 'create:${version}\\n')`,
    '  return {',
    '    tools: {',
    `      version() { return ${JSON.stringify(version)} },`,
    "      hang(_params, context) { return new Promise((_, reject) => context.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })) },",
    '    },',
    dispose
      ? `    async dispose() { appendFileSync(trackerPath, 'dispose:${version}\\n') },`
      : '',
    '  }',
    '}',
    '',
  ].filter(Boolean).join('\n')

  const entryPath = path.join(pluginDir, 'index.mjs')
  await fs.writeFile(entryPath, source)
  sourceRevision += 1
  const modifiedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, sourceRevision))
  await fs.utimes(entryPath, modifiedAt, modifiedAt)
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
  const gate = {
    consumed: false,
    notifyEntered,
    releasePromise,
  }
  globalThis[gateKey] = gate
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
  testRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-plugin-lifecycle-'))
  tempDirs.push(testRoot)
  workspaceRoot = path.join(testRoot, 'workspace')
  pluginDir = path.join(workspaceRoot, '.quickforge', 'plugins', 'lifecycle-test')
  trackerPath = path.join(testRoot, 'tracker.log')
  sourceRevision = 0
  await fs.mkdir(pluginDir, { recursive: true })
  await fs.writeFile(path.join(pluginDir, 'plugin.json'), JSON.stringify({
    name: 'lifecycle-test',
    displayName: 'Lifecycle Test',
    version: '1.0.0',
    apiVersion: 1,
    enabledByDefault: true,
    main: 'index.mjs',
    contributes: {
      tools: [{
        name: 'version',
        description: 'Returns the fixture version',
        parameters: { type: 'object', properties: {} },
      }, {
        name: 'hang',
        description: 'Waits until aborted',
        parameters: { type: 'object', properties: {} },
      }],
    },
  }, null, 2))

  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = path.join(testRoot, 'data')
  routeMocks.workspaceRoot = workspaceRoot
  routeMocks.refreshAllSessionTools.mockClear()
  vi.resetModules()
})

afterEach(async () => {
  vi.useRealTimers()
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  vi.resetModules()
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('plugin lifecycle', () => {
  it('uses prefix-free names for bundled plugins and migrates legacy settings', async () => {
    await writePlugin('v1')
    const storage = await import('../../server/storage.mjs')
    await storage.writeStore('plugins', {
      enabled: {
        'openai-documents': false,
        'openai-presentations': false,
        presentations: true,
      },
      config: {
        'openai-documents': { format: 'docx' },
        'openai-spreadsheets': { locale: 'zh-CN' },
        spreadsheets: { locale: 'en-US' },
      },
    })
    const { registry } = await importModules()

    const status = await registry.getPluginStatus({ workspaceRoot })
    const bundledNames = status.plugins
      .filter((plugin) => plugin.sourceRoot.endsWith(`${path.sep}plugins`))
      .map((plugin) => plugin.name)

    expect(bundledNames).toEqual(expect.arrayContaining(['documents', 'presentations', 'spreadsheets']))
    expect(bundledNames).not.toEqual(expect.arrayContaining(['openai-documents', 'openai-presentations', 'openai-spreadsheets']))
    expect(status.plugins.find((plugin) => plugin.name === 'documents')).toMatchObject({
      enabled: false,
      config: { format: 'docx' },
    })
    expect(status.plugins.find((plugin) => plugin.name === 'presentations')).toMatchObject({ enabled: true })
    expect(status.plugins.find((plugin) => plugin.name === 'spreadsheets')).toMatchObject({
      config: { locale: 'en-US' },
    })

    expect(await storage.readStore('plugins')).toEqual({
      schemaVersion: 2,
      enabled: {
        documents: false,
        presentations: true,
      },
      config: {
        documents: { format: 'docx' },
        spreadsheets: { locale: 'en-US' },
      },
    })
  })

  it('does not recreate plugin instances for repeated status GET requests', async () => {
    await writePlugin('v1')
    const { routes } = await importModules()

    expect((await requestPlugins(routes, 'GET', '/api/plugins')).status).toBe(200)
    expect((await requestPlugins(routes, 'GET', '/api/plugins')).status).toBe(200)

    expect(await readTracker()).toEqual([
      'module:v1',
      'create:v1',
    ])
  })

  it('loads changed plugin code once for a single explicit reload', async () => {
    await writePlugin('v1')
    const { registry, routes } = await importModules()
    await requestPlugins(routes, 'GET', '/api/plugins')

    await writePlugin('v2')
    const response = await requestPlugins(routes, 'POST', '/api/plugins/reload')
    const result = await registry.callPluginTool('plugin__lifecycle-test__version', {}, { workspaceRoot })

    expect(response.status).toBe(200)
    expect(routeMocks.refreshAllSessionTools).toHaveBeenCalledOnce()
    expect(result.content).toBe('v2')
    expect((await readTracker()).filter((line) => line.startsWith('create:'))).toEqual([
      'create:v1',
      'create:v2',
    ])
  })

  it('reuses the same ESM module when explicit reload finds an unchanged entry file', async () => {
    await writePlugin('v1')
    const { routes } = await importModules()
    await requestPlugins(routes, 'GET', '/api/plugins')

    await requestPlugins(routes, 'POST', '/api/plugins/reload')
    await requestPlugins(routes, 'POST', '/api/plugins/reload')

    const events = await readTracker()
    expect(events.filter((line) => line === 'module:v1')).toHaveLength(1)
    expect(events.filter((line) => line === 'create:v1')).toHaveLength(3)
  })

  it('keeps the previous instance when changed plugin code fails to load', async () => {
    await writePlugin('v1', { dispose: true })
    const { registry } = await importModules()
    await registry.refreshPlugins({ workspaceRoot })

    const entryPath = path.join(pluginDir, 'index.mjs')
    await fs.writeFile(entryPath, 'export const broken = ;\n')
    await expect(registry.refreshPlugins({ workspaceRoot })).resolves.toBeTruthy()

    await expect(registry.callPluginTool('plugin__lifecycle-test__version', {}, { workspaceRoot }))
      .resolves.toMatchObject({ content: 'v1' })
    expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(0)
  })

  it('disposes the previous instance after configuration invalidates the cache', async () => {
    await writePlugin('v1', { dispose: true })
    const { registry } = await importModules()
    await registry.refreshPlugins({ workspaceRoot })

    await registry.setPluginConfig('lifecycle-test', { mode: 'changed' })
    await registry.refreshPlugins({ workspaceRoot })

    expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(1)
  })

  it('times out plugin tools that do not settle', async () => {
    await writePlugin('v1')
    const { registry } = await importModules()
    await registry.refreshPlugins({ workspaceRoot })
    vi.useFakeTimers()
    const result = registry.callPluginTool('plugin__lifecycle-test__hang', {}, { workspaceRoot })
    await Promise.resolve()

    try {
      const rejection = expect(result).rejects.toThrow(`timed out after ${registry.DEFAULT_PLUGIN_TOOL_TIMEOUT_MS}ms`)
      await vi.advanceTimersByTimeAsync(registry.DEFAULT_PLUGIN_TOOL_TIMEOUT_MS)
      await rejection
    } finally {
      vi.useRealTimers()
    }
  })

  it('aborts a hanging plugin tool immediately when the caller signal is aborted', async () => {
    await writePlugin('v1')
    const { registry } = await importModules()
    await registry.refreshPlugins({ workspaceRoot })
    const controller = new AbortController()
    const result = registry.callPluginTool('plugin__lifecycle-test__hang', {}, {
      workspaceRoot,
      signal: controller.signal,
    })

    controller.abort()
    await expect(result).rejects.toThrow('Plugin tool call aborted')
  })

  it('disposes replaced instances and remains compatible with plugins without dispose', async () => {
    await writePlugin('v1', { dispose: true })
    const { registry } = await importModules()
    await registry.refreshPlugins({ workspaceRoot })

    await writePlugin('v2')
    await expect(registry.refreshPlugins({ workspaceRoot })).resolves.toBeTruthy()
    await expect(registry.refreshPlugins({ workspaceRoot })).resolves.toBeTruthy()

    const events = await readTracker()
    expect(events.filter((line) => line === 'dispose:v1')).toHaveLength(1)
    await expect(registry.callPluginTool('plugin__lifecycle-test__version', {}, { workspaceRoot }))
      .resolves.toMatchObject({ content: 'v2' })
  })

  it('marks bundled and external plugins and omits removed hello-ui', async () => {
    await writePlugin('v1')
    const { registry } = await importModules()
    const status = await registry.getPluginStatus({ workspaceRoot })

    const documents = status.plugins.find((plugin) => plugin.name === 'documents')
    const external = status.plugins.find((plugin) => plugin.name === 'lifecycle-test')

    expect(documents?.bundled).toBe(true)
    expect(external?.bundled).toBe(false)
    expect(status.plugins.some((plugin) => plugin.name === 'hello-ui')).toBe(false)
  })

  it('deletes a non-bundled plugin, disposes its instance, and cleans up persisted store entries', async () => {
    await writePlugin('v1', { dispose: true })
    const storage = await import('../../server/storage.mjs')
    const { registry, routes } = await importModules()

    await registry.setPluginEnabled('lifecycle-test', true)
    await registry.setPluginConfig('lifecycle-test', { token: 'abc' })
    await registry.setPluginKv('lifecycle-test', { greeted: 2 })
    await registry.setPluginConfig('documents', { format: 'docx' })
    await registry.refreshPlugins({ workspaceRoot })

    const response = await requestPlugins(
      routes,
      'DELETE',
      '/api/plugins/lifecycle-test',
      { isLocalRequest: true },
    )

    expect(response.status).toBe(200)
    expect(response.body.plugins.some((plugin) => plugin.name === 'lifecycle-test')).toBe(false)
    expect(routeMocks.refreshAllSessionTools).toHaveBeenCalledOnce()
    await expect(fs.access(pluginDir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(1)

    const persisted = await storage.readStore('plugins')
    expect(persisted.enabled['lifecycle-test']).toBeUndefined()
    expect(persisted.config['lifecycle-test']).toBeUndefined()
    expect(persisted.kv).toBeUndefined()
    expect(persisted.config.documents).toEqual({ format: 'docx' })
  })

  it('rejects deleting built-in plugins with 409, unknown plugins with 404, and unauthenticated requests with 403', async () => {
    await writePlugin('v1')
    const { routes } = await importModules()

    await expect(
      requestPlugins(routes, 'DELETE', '/api/plugins/lifecycle-test'),
    ).rejects.toMatchObject({ statusCode: 403 })
    await expect(fs.access(pluginDir)).resolves.toBeUndefined()

    await expect(
      requestPlugins(routes, 'DELETE', '/api/plugins/documents', { isLocalRequest: true }),
    ).rejects.toMatchObject({ statusCode: 409 })

    await expect(
      requestPlugins(routes, 'DELETE', '/api/plugins/does-not-exist', { isLocalRequest: true }),
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('falls back to the built-in copy without clearing saved settings when deleting a shadowing plugin', async () => {
    await writePlugin('v1')
    const shadowDir = path.join(workspaceRoot, '.quickforge', 'plugins', 'documents')
    await fs.mkdir(shadowDir, { recursive: true })
    await fs.writeFile(path.join(shadowDir, 'plugin.json'), JSON.stringify({
      name: 'documents',
      displayName: 'Shadow Documents',
      version: '9.9.9',
      apiVersion: 1,
      enabledByDefault: true,
    }, null, 2))

    const storage = await import('../../server/storage.mjs')
    const { registry, routes } = await importModules()
    await registry.setPluginConfig('documents', { locale: 'zh-CN' })
    const before = await registry.getPluginStatus({ workspaceRoot })
    expect(before.plugins.find((plugin) => plugin.name === 'documents')).toMatchObject({
      bundled: false,
      version: '9.9.9',
    })

    const response = await requestPlugins(
      routes,
      'DELETE',
      '/api/plugins/documents',
      { isLocalRequest: true },
    )

    expect(response.status).toBe(200)
    await expect(fs.access(shadowDir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(response.body.plugins.find((plugin) => plugin.name === 'documents')).toMatchObject({
      bundled: true,
    })
    expect((await storage.readStore('plugins')).config.documents).toEqual({ locale: 'zh-CN' })
  })

  it('refuses to delete directories outside the plugin search root', async () => {
    const outsideDir = path.join(testRoot, 'outside-target')
    await fs.mkdir(outsideDir, { recursive: true })
    const { removePluginDirectory } = await import('../../server/plugins/discovery.mjs')

    await expect(removePluginDirectory({
      name: 'escape-test',
      bundled: false,
      sourceRoot: path.join(workspaceRoot, '.quickforge', 'plugins'),
      dir: outsideDir,
    })).rejects.toMatchObject({ statusCode: 400 })
    await expect(fs.access(outsideDir)).resolves.toBeUndefined()

    await expect(removePluginDirectory({
      name: 'root-itself',
      bundled: false,
      sourceRoot: path.join(workspaceRoot, '.quickforge', 'plugins'),
      dir: path.join(workspaceRoot, '.quickforge', 'plugins'),
    })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('keeps previous project plugin handlers alive when switching to another project and disposes all on shutdown', async () => {
    await writePlugin('v1', { dispose: true })
    const projectB = path.join(testRoot, 'workspace-b')
    await fs.mkdir(projectB, { recursive: true })
    const { registry } = await importModules()

    await registry.refreshPlugins({ workspaceRoot })
    await registry.refreshPlugins({ workspaceRoot: projectB })

    expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(0)

    await registry.shutdownPlugins()
    expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(1)
  })

  it('does not swallow setPluginEnabled mutations made while a refresh is in flight', async () => {
    const gateKey = '__qfPluginDisableGate'
    const gate = createPluginLoadGate(gateKey)
    try {
      await writePlugin('v1', { dispose: true, gateKey })
      const { registry } = await importModules()

      const refresh = registry.refreshPlugins({ workspaceRoot })
      await gate.entered
      await registry.setPluginEnabled('lifecycle-test', false)
      gate.release()
      await refresh

      const status = await registry.getPluginStatus({ workspaceRoot })
      expect(status.plugins.find((plugin) => plugin.name === 'lifecycle-test')).toMatchObject({
        enabled: false,
        status: 'disabled',
      })
      expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(1)
    } finally {
      gate.release()
      gate.cleanup()
    }
  })

  it('does not leak project A plugins into concurrent getPluginStatus for project B', async () => {
    const gateKey = '__qfPluginCrossProjectGate'
    const gate = createPluginLoadGate(gateKey)
    try {
      await writePlugin('v1', { dispose: true, gateKey })
      const projectB = path.join(testRoot, 'workspace-b')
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
      gate.release()

      const [, statusB] = await Promise.all([refreshA, statusBPromise])
      expect(statusB.plugins.some((plugin) => plugin.name === 'lifecycle-test')).toBe(false)
      expect(statusB.plugins.some((plugin) => plugin.name === 'project-b-only')).toBe(true)
      expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(0)
    } finally {
      gate.release()
      gate.cleanup()
    }
  })

  it('disposes active plugin handlers on shutdownPlugins', async () => {
    await writePlugin('v1', { dispose: true })
    const { registry } = await importModules()

    await registry.refreshPlugins({ workspaceRoot })
    await registry.shutdownPlugins()
    await registry.shutdownPlugins()

    expect((await readTracker()).filter((line) => line === 'dispose:v1')).toHaveLength(1)
  })
})
