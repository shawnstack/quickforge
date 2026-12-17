import type {
  SshConfigImportCandidate,
  SshExecutionTarget,
  SshHostInput,
  SshHostKeyChallenge,
  SshHostProfile,
  SshHostStatus,
  SshRemoteDirectoryListing,
  SshSecretStorageMode,
} from './ssh-types'
import type { ProjectInfo } from './types'
import { getClientId } from './session-lease-client'

async function parseApiJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`) as Error & {
      status?: number
      code?: string
    }
    err.status = res.status
    if (typeof data?.code === 'string') err.code = data.code
    throw err
  }
  return data as T
}

export async function fetchSshHosts(): Promise<{
  hosts: SshHostProfile[]
  statuses: Record<string, SshHostStatus>
  secretStorageMode: SshSecretStorageMode
}> {
  const res = await fetch('/api/ssh/hosts')
  return parseApiJson(res)
}

export async function createSshHostApi(input: SshHostInput): Promise<{ host: SshHostProfile }> {
  const res = await fetch('/api/ssh/hosts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return parseApiJson(res)
}

export async function updateSshHostApi(id: string, input: Partial<SshHostInput>): Promise<{ host: SshHostProfile }> {
  const res = await fetch(`/api/ssh/hosts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return parseApiJson(res)
}

export async function deleteSshHostApi(id: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/ssh/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' })
  return parseApiJson(res)
}

export async function connectSshHostApi(
  id: string,
  options?: { test?: boolean; forceReconnect?: boolean; password?: string; passphrase?: string },
): Promise<{
  ok: boolean
  status: SshHostStatus
  systemInfo: SshHostStatus['systemInfo']
  daemon: SshHostStatus['daemon']
}> {
  const endpoint = options?.test ? 'test' : 'connect'
  const res = await fetch(`/api/ssh/hosts/${encodeURIComponent(id)}/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      forceReconnect: options?.forceReconnect === true,
      ...(options?.password ? { password: options.password } : {}),
      ...(options?.passphrase ? { passphrase: options.passphrase } : {}),
    }),
  })
  return parseApiJson(res)
}

export async function disconnectSshHostApi(id: string): Promise<{ ok: boolean; status: SshHostStatus }> {
  const res = await fetch(`/api/ssh/hosts/${encodeURIComponent(id)}/disconnect`, { method: 'POST' })
  return parseApiJson(res)
}

export async function fetchSshConfigImportCandidates(): Promise<{
  path: string
  exists: boolean
  hosts: SshConfigImportCandidate[]
}> {
  const res = await fetch('/api/ssh/config-import')
  return parseApiJson(res)
}

export async function importSshConfigHostsApi(aliases?: string[]): Promise<{
  created: SshHostProfile[]
  skipped: Array<{ alias: string; reason: string }>
}> {
  const res = await fetch('/api/ssh/config-import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(aliases ? { aliases } : {}),
  })
  return parseApiJson(res)
}

export async function resolveHostKeyChallengeApi(
  challengeId: string,
  accept: boolean,
): Promise<{ ok: boolean; challengeId: string; accepted: boolean }> {
  const res = await fetch(`/api/ssh/host-key-challenges/${encodeURIComponent(challengeId)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accept }),
  })
  return parseApiJson(res)
}

export async function listRemoteDirectoriesApi(
  hostId: string,
  remotePath?: string,
): Promise<SshRemoteDirectoryListing> {
  const query = remotePath ? `?path=${encodeURIComponent(remotePath)}` : ''
  const res = await fetch(`/api/ssh/hosts/${encodeURIComponent(hostId)}/directories${query}`)
  return parseApiJson(res)
}

export async function createRemoteDirectoryApi(
  hostId: string,
  parentPath: string,
  name: string,
): Promise<{ path: string }> {
  const res = await fetch(`/api/ssh/hosts/${encodeURIComponent(hostId)}/mkdir`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ parentPath, name }),
  })
  return parseApiJson(res)
}

export async function registerSshProjectApi(input: {
  hostId: string
  remotePath: string
  name?: string
}): Promise<{ project: ProjectInfo; projects: ProjectInfo[]; workspaceRoot: string }> {
  const res = await fetch('/api/project/ssh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return parseApiJson(res)
}

export async function updateSessionExecutionTargetApi(
  sessionId: string,
  executionTarget: SshExecutionTarget | null,
): Promise<{
  sessionId: string
  executionTarget: SshExecutionTarget | null
  remote: unknown
  accessMode: string
  yoloMode: boolean
}> {
  const res = await fetch(`/api/agents/${encodeURIComponent(sessionId)}/execution-target`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-quickforge-client-id': getClientId(),
    },
    body: JSON.stringify({ executionTarget }),
  })
  return parseApiJson(res)
}

export type SshEventHandlers = {
  onSnapshot?: (payload: { statuses: SshHostStatus[]; challenges: SshHostKeyChallenge[] }) => void
  onStatus?: (status: SshHostStatus) => void
  onChallenge?: (challenge: SshHostKeyChallenge) => void
  onChallengeResolved?: (payload: { challengeId: string; accepted: boolean; timedOut?: boolean }) => void
}

/** Subscribe to /api/ssh/events SSE stream and return an unsubscribe cleanup function. */
export function subscribeSshEvents(handlers: SshEventHandlers): () => void {
  if (typeof EventSource === 'undefined') return () => {}
  const es = new EventSource('/api/ssh/events')

  const parse = <T,>(ev: MessageEvent): T | null => {
    try {
      return JSON.parse(ev.data) as T
    } catch {
      return null
    }
  }

  es.addEventListener('snapshot', (ev) => {
    const data = parse<{ statuses: SshHostStatus[]; challenges: SshHostKeyChallenge[] }>(ev as MessageEvent)
    if (data) handlers.onSnapshot?.(data)
  })
  es.addEventListener('status', (ev) => {
    const data = parse<SshHostStatus>(ev as MessageEvent)
    if (data) handlers.onStatus?.(data)
  })
  es.addEventListener('host_key_challenge', (ev) => {
    const data = parse<SshHostKeyChallenge>(ev as MessageEvent)
    if (data) handlers.onChallenge?.(data)
  })
  es.addEventListener('challenge_resolved', (ev) => {
    const data = parse<{ challengeId: string; accepted: boolean; timedOut?: boolean }>(ev as MessageEvent)
    if (data) handlers.onChallengeResolved?.(data)
  })

  return () => {
    es.close()
  }
}
