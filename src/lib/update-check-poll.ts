export type UpdateCheckPayload = {
  status?: 'checking' | 'ok' | 'error'
  checkError?: string
  channel?: 'npm-runtime'
  distribution?: 'npm'
  name?: string
  version?: string
  repositoryUrl?: string
  homepage?: string
  bugsUrl?: string
  currentVersion?: string
  latestVersion?: string
  updateAvailable?: boolean
  localVersionIsNewer?: boolean
  installCommand?: string
  releaseUrl?: string
  checkedAt?: string
}

type UpdateCheckOutcome =
  | { kind: 'ok'; payload: UpdateCheckPayload }
  | { kind: 'error'; message?: string }

const DEFAULT_ATTEMPTS = 10
const DEFAULT_INTERVAL_MS = 1000

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

export async function requestUpdateCheck(
  options: {
    force?: boolean
    attempts?: number
    intervalMs?: number
    fetchImpl?: typeof fetch
    sleep?: (ms: number) => Promise<void>
  } = {},
): Promise<UpdateCheckOutcome> {
  const {
    force = false,
    attempts = DEFAULT_ATTEMPTS,
    intervalMs = DEFAULT_INTERVAL_MS,
    fetchImpl = fetch,
    sleep = defaultSleep,
  } = options

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await sleep(intervalMs)

    let payload: UpdateCheckPayload | null
    try {
      const query = force && attempt === 0 ? '?force=1' : ''
      const response = await fetchImpl(`/api/system/update/check${query}`, { cache: 'no-store' })
      if (!response.ok) return { kind: 'error' }
      payload = (await response.json().catch(() => null)) as UpdateCheckPayload | null
    } catch {
      return { kind: 'error' }
    }
    if (!payload || typeof payload !== 'object') return { kind: 'error' }

    const status = payload.status ?? (payload.currentVersion ? 'ok' : 'error')
    if (status === 'ok') return { kind: 'ok', payload }
    if (status === 'error') return { kind: 'error', message: payload.checkError }
    // status === 'checking' → 继续轮询
  }

  return { kind: 'error' }
}
