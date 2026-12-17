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
  applyStatus: (status: SshHostStatus) => void
  startEventStream: () => () => void
  reset: () => void
}

let fetchGeneration = 0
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
    set({ loading: true, error: null })
    try {
      const data = await fetchSshHosts()
      if (gen !== fetchGeneration) return
      set((state) => ({
        hosts: data.hosts,
        statuses: { ...state.statuses, ...data.statuses },
        secretStorageMode: data.secretStorageMode,
        loading: false,
        loaded: true,
      }))
    } catch (err) {
      if (gen !== fetchGeneration) return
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
    }))
    return host
  },

  async updateHost(id, input) {
    const { host } = await updateSshHostApi(id, input)
    fetchGeneration += 1
    set((state) => ({
      hosts: state.hosts.map((item) => (item.id === id ? host : item)),
    }))
    return host
  },

  async deleteHost(id) {
    await deleteSshHostApi(id)
    fetchGeneration += 1
    set((state) => {
      const nextStatuses = { ...state.statuses }
      delete nextStatuses[id]
      return {
        hosts: state.hosts.filter((item) => item.id !== id),
        statuses: nextStatuses,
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
    await resolveHostKeyChallengeApi(challengeId, accept)
    set((state) => ({
      pendingChallenges: state.pendingChallenges.filter((c) => c.challengeId !== challengeId),
    }))
  },

  applyStatus(status) {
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
          for (const st of statuses) map[st.hostId] = st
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
