import os from 'node:os'
import path from 'node:path'
import { dataDir } from '../storage.mjs'
import { createBrowserHost } from './browser-host.mjs'
import { createBrowserRuntime, USER_BROWSER_SESSION_ID } from './browser-runtime.mjs'

let singletonRuntime = null
const hosts = new Map()
let pendingConfig = {}

function normalizeBrowserSessionId(value) {
  const candidate = typeof value === 'string' ? value.trim() : ''
  return /^[a-zA-Z0-9._:-]{1,200}$/.test(candidate) ? candidate : USER_BROWSER_SESSION_ID
}

function getRuntime() {
  if (!singletonRuntime) {
    singletonRuntime = createBrowserRuntime({
      userDataDir: pendingConfig.userDataDir || path.join(dataDir, 'browser-profile'),
    })
  }
  return singletonRuntime
}

export function getBrowserHost(sessionId = USER_BROWSER_SESSION_ID) {
  const key = normalizeBrowserSessionId(sessionId)
  if (!hosts.has(key)) {
    hosts.set(key, createBrowserHost({
      browserRuntime: getRuntime(),
      sessionId: key,
      screenshotDir: path.join(pendingConfig.screenshotDir || path.join(os.tmpdir(), 'quickforge-browser'), key.replace(/[^a-zA-Z0-9._-]+/g, '_')),
      blockedPorts: pendingConfig.blockedPorts || [],
    }))
  }
  return hosts.get(key)
}

export function configureBrowserHost(config = {}) {
  pendingConfig = { ...pendingConfig, ...config }
  for (const host of hosts.values()) host.configure(pendingConfig)
}

export async function releaseBrowserHost(sessionId) {
  const key = normalizeBrowserSessionId(sessionId)
  const host = hosts.get(key)
  if (!host) return
  hosts.delete(key)
  await host.dispose()
}

export async function shutdownBrowserHost() {
  const currentHosts = [...hosts.values()]
  hosts.clear()
  await Promise.all(currentHosts.map((host) => host.dispose().catch(() => {})))
  await singletonRuntime?.dispose?.()
  singletonRuntime = null
}

export { USER_BROWSER_SESSION_ID }
