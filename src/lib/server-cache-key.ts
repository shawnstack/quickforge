import { getDirectBackendBaseUrl } from '@/lib/backend-url'
import { getActiveLanHost } from '@/lib/lan-host-context'

export function resolveServerCacheKey(baseUrl = ''): string {
  const trimmed = baseUrl.trim()
  const base = trimmed
    ? trimmed.replace(/\/+$/, '')
    : (getDirectBackendBaseUrl() || (typeof location !== 'undefined' && location.origin ? location.origin : 'unknown'))
  const activeLanHost = getActiveLanHost()
  return activeLanHost ? `${base}::lan-host:${activeLanHost.id}` : base
}
