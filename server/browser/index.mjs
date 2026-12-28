import os from 'node:os'
import path from 'node:path'
import { dataDir } from '../storage.mjs'
import { createBrowserHost } from './browser-host.mjs'
import { createBrowserRuntime, USER_BROWSER_SESSION_ID } from './browser-runtime.mjs'
import {
  parseMainAgentBrowserSessionId,
  recordBrowserUseAction,
  summarizeBrowserToolResult,
  updateSessionBrowserState,
} from './history-repository.mjs'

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

/** 只读查询已存在的浏览器宿主实例，不触发懒创建。 */
export function peekBrowserHost(sessionId = USER_BROWSER_SESSION_ID) {
  const key = normalizeBrowserSessionId(sessionId)
  return hosts.get(key) || null
}

export function getBrowserHost(sessionId = USER_BROWSER_SESSION_ID) {
  const key = normalizeBrowserSessionId(sessionId)
  if (!hosts.has(key)) {
    const mainSessionId = parseMainAgentBrowserSessionId(key)
    let hostInstance = null
    hostInstance = createBrowserHost({
      browserRuntime: getRuntime(),
      sessionId: key,
      screenshotDir: path.join(pendingConfig.screenshotDir || path.join(os.tmpdir(), 'quickforge-browser'), key.replace(/[^a-zA-Z0-9._-]+/g, '_')),
      blockedPorts: pendingConfig.blockedPorts || [],
      onActionRecorded: mainSessionId
        ? async (entry) => {
            const saved = await recordBrowserUseAction({
              sessionId: mainSessionId,
              browserSessionId: key,
              toolName: entry.toolName,
              args: entry.args,
              status: entry.status,
              resultSummary: summarizeBrowserToolResult(entry.toolName, entry.result),
              url: entry.url,
              title: entry.title,
              screenshotBuffer: entry.screenshotBuffer,
              screenshotMimeType: entry.screenshotMimeType,
              highlight: entry.highlight,
              durationMs: entry.durationMs,
              createdAt: entry.createdAt,
            })
            if (saved && hostInstance) {
              hostInstance.broadcastEvent({
                type: 'history',
                state: saved.state,
                action: saved.action,
              })
            }
          }
        : null,
      onManualNavigation: mainSessionId
        ? async (entry) => {
            const saved = await updateSessionBrowserState({
              sessionId: mainSessionId,
              browserSessionId: key,
              url: entry.url,
              title: entry.title,
              error: entry.error,
              updatedAt: entry.updatedAt,
              screenshotBuffer: entry.screenshotBuffer,
              screenshotMimeType: entry.screenshotMimeType,
            })
            if (saved && hostInstance) {
              hostInstance.broadcastEvent({
                type: 'history_state',
                state: saved.state,
              })
            }
          }
        : null,
    })
    hosts.set(key, hostInstance)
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
