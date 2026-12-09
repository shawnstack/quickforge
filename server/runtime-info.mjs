let runtimeInfo = null

function loopbackHostFor(host) {
  if (!host || host === '0.0.0.0' || host === '::' || host === '[::]') return '127.0.0.1'
  return host
}

export function setRuntimeInfo(info) {
  const port = Number(info?.port)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  const host = loopbackHostFor(typeof info?.host === 'string' ? info.host.trim() : '')
  runtimeInfo = { host, port, baseUrl: `http://${host.includes(':') ? `[${host}]` : host}:${port}` }
  return runtimeInfo
}

export function getRuntimeInfo() {
  return runtimeInfo
}

export function clearRuntimeInfo() {
  runtimeInfo = null
}

/**
 * 给 run_command 子进程准备的环境变量：把「本地 API 在哪、我这次是谁」变成
 * 普通环境变量，脚本和 curl 都能直接读，不需要额外工具或参数。
 */
export function buildChildProcessEnv(context = {}, baseEnv = process.env) {
  const env = { ...baseEnv }
  if (runtimeInfo?.baseUrl) env.QUICKFORGE_API_BASE = runtimeInfo.baseUrl
  const sessionId = typeof context?.sessionId === 'string' ? context.sessionId.trim() : ''
  if (sessionId) env.QUICKFORGE_SESSION_ID = sessionId
  const projectId = typeof context?.projectId === 'string' ? context.projectId.trim() : ''
  if (projectId) env.QUICKFORGE_PROJECT_ID = projectId
  const projectRoot = typeof context?.workspaceRoot === 'string' ? context.workspaceRoot.trim() : ''
  if (projectRoot) env.QUICKFORGE_WORKSPACE_ROOT = projectRoot
  return env
}
