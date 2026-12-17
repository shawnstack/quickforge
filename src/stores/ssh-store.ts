import { create } from 'zustand'
import type {
  SshHostInput,
  SshHostKeyChallenge,
  SshHostProfile,
  SshHostStatus,
  SshSecretStorageMode,
} from '@/lib/ssh-types'
import {
  connectSshHostApi,
  createSshHostApi,
  deleteSshHostApi,
  disconnectSshHostApi,
  fetchSshHosts,
  resolveHostKeyChallengeApi,
  subscribeSshEvents,
  updateSshHostApi,
} from '@/lib/ssh-api'

type SshStoreState = {
  hosts: SshHostProfile[]
  statuses: Record<string, SshHostStatus>
  pendingChallenges: SshHostKeyChallenge[]
  secretStorageMode: SshSecretStorageMode
  loading: boolean
  loaded: boolean
  error: string | null
  loadHosts: () => Promise<void>
  createHost: (input: SshHostInput) => Promise<SshHostProfile>
  updateHost: (id: string, input: Partial<SshHostInput>) => Promise<SshHostProfile>
  deleteHost: (id: string) => Promise<void>
  connectHost: (id: string, options?: { test?: boolean; forceReconnect?: boolean; password?: string; passphrase?: string }) => Promise<void>
  disconnectHost: (id: string) => Promise<void>
  respondHostKeyChallenge: (challengeId: string, accept: boolean) => Promise<void>
  dismissHostKeyChallenge: (challengeId: string) => void
  applyStatus: (status: SshHostStatus) => void
  startEventStream: () => () => void
  reset: () => void
}

let fetchGeneration = 0
let latestLoadGeneration = 0
let statusSeq = 0
let statusVersions: Record<string, number> = {}
let activeStreamCleanup: (() => void) | null = null
let streamRefCount = 0

export const useSshStore = create<SshStoreState>((set, get) => ({
  hosts: [],
  statuses: {},
  pendingChallenges: [],
  secretStorageMode: 'memory',
  loading: false,
  loaded: false,
  error: null,

  async loadHosts() {
    const gen = ++fetchGeneration
    latestLoadGeneration = gen
    const statusSeqBeforeFetch = statusSeq
    set({ loading: true, error: null })
    try {
      const data = await fetchSshHosts()
      if (gen !== fetchGeneration) {
        if (gen === latestLoadGeneration) {
          set({ loading: false })
        }
        return
      }
      set((state) => {
        const mergedStatuses: Record<string, SshHostStatus> = { ...state.statuses }
        for (const [hostId, incoming] of Object.entries(data.statuses)) {
          if (!(hostId in mergedStatuses) || (statusVersions[hostId] ?? 0) <= statusSeqBeforeFetch) {
            mergedStatuses[hostId] = incoming
          }
        }
        return {
          hosts: data.hosts,
          statuses: mergedStatuses,
          secretStorageMode: data.secretStorageMode,
          loading: false,
          loaded: true,
        }
      })
    } catch (err) {
      if (gen !== fetchGeneration) {
        if (gen === latestLoadGeneration) {
          set({ loading: false })
        }
        return
      }
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  },

  async createHost(input) {
    const { host } = await createSshHostApi(input)
    fetchGeneration += 1
    set((state) => ({
      hosts: [...state.hosts, host],
      loading: false,
    }))
    return host
  },

  async updateHost(id, input) {
    const { host } = await updateSshHostApi(id, input)
    fetchGeneration += 1
    set((state) => ({
      hosts: state.hosts.map((item) => (item.id === id ? host : item)),
      loading: false,
    }))
    return host
  },

  async deleteHost(id) {
    await deleteSshHostApi(id)
    fetchGeneration += 1
    delete statusVersions[id]
    set((state) => {
      const nextStatuses = { ...state.statuses }
      delete nextStatuses[id]
      return {
        hosts: state.hosts.filter((item) => item.id !== id),
        statuses: nextStatuses,
        loading: false,
      }
    })
  },

  async connectHost(id, options) {
    const res = await connectSshHostApi(id, options)
    if (res.status) {
      get().applyStatus(res.status)
    }
  },

  async disconnectHost(id) {
    const res = await disconnectSshHostApi(id)
    if (res.status) {
      get().applyStatus(res.status)
    }
  },

  async respondHostKeyChallenge(challengeId, accept) {
    try {
      await resolveHostKeyChallengeApi(challengeId, accept)
    } catch (err) {
      const status = (err as { status?: number } | null)?.status
      if (status === 404) {
        set((state) => ({
          pendingChallenges: state.pendingChallenges.filter((c) => c.challengeId !== challengeId),
        }))
        return
      }
      throw err
    }
    set((state) => ({
      pendingChallenges: state.pendingChallenges.filter((c) => c.challengeId !== challengeId),
    }))
  },

  dismissHostKeyChallenge(challengeId) {
    set((state) => ({
      pendingChallenges: state.pendingChallenges.filter((c) => c.challengeId !== challengeId),
    }))
  },

  applyStatus(status) {
    statusSeq += 1
    statusVersions[status.hostId] = statusSeq
    set((state) => ({
      statuses: {
        ...state.statuses,
        [status.hostId]: status,
      },
    }))
  },

  startEventStream() {
    streamRefCount += 1
    if (!activeStreamCleanup) {
      activeStreamCleanup = subscribeSshEvents({
        onSnapshot: ({ statuses, challenges }) => {
          const map: Record<string, SshHostStatus> = {}
          for (const st of statuses) {
            statusSeq += 1
            statusVersions[st.hostId] = statusSeq
            map[st.hostId] = st
          }
          set((state) => ({
            statuses: { ...state.statuses, ...map },
            pendingChallenges: challenges,
          }))
        },
        onStatus: (status) => {
          get().applyStatus(status)
        },
        onChallenge: (challenge) => {
          set((state) => ({
            pendingChallenges: [
              ...state.pendingChallenges.filter((c) => c.challengeId !== challenge.challengeId),
              challenge,
            ],
          }))
        },
        onChallengeResolved: ({ challengeId }) => {
          set((state) => ({
            pendingChallenges: state.pendingChallenges.filter((c) => c.challengeId !== challengeId),
          }))
        },
      })
    }

    return () => {
      streamRefCount = Math.max(0, streamRefCount - 1)
      if (streamRefCount === 0 && activeStreamCleanup) {
        activeStreamCleanup()
        activeStreamCleanup = null
      }
    }
  },

  reset() {
    fetchGeneration += 1
    latestLoadGeneration = 0
    statusSeq = 0
    statusVersions = {}
    set({
      hosts: [],
      statuses: {},
      pendingChallenges: [],
      loading: false,
      loaded: false,
      error: null,
    })
  },
}))
