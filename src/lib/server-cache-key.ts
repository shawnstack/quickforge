import { getDirectBackendBaseUrl } from '@/lib/backend-url'

export function resolveServerCacheKey(baseUrl = ''): string {
  const trimmed = baseUrl.trim()
  if (trimmed) return trimmed.replace(/\/+$/, '')
  const direct = getDirectBackendBaseUrl()
  if (direct) return direct
  if (typeof location !== 'undefined' && location.origin) return location.origin
  return 'unknown'
}
