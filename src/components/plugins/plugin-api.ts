type PluginToolSummary = {
  name: string
  quickForgeName: string
  label?: string
  description?: string
}

type PluginPathContribution = {
  path: string
}

export type PluginUiContribution = {
  slots: string[]
  actions: string[]
  panels: Array<{ id: string; title: string; entry: string; width: number }>
  permissions: string[]
  digest?: string | null
  warnings?: string[]
}

export type QuickForgePlugin = {
  name: string
  displayName: string
  version: string
  description?: string
  dir: string
  sourceRoot?: string
  bundled?: boolean
  enabled: boolean
  enabledByDefault?: boolean
  status: 'loaded' | 'disabled' | 'error' | string
  error?: string | null
  permissions: string[]
  tools: PluginToolSummary[]
  skills?: PluginPathContribution[]
  commands?: PluginPathContribution[]
  features?: string[]
  ui?: PluginUiContribution | null
  config?: Record<string, unknown>
}

export type PluginsResponse = {
  searchPaths: string[]
  errors: Array<{ dir?: string; sourceRoot?: string; error: string }>
  pluginsRevision?: number
  serverBootId?: string
  enabledFeatures?: string[]
  plugins: QuickForgePlugin[]
  refreshedSessions?: Array<{ sessionId: string; ok: boolean; toolCount?: number; error?: string }>
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers || {}),
    },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || `Request failed: ${response.status}`)
  return data as T
}

export function loadPlugins() {
  return fetchJson<PluginsResponse>('/api/plugins')
}

export function reloadPlugins() {
  return fetchJson<PluginsResponse>('/api/plugins/reload', { method: 'POST' })
}

export function setPluginEnabled(name: string, enabled: boolean) {
  return fetchJson<PluginsResponse>(`/api/plugins/${encodeURIComponent(name)}/enabled`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  })
}

export function deletePlugin(name: string) {
  return fetchJson<PluginsResponse>(`/api/plugins/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  })
}
