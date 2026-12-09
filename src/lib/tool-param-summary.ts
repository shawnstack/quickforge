type ToolParamSummaryResult = {
  details?: unknown
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function detailString(details: unknown, key: string) {
  return isRecord(details) && typeof details[key] === 'string' ? details[key] : ''
}

export function summarizeParams(
  toolName: string,
  params: Record<string, unknown> | undefined,
  result?: ToolParamSummaryResult,
) {
  if (!params && !result?.details) return ''
  if (toolName === 'run_command') {
    const description = typeof params?.description === 'string' ? params.description.replace(/\s+/g, ' ').trim() : ''
    if (description) return description
    if (typeof params?.command === 'string') return params.command.replace(/\s+/g, ' ').trim()
  }
  if (toolName === 'present_files') {
    const files = Array.isArray(params?.files) ? params.files : Array.isArray(result?.details && (result.details as Record<string, unknown>).files) ? (result?.details as Record<string, unknown>).files as unknown[] : []
    const paths = files.map((item) => typeof item === 'string' ? item : isRecord(item) && typeof item.path === 'string' ? item.path : '').filter(Boolean)
    return paths.join(', ')
  }
  if (toolName === 'grep_files') {
    const query = typeof params?.query === 'string' && params.query
      ? params.query
      : detailString(result?.details, 'query')
    const path = typeof params?.path === 'string' && params.path
      ? params.path
      : detailString(result?.details, 'path') || '.'
    const regex = Boolean(params?.regex || (isRecord(result?.details) && isRecord(result.details.searchOptions) && result.details.searchOptions.regex))
    const mode = regex ? 'regex' : 'text'
    const scope = path && path !== '.' ? ` in ${path}` : ' in current workspace'
    return query ? `${mode}: ${query}${scope}` : `searching${scope}`
  }
  if (toolName === 'activate_skill' && typeof params?.name === 'string') return params.name
  if (toolName === 'read_skill_resource' && typeof params?.path === 'string') return params.path
  if (toolName === 'read_memory_note' || toolName === 'write_memory_note') {
    const scope = typeof params?.scope === 'string' ? params.scope : ''
    const name = typeof params?.name === 'string' ? params.name : ''
    return [scope, name].filter(Boolean).join(': ')
  }
  if (toolName === 'move_memory_note') {
    const scope = typeof params?.scope === 'string' ? params.scope : ''
    const from = typeof params?.from === 'string' ? params.from : ''
    const to = typeof params?.to === 'string' ? params.to : ''
    return [scope, from && to ? `${from} → ${to}` : from || to].filter(Boolean).join(': ')
  }
  if (params && 'path' in params && typeof params.path === 'string') return params.path
  if (params && 'query' in params && typeof params.query === 'string') return params.query
  if (params && 'search_query' in params && typeof params.search_query === 'string') return params.search_query
  return ''
}

/** 将 toolCall chunk 的 arguments 归一化为参数对象；兼容 JSON 字符串，无效输入返回 undefined。 */
export function normalizeToolArguments(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) return value
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}
