import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import { agentAccessModeToYoloMode, normalizeAgentAccessMode, type AgentAccessMode } from '@/lib/agent-access-mode'
import { logger } from '@/lib/logger'
import { modelReferenceFromModel } from '../model-reference'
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

/** Sync an Agent access mode change to the server so current session tools match the UI selector. */
export async function updateAccessMode(core: ServerAgentCore, accessMode: AgentAccessMode): Promise<void> {
  if (!core.canWrite()) return
  const normalized = normalizeAgentAccessMode(accessMode)
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/access-mode`
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ accessMode: normalized }),
  })
  if (!res.ok) {
    const payload = await res.json().catch(() => null) as ServerErrorPayload | null
    throw new Error(serverErrorMessage(payload, `Failed to sync Agent access mode: HTTP ${res.status}`))
  }
  core.state.accessMode = normalized
  core.state.yoloMode = agentAccessModeToYoloMode(normalized)
}

/** Sync a model change to the server so the session persists the correct model. */
export async function updateModel(core: ServerAgentCore, model: Model<Api>): Promise<void> {
  if (!core.canWrite()) return
  const previousModel = core.state.model
  core.state.model = model
  core.state.contextUsage = null
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/model`
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ modelRef: modelReferenceFromModel(model), model }),
    })
    const payload = await response.json().catch(() => null) as { model?: Model<Api>; error?: string } | null
    if (!response.ok) throw new Error(payload?.error || `Failed to sync model update: HTTP ${response.status}`)
    if (payload?.model) core.state.model = payload.model
  } catch (error) {
    core.state.model = previousModel
    logger.error('Failed to sync model update to server:', error)
    throw error
  }
}

/** Sync a thinking level change to the server so the session persists the correct level. */
export async function updateThinkingLevel(core: ServerAgentCore, level: ThinkingLevel): Promise<void> {
  if (!core.canWrite()) return
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/thinking-level`
  fetch(url, {
    method: 'POST',
    headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ thinkingLevel: level }),
  }).catch((err) => {
    logger.error('Failed to sync thinking level update to server:', err)
  })
}
