import type { ServerAgentCore } from './core'
import { serverErrorMessage, type ServerErrorPayload } from './errors'

/**
 * 重命名会话（`POST /api/agents/:id/title`，标题的唯一权威写入口）。
 *
 * 该路由挂了会话写租约守卫：请求必须带持有者的客户端头，否则服务端把本页
 * 当成匿名窗口，直接 409 SESSION_LEASE_HELD。非持有者在这里就地拦下，
 * 不发请求——界面此时已是只读旁观态，再被服务端打回只会多一条无提示的报错。
 *
 * @returns 是否真的发出了重命名请求（false = 本页不持有写权限）。
 */
export async function renameSession(core: ServerAgentCore, title: string): Promise<boolean> {
  if (!core.canWrite()) return false
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/title`
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  })
  if (!res.ok) {
    const payload = await res.json().catch(() => null) as ServerErrorPayload | null
    throw new Error(serverErrorMessage(payload, `Failed to rename session: HTTP ${res.status}`))
  }
  return true
}
