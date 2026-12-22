import os from 'node:os'
import path from 'node:path'
import { dataDir } from '../storage.mjs'
import { createBrowserHost } from './browser-host.mjs'

let singletonHost = null
let pendingConfig = {}

/** 返回进程级唯一内嵌浏览器宿主单例（懒创建，不主动拉起 Chromium）。 */
export function getBrowserHost() {
  if (!singletonHost) {
    singletonHost = createBrowserHost({
      userDataDir: pendingConfig.userDataDir || path.join(dataDir, 'browser-profile'),
      screenshotDir: pendingConfig.screenshotDir || path.join(os.tmpdir(), 'quickforge-browser'),
      blockedPorts: pendingConfig.blockedPorts || [],
    })
  }
  return singletonHost
}

/** 配置浏览器宿主的自端口保护与持久化目录（服务监听端口确定后调用）。 */
export function configureBrowserHost(config = {}) {
  pendingConfig = { ...pendingConfig, ...config }
  if (singletonHost) {
    singletonHost.configure(pendingConfig)
  }
}

/** 关闭并释放进程级浏览器宿主及子进程。 */
export async function shutdownBrowserHost() {
  if (!singletonHost) return
  const current = singletonHost
  singletonHost = null
  await current.dispose()
}
